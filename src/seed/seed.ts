// Dados 100% SINTÉTICOS (nomes e valores inventados). Passam pelos mesmos serviços
// que a API usa, com datas simuladas, por isso exercitam o motor de fluxos a sério.
// ATENÇÃO: apaga todos os dados existentes na base configurada.
import { config } from '../config.js';
import { criarDb, migrar } from '../db/index.js';
import { ingerir, rejeitar, validar } from '../services/ingestao.js';
import { concluirTarefa, verificarAtrasos } from '../services/workflow.js';
import type { Tarefa } from '../tipos.js';

const DIAS = 14;
const N_DOCUMENTOS = 110;

// PRNG determinístico: a demo é reprodutível
function mulberry32(semente: number): () => number {
  let a = semente;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(2026);
const entre = (a: number, b: number): number => a + rnd() * (b - a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const MIN = 60 * 1000;
const dmy = (d: Date): string =>
  `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;

const NOMES = ['Maria', 'João', 'Ana', 'Pedro', 'Luzia', 'Domingos', 'Teresa', 'Joaquim', 'Isabel', 'Manuel', 'Esperança', 'Fernando', 'Catarina', 'Armando', 'Beatriz', 'Sebastião', 'Helena', 'Miguel', 'Rosa', 'António'];
const APELIDOS = ['Silva', 'Santos', 'Kiala', 'Neto', 'Gomes', 'Mateus', 'Pereira', 'Fernandes', 'Baptista', 'Lopes', 'Cardoso', 'Mendes', 'Domingos', 'Ndala', 'Costa', 'Cassule', 'Pinto', 'Vieira'];
const EXAMES_LAB = ['Hemograma completo', 'Glicemia em jejum', 'Urina tipo II', 'Gota espessa (malária)', 'Creatinina e ureia', 'Colesterol total', 'Teste HIV', 'Ionograma'];
const EXAMES_IMG = ['Raio-X do tórax', 'Ecografia abdominal', 'TAC crânio', 'Mamografia', 'Ressonância magnética lombar'];
const SERVICOS = ['Internamento 3 dias', 'Cirurgia ambulatória', 'Consulta de especialidade', 'Pacote de análises', 'Parto', 'Fisioterapia (10 sessões)'];

interface PacienteSeed {
  nome: string;
  processo: string;
  nasc: string;
}

// Pacientes fixos: o mesmo processo aparece em vários documentos
const pacientes: PacienteSeed[] = Array.from({ length: 45 }, (_, i) => {
  const nome = `${pick(NOMES)} ${pick(APELIDOS)}`;
  const ano = 1950 + Math.floor(entre(0, 55));
  const dia = String(1 + Math.floor(entre(0, 28))).padStart(2, '0');
  const mes = String(1 + Math.floor(entre(0, 12))).padStart(2, '0');
  return { nome, processo: `P-${10000 + i * 7}`, nasc: `${dia}/${mes}/${ano}` };
});

/** O texto do documento e os valores correctos (para a pessoa que revê "corrigir"). */
interface DocumentoSeed {
  texto: string;
  verdade: Record<string, string>;
}

function gerarPedido(t: Date): DocumentoSeed {
  const p = pick(pacientes);
  const exame = rnd() < 0.7 ? pick(EXAMES_LAB) : pick(EXAMES_IMG);
  const prioridade = rnd() < 0.2 ? 'Urgente' : 'Normal';
  const verdade = { paciente: p.nome, exame };
  let nomeTxt = p.nome;
  let exameLinha = `Exames: ${exame}`;
  const r = rnd();
  if (r < 0.1) nomeTxt = p.nome.replace(/[aeo]/, '0'); // ruído de OCR num nome
  else if (r < 0.16) exameLinha = ''; // campo ilegível/em falta
  const texto = ['PEDIDO DE EXAME', `Paciente: ${nomeTxt}`, `Data de nascimento: ${p.nasc}`, `Processo nº: ${p.processo}`, exameLinha, `Prioridade: ${prioridade}`, `Data: ${dmy(t)}`]
    .filter(Boolean)
    .join('\n');
  return { texto, verdade };
}

function gerarFactura(t: Date, n: number): DocumentoSeed {
  const p = pick(pacientes);
  // ~35% acima do limite de aprovação
  const valor = Math.round(rnd() < 0.35 ? entre(520000, 2600000) : entre(15000, 480000));
  const formatado = valor.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',00';
  const verdade = { paciente: p.nome, valor: formatado };
  let valorTxt = formatado;
  if (rnd() < 0.08) valorTxt = formatado.replace(/\d/, 'S'); // dígito mal lido
  const texto = [`FACTURA Nº 2026/${String(n).padStart(4, '0')}`, `Paciente: ${p.nome}`, `Processo nº: ${p.processo}`, `Descrição: ${pick(SERVICOS)}`, `Valor total: ${valorTxt} Kz`, `Data de emissão: ${dmy(t)}`].join('\n');
  return { texto, verdade };
}

const { db, tx, close } = criarDb(config.databaseUrl);
try {
  await migrar(db);
  console.log('A apagar dados existentes e a gerar dados sintéticos…');
  await db.run('TRUNCATE workflow_events, tasks, appointments, invoices, service_requests, documents, patients RESTART IDENTITY CASCADE');

  const agora = new Date();
  const tempos = Array.from({ length: N_DOCUMENTOS }, () => new Date(agora.getTime() - entre(30 * MIN, DIAS * 24 * 60 * MIN))).sort(
    (a, b) => a.getTime() - b.getTime(),
  );
  let nFactura = 400;

  for (const t of tempos) {
    const eFactura = rnd() < 0.35;
    const { texto, verdade } = eFactura ? gerarFactura(t, nFactura++) : gerarPedido(t);
    const antigo = agora.getTime() - t.getTime() > 2 * 24 * 60 * MIN;

    const doc = await tx(async (d) => {
      let doc = await ingerir(d, { texto, now: t });
      if (doc.estado === 'revisao') {
        const tRev = new Date(t.getTime() + entre(2, 40) * MIN);
        const decide = antigo ? (rnd() < 0.88 ? 'validar' : 'rejeitar') : rnd() < 0.5 ? 'validar' : 'esperar';
        if (decide === 'validar') doc = await validar(d, doc.id, { campos: verdade, now: tRev });
        else if (decide === 'rejeitar') doc = await rejeitar(d, doc.id);
      }
      return doc;
    });
    if (!doc.entidadeId) continue;

    // Simula a equipa a trabalhar a tarefa gerada
    const tarefa = await db.one<Tarefa>('SELECT * FROM tasks WHERE ref_id = $1', [doc.entidadeId]);
    if (!tarefa) continue; // factura aprovada automaticamente
    const inicio = tarefa.createdAt;
    let duracaoMin: number;
    if (tarefa.tipo === 'aprovacao_factura') duracaoMin = entre(120, 2400);
    else duracaoMin = /urgente/i.test(texto) ? entre(20, 180) : entre(120, 1600);
    const fim = new Date(inicio.getTime() + duracaoMin * MIN);
    const ficaAberta = fim > agora || (antigo && rnd() < 0.06);
    if (!ficaAberta) {
      const decisao = tarefa.tipo === 'aprovacao_factura' ? (rnd() < 0.9 ? 'aprovada' : 'rejeitada') : undefined;
      await tx((d) => concluirTarefa(d, tarefa.id, { decisao, now: fim }));
    }
  }

  // Consultas: tempo entre chegada e atendimento
  const ids = (await db.many<{ id: string }>('SELECT id FROM patients')).map((p) => p.id);
  for (let i = 0; i < 60; i++) {
    const inicio = new Date(agora.getTime() - entre(-2 * 24 * 60, DIAS * 24 * 60) * MIN);
    const passada = inicio < agora;
    const chegada = new Date(inicio.getTime() - entre(0, 15) * MIN);
    const espera = entre(8, 95);
    await db.run(
      `INSERT INTO appointments (paciente_id, especialidade, inicio, chegada_em, atendido_em, estado)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        pick(ids),
        pick(['Clínica geral', 'Pediatria', 'Cardiologia', 'Ginecologia', 'Ortopedia']),
        inicio,
        passada ? chegada : null,
        passada ? new Date(chegada.getTime() + espera * MIN) : null,
        passada ? 'concluido' : 'agendado',
      ],
    );
  }

  const esc = await tx((d) => verificarAtrasos(d, { now: new Date() }));
  const n = async (tabela: string): Promise<number> => (await db.oneOrThrow<{ n: number }>(`SELECT count(*)::int AS n FROM ${tabela}`)).n;
  console.log(
    `Pronto: ${await n('patients')} pacientes, ${await n('documents')} documentos, ${await n('service_requests')} pedidos, ${await n('invoices')} facturas, ${await n('tasks')} tarefas (${esc.escaladas} escaladas por atraso).`,
  );
} finally {
  await close();
}
