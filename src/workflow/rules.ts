// Motor de regras PURO: recebe um evento e devolve acções a executar.
// Não toca na base de dados, por isso é fácil de testar e de auditar.
import type { Config } from '../config.js';
import { kz } from '../lib/util.js';
import type { Decisao, EstadoTarefa, Prioridade, TipoTarefa } from '../tipos.js';

const HORA = 3600 * 1000;
const mais = (d: Date, ms: number): Date => new Date(d.getTime() + ms);

export interface NovaTarefa {
  titulo: string;
  tipo: TipoTarefa;
  equipa: string;
  prazo: Date;
  refTipo: 'ServiceRequest' | 'Invoice';
  refId: string;
}

/** Descrições do que fazer. Quem as executa é services/workflow.ts (aplicar). */
export type Acao =
  | { acao: 'criar_tarefa'; tarefa: NovaTarefa }
  | { acao: 'definir_estado'; modelo: 'ServiceRequest' | 'Invoice'; id: string; campos: Record<string, unknown> }
  | { acao: 'escalar_tarefa'; id: string }
  | { acao: 'alerta'; mensagem: string };

export type AcaoDeRegra = Acao & { regra: string };

/** Para cada evento, o que o motor recebe. Acrescentar um evento começa aqui. */
export interface PayloadPorEvento {
  'exame.pedido': { pedidoId: string; exame: string; prioridade: Prioridade; equipa: string; pacienteNome: string };
  'factura.criada': { facturaId: string; valor: number; numero?: string | null; pacienteNome: string };
  'tarefa.concluida': { tipo: TipoTarefa; refId: string; decisao?: Decisao };
  'tarefa.verificar': {
    tarefaId: string;
    titulo: string;
    equipa: string;
    estado: EstadoTarefa;
    escalada: boolean;
    prazo: Date | null;
  };
}
export type Evento = keyof PayloadPorEvento;

export interface Contexto {
  now: Date;
  config: Config;
}

// Métodos (não propriedades) de propósito: permitem guardar regras de eventos
// diferentes na mesma lista, mantendo cada regra tipada pelo seu evento.
interface Regra<E extends Evento> {
  id: string;
  evento: E;
  quando(p: PayloadPorEvento[E], ctx: Contexto): boolean;
  acoes(p: PayloadPorEvento[E], ctx: Contexto): Acao[];
}
const regra = <E extends Evento>(r: Regra<E>): Regra<E> => r;

export const regras: Regra<Evento>[] = [
  regra({
    id: 'exame-encaminhar',
    evento: 'exame.pedido',
    quando: () => true,
    acoes: (p, { now, config }) => {
      const sla = config.slaHoras[p.prioridade] ?? config.slaHoras.normal;
      return [
        {
          acao: 'criar_tarefa',
          tarefa: {
            titulo: `${p.exame} — ${p.pacienteNome}`,
            tipo: 'exame',
            equipa: p.equipa,
            prazo: mais(now, sla * HORA),
            refTipo: 'ServiceRequest',
            refId: p.pedidoId,
          },
        },
        { acao: 'definir_estado', modelo: 'ServiceRequest', id: p.pedidoId, campos: { estado: 'em-curso' } },
      ];
    },
  }),
  regra({
    id: 'factura-acima-do-limite',
    evento: 'factura.criada',
    quando: (p, { config }) => p.valor > config.limiteAprovacaoAOA,
    acoes: (p, { now, config }) => [
      {
        acao: 'criar_tarefa',
        tarefa: {
          titulo: `Aprovar factura ${p.numero || ''} (${kz(p.valor)}) — ${p.pacienteNome}`.replace('  ', ' '),
          tipo: 'aprovacao_factura',
          equipa: 'financeiro',
          prazo: mais(now, config.slaAprovacaoHoras * HORA),
          refTipo: 'Invoice',
          refId: p.facturaId,
        },
      },
      { acao: 'definir_estado', modelo: 'Invoice', id: p.facturaId, campos: { estado: 'pendente-aprovacao' } },
    ],
  }),
  regra({
    id: 'factura-aprovacao-automatica',
    evento: 'factura.criada',
    quando: (p, { config }) => p.valor <= config.limiteAprovacaoAOA,
    acoes: (p, { now }) => [
      {
        acao: 'definir_estado',
        modelo: 'Invoice',
        id: p.facturaId,
        campos: { estado: 'aprovada', aprovadaEm: now, aprovacao: 'automatica' },
      },
    ],
  }),
  regra({
    id: 'exame-concluido',
    evento: 'tarefa.concluida',
    quando: (p) => p.tipo === 'exame',
    acoes: (p, { now }) => [
      { acao: 'definir_estado', modelo: 'ServiceRequest', id: p.refId, campos: { estado: 'concluido', concluidoEm: now } },
    ],
  }),
  regra({
    id: 'factura-decisao-manual',
    evento: 'tarefa.concluida',
    quando: (p) => p.tipo === 'aprovacao_factura',
    acoes: (p, { now }) => [
      {
        acao: 'definir_estado',
        modelo: 'Invoice',
        id: p.refId,
        campos: { estado: p.decisao, aprovadaEm: now, aprovacao: 'manual' },
      },
    ],
  }),
  regra({
    id: 'tarefa-em-atraso',
    evento: 'tarefa.verificar',
    quando: (p, { now }) => p.estado === 'aberta' && !p.escalada && p.prazo !== null && new Date(p.prazo) < now,
    acoes: (p) => [
      { acao: 'escalar_tarefa', id: p.tarefaId },
      { acao: 'alerta', mensagem: `Tarefa em atraso: ${p.titulo} (${p.equipa})` },
    ],
  }),
];

export function avaliar<E extends Evento>(evento: E, payload: PayloadPorEvento[E], ctx: Contexto): AcaoDeRegra[] {
  return regras
    .filter((r) => r.evento === evento && r.quando(payload, ctx))
    .flatMap((r) => r.acoes(payload, ctx).map((a): AcaoDeRegra => ({ ...a, regra: r.id })));
}
