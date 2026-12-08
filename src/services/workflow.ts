import { config, type Config } from '../config.js';
import type { Db } from '../db/index.js';
import { HttpError } from '../lib/erros.js';
import { ehUuid } from '../lib/util.js';
import type { Decisao, Tarefa } from '../tipos.js';
import { avaliar, type Acao, type AcaoDeRegra, type Evento, type PayloadPorEvento } from '../workflow/rules.js';

export interface OpcoesTempo {
  /** A hora do evento. Injectada para o seed e os testes poderem simular o tempo. */
  now?: Date;
  cfg?: Config;
}

// Lista branca de tabelas/colunas que as regras podem alterar.
const ALVOS: Record<'ServiceRequest' | 'Invoice', { tabela: string; colunas: Record<string, string> }> = {
  ServiceRequest: { tabela: 'service_requests', colunas: { estado: 'estado', concluidoEm: 'concluido_em' } },
  Invoice: { tabela: 'invoices', colunas: { estado: 'estado', aprovadaEm: 'aprovada_em', aprovacao: 'aprovacao' } },
};

const ehDecisao = (d: unknown): d is Decisao => d === 'aprovada' || d === 'rejeitada';

async function aplicar(db: Db, a: Acao, now: Date): Promise<void> {
  switch (a.acao) {
    case 'criar_tarefa': {
      const t = a.tarefa;
      await db.run(
        `INSERT INTO tasks (titulo, tipo, equipa, prazo, ref_tipo, ref_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [t.titulo, t.tipo, t.equipa, t.prazo, t.refTipo, t.refId, now],
      );
      break;
    }
    case 'definir_estado': {
      const alvo = ALVOS[a.modelo];
      const chaves = Object.keys(a.campos);
      const sets = chaves.map((k, i) => {
        const col = alvo.colunas[k];
        if (!col) throw new Error(`Campo não permitido: ${k}`);
        return `${col} = $${i + 2}`;
      });
      await db.run(`UPDATE ${alvo.tabela} SET ${sets.join(', ')} WHERE id = $1`, [a.id, ...chaves.map((k) => a.campos[k])]);
      break;
    }
    case 'escalar_tarefa':
      await db.run('UPDATE tasks SET escalada = true WHERE id = $1', [a.id]);
      break;
    case 'alerta':
      break; // fica registado na auditoria
    default: {
      const impossivel: never = a;
      throw new Error(`Acção desconhecida: ${JSON.stringify(impossivel)}`);
    }
  }
}

/** Avalia as regras para um evento, executa as acções e regista a auditoria. */
export async function disparar<E extends Evento>(
  db: Db,
  evento: E,
  payload: PayloadPorEvento[E],
  { now = new Date(), cfg = config }: OpcoesTempo = {},
): Promise<AcaoDeRegra[]> {
  const acoes = avaliar(evento, payload, { now, config: cfg });
  for (const a of acoes) {
    await aplicar(db, a, now);
    const detalhe =
      a.acao === 'criar_tarefa'
        ? a.tarefa
        : a.acao === 'definir_estado'
          ? a.campos
          : a.acao === 'alerta'
            ? { mensagem: a.mensagem }
            : { id: a.id };
    await db.run('INSERT INTO workflow_events (evento, regra, acao, detalhe, em) VALUES ($1, $2, $3, $4, $5)', [
      evento,
      a.regra,
      a.acao,
      JSON.stringify(detalhe),
      now,
    ]);
  }
  return acoes;
}

export async function concluirTarefa(
  db: Db,
  id: string,
  { decisao, now = new Date(), cfg = config }: OpcoesTempo & { decisao?: unknown } = {},
): Promise<Tarefa> {
  if (!ehUuid(id)) throw new HttpError(404, 'Tarefa não encontrada.');
  const t = await db.one<Tarefa>('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id]);
  if (!t) throw new HttpError(404, 'Tarefa não encontrada.');
  if (t.estado === 'concluida') throw new HttpError(409, 'A tarefa já está concluída.');
  if (t.tipo === 'aprovacao_factura' && !ehDecisao(decisao)) {
    throw new HttpError(400, 'Indique decisao: "aprovada" ou "rejeitada".');
  }
  const decisaoFinal = ehDecisao(decisao) ? decisao : null;
  await db.run("UPDATE tasks SET estado = 'concluida', concluida_em = $2, decisao = $3 WHERE id = $1", [id, now, decisaoFinal]);
  if (t.refId) {
    await disparar(db, 'tarefa.concluida', { tipo: t.tipo, refId: t.refId, decisao: decisaoFinal ?? undefined }, { now, cfg });
  }
  return db.oneOrThrow<Tarefa>('SELECT * FROM tasks WHERE id = $1', [id]);
}

/** Escala tarefas abertas cujo prazo passou. SKIP LOCKED evita duplicados entre instâncias. */
export async function verificarAtrasos(
  db: Db,
  { now = new Date(), cfg = config }: OpcoesTempo = {},
): Promise<{ verificadas: number; escaladas: number }> {
  const abertas = await db.many<Tarefa>(
    `SELECT * FROM tasks WHERE estado = 'aberta' AND NOT escalada AND prazo < $1
     ORDER BY prazo FOR UPDATE SKIP LOCKED`,
    [now],
  );
  let escaladas = 0;
  for (const t of abertas) {
    const acoes = await disparar(
      db,
      'tarefa.verificar',
      { tarefaId: t.id, titulo: t.titulo, equipa: t.equipa, estado: t.estado, escalada: t.escalada, prazo: t.prazo },
      { now, cfg },
    );
    if (acoes.length) escaladas += 1;
  }
  return { verificadas: abertas.length, escaladas };
}
