import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { classificarExame } from '../extraction/catalogo.js';
import { normalizar } from '../lib/util.js';
import type { Factura, Origem, Paciente, PedidoExame, Prioridade } from '../tipos.js';
import { disparar } from './workflow.js';

/**
 * Procura por nº de processo; senão por nome (+ data de nascimento, se houver).
 * Atenção: sem data de nascimento, dois homónimos fundem-se. Um índice mestre de
 * pacientes a sério exigiria mais atributos e revisão humana de duplicados.
 */
export async function acharOuCriarPaciente(
  db: Db,
  { nome, dataNascimento, processo }: { nome: string; dataNascimento?: string | null; processo?: string | null },
): Promise<Paciente> {
  const nomeNorm = normalizar(nome);
  let p = processo ? await db.one<Paciente>('SELECT * FROM patients WHERE processo = $1', [processo]) : null;
  if (!p) {
    p = await db.one<Paciente>(
      `SELECT * FROM patients
       WHERE nome_norm = $1 AND ($2::date IS NULL OR data_nascimento = $2::date)
       ORDER BY created_at LIMIT 1`,
      [nomeNorm, dataNascimento || null],
    );
  }
  return (
    p ??
    db.oneOrThrow<Paciente>(
      `INSERT INTO patients (nome, nome_norm, data_nascimento, processo)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (processo) DO UPDATE SET nome = patients.nome
       RETURNING *`,
      [nome, nomeNorm, dataNascimento || null, processo || null],
    )
  );
}

export async function criarPedidoExame(
  db: Db,
  {
    paciente,
    exame,
    prioridade = 'normal',
    origem = 'manual',
    documentoId,
    now = new Date(),
    cfg,
  }: {
    paciente: Paciente;
    exame: string;
    prioridade?: Prioridade;
    origem?: Origem;
    documentoId?: string | null;
    now?: Date;
    cfg?: Config;
  },
): Promise<PedidoExame> {
  const { equipa } = classificarExame(exame);
  const pedido = await db.oneOrThrow<PedidoExame>(
    `INSERT INTO service_requests (paciente_id, exame, prioridade, equipa, estado, solicitado_em, origem, documento_id)
     VALUES ($1, $2, $3, $4, 'pedido', $5, $6, $7) RETURNING *`,
    [paciente.id, exame, prioridade, equipa, now, origem, documentoId || null],
  );
  await disparar(db, 'exame.pedido', { pedidoId: pedido.id, exame, prioridade, equipa, pacienteNome: paciente.nome }, { now, cfg });
  return db.oneOrThrow<PedidoExame>('SELECT * FROM service_requests WHERE id = $1', [pedido.id]);
}

export async function criarFactura(
  db: Db,
  {
    paciente,
    valor,
    numero,
    descricao,
    documentoId,
    now = new Date(),
    cfg,
  }: {
    paciente: Paciente;
    valor: number;
    numero?: string | null;
    descricao?: string | null;
    documentoId?: string | null;
    now?: Date;
    cfg?: Config;
  },
): Promise<Factura> {
  const factura = await db.oneOrThrow<Factura>(
    `INSERT INTO invoices (paciente_id, valor, numero, descricao, estado, emitida_em, documento_id)
     VALUES ($1, $2, $3, $4, 'pendente-aprovacao', $5, $6) RETURNING *`,
    [paciente.id, valor, numero || null, descricao || null, now, documentoId || null],
  );
  await disparar(db, 'factura.criada', { facturaId: factura.id, valor, numero, pacienteNome: paciente.nome }, { now, cfg });
  return db.oneOrThrow<Factura>('SELECT * FROM invoices WHERE id = $1', [factura.id]);
}
