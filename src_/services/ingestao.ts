import { config, type Config } from '../config.js';
import type { Db } from '../db/index.js';
import { camposVazios, CAMPOS_OBRIGATORIOS, ehTipoValido, extrair, parseValor } from '../extraction/extractor.js';
import { HttpError } from '../lib/erros.js';
import { dataIso, ehUuid } from '../lib/util.js';
import type { Campo, Documento, TipoDocumento, TipoDocumentoValido, TipoEntidade } from '../tipos.js';
import { acharOuCriarPaciente, criarFactura, criarPedidoExame } from './entidades.js';

const valorDe = (campos: Campo[], nome: string): Campo['valor'] => campos.find((c) => c.nome === nome)?.valor ?? null;
const vazio = (v: unknown): boolean => v == null || String(v).trim() === '';
const comoTexto = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());

/** Cria paciente + pedido/factura a partir de um documento validado. */
async function materializar(
  db: Db,
  doc: { id: string; tipo: TipoDocumentoValido; campos: Campo[] },
  now: Date,
  cfg: Config,
): Promise<void> {
  const { campos } = doc;
  const paciente = await acharOuCriarPaciente(db, {
    nome: String(valorDe(campos, 'paciente')).trim(),
    dataNascimento: dataIso(valorDe(campos, 'dataNascimento')),
    processo: comoTexto(valorDe(campos, 'processo')),
  });

  let tipoEntidade: TipoEntidade;
  let entidadeId: string;
  if (doc.tipo === 'pedido_exame') {
    const pedido = await criarPedidoExame(db, {
      paciente,
      exame: String(valorDe(campos, 'exame')).trim(),
      prioridade: valorDe(campos, 'prioridade') === 'urgente' ? 'urgente' : 'normal',
      origem: 'documento',
      documentoId: doc.id,
      now,
      cfg,
    });
    tipoEntidade = 'ServiceRequest';
    entidadeId = pedido.id;
  } else {
    const valor = parseValor(valorDe(campos, 'valor'));
    if (valor === null) throw new HttpError(422, 'Valor inválido.');
    const factura = await criarFactura(db, {
      paciente,
      valor,
      numero: comoTexto(valorDe(campos, 'numero')),
      descricao: comoTexto(valorDe(campos, 'descricao')),
      documentoId: doc.id,
      now,
      cfg,
    });
    tipoEntidade = 'Invoice';
    entidadeId = factura.id;
  }
  await db.run('UPDATE documents SET entidade_tipo = $2, entidade_id = $3 WHERE id = $1', [doc.id, tipoEntidade, entidadeId]);
}

const obter = (db: Db, id: string): Promise<Documento> => db.oneOrThrow<Documento>('SELECT * FROM documents WHERE id = $1', [id]);

export interface EntradaDocumento {
  texto: unknown;
  fonte?: 'texto' | 'ficheiro';
  nomeFicheiro?: string;
  now?: Date;
  cfg?: Config;
}

export async function ingerir(
  db: Db,
  { texto, fonte = 'texto', nomeFicheiro, now = new Date(), cfg = config }: EntradaDocumento,
): Promise<Documento> {
  if (typeof texto !== 'string' || !texto.trim()) throw new HttpError(400, 'Texto vazio.');
  const ex = extrair(texto, { limiar: cfg.limiarConfianca });
  const doc = await db.oneOrThrow<Documento>(
    `INSERT INTO documents (tipo, texto_original, fonte, nome_ficheiro, campos, requer_revisao, estado, validacao, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      ex.tipo,
      texto,
      fonte,
      nomeFicheiro || null,
      JSON.stringify(ex.campos),
      ex.requerRevisao,
      ex.requerRevisao ? 'revisao' : 'validado',
      ex.requerRevisao ? null : 'automatica',
      now,
    ],
  );
  if (!ex.requerRevisao && ehTipoValido(ex.tipo)) await materializar(db, { id: doc.id, tipo: ex.tipo, campos: ex.campos }, now, cfg);
  return obter(db, doc.id);
}

export interface Revisao {
  tipo?: unknown;
  campos?: unknown;
  now?: Date;
  cfg?: Config;
}

export async function validar(db: Db, id: string, { tipo, campos = {}, now = new Date(), cfg = config }: Revisao = {}): Promise<Documento> {
  if (!ehUuid(id)) throw new HttpError(404, 'Documento não encontrado.');
  const doc = await db.one<Documento>('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [id]);
  if (!doc) throw new HttpError(404, 'Documento não encontrado.');
  if (doc.estado !== 'revisao') throw new HttpError(409, 'O documento não está em revisão.');
  if (campos === null || typeof campos !== 'object' || Array.isArray(campos)) throw new HttpError(400, 'campos inválido.');
  const alteracoes = campos as Record<string, unknown>;

  let tipoFinal: TipoDocumento = doc.tipo;
  let lista: Campo[] = doc.campos;
  if (tipo && tipo !== doc.tipo) {
    if (!ehTipoValido(tipo)) throw new HttpError(400, 'Tipo inválido.');
    tipoFinal = tipo;
    const antigos = lista;
    lista = camposVazios(tipo).map((v) => antigos.find((c) => c.nome === v.nome) ?? v);
  }
  if (!ehTipoValido(tipoFinal)) throw new HttpError(422, 'Defina o tipo do documento antes de validar.');
  if (!lista.length) lista = camposVazios(tipoFinal);

  // Valores corrigidos por uma pessoa têm confiança máxima.
  lista = lista.map((c): Campo => {
    if (!Object.hasOwn(alteracoes, c.nome)) return c;
    const bruto = alteracoes[c.nome];
    const valor = vazio(bruto) ? null : typeof bruto === 'number' ? bruto : String(bruto);
    return { ...c, valor, confianca: valor == null ? 0 : 1 };
  });

  const falta = CAMPOS_OBRIGATORIOS[tipoFinal].filter((n) => vazio(valorDe(lista, n)));
  if (falta.length) throw new HttpError(422, `Campos obrigatórios em falta: ${falta.join(', ')}.`);
  if (tipoFinal === 'factura' && parseValor(valorDe(lista, 'valor')) == null) throw new HttpError(422, 'Valor inválido.');

  await db.run(`UPDATE documents SET tipo = $2, campos = $3, estado = 'validado', validacao = 'manual' WHERE id = $1`, [
    id,
    tipoFinal,
    JSON.stringify(lista),
  ]);
  await materializar(db, { id, tipo: tipoFinal, campos: lista }, now, cfg);
  return obter(db, id);
}

export async function rejeitar(db: Db, id: string): Promise<Documento> {
  if (!ehUuid(id)) throw new HttpError(404, 'Documento não encontrado.');
  const doc = await db.one<Documento>('SELECT * FROM documents WHERE id = $1 FOR UPDATE', [id]);
  if (!doc) throw new HttpError(404, 'Documento não encontrado.');
  if (doc.estado !== 'revisao') throw new HttpError(409, 'O documento não está em revisão.');
  await db.run("UPDATE documents SET estado = 'rejeitado' WHERE id = $1", [id]);
  return obter(db, id);
}
