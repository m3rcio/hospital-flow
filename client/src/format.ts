import type { Jsonify, Tarefa } from '../../server/src/tipos';

const pt = (n: number, casas = 1): string => n.toLocaleString('pt-PT', { minimumFractionDigits: 0, maximumFractionDigits: casas });

/** Minutos para texto curto: "< 1 min", "42 min", "3,5 h", "2,1 d". */
export function minutos(min: number | null | undefined): string {
  if (min == null) return '—';
  if (min < 1) return '< 1 min';
  if (min < 60) return `${Math.round(min)} min`;
  if (min < 1440) return `${pt(min / 60)} h`;
  return `${pt(min / 1440)} d`;
}

export const duracao = (ms: number): string => minutos(Math.abs(ms) / 60000);
export const percent = (n: number | null): string => (n == null ? '—' : `${Math.round(n)} %`);
export const kz = (v: number): string => `${Math.round(v).toLocaleString('pt-PT')} Kz`;

export const dataHora = (d: string | null | undefined): string =>
  d ? new Date(d).toLocaleString('pt-PT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const EQUIPAS: Record<string, string> = { laboratorio: 'Laboratório', imagiologia: 'Imagiologia', financeiro: 'Financeiro' };
export const equipa = (e: string): string => EQUIPAS[e] ?? e;

export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;

export type Tom = 'ok' | 'late' | 'wait' | 'neutral';

/** Estado do prazo de uma tarefa. */
export function prazo(t: Jsonify<Tarefa>, agora: number = Date.now()): { texto: string; tom: Tom } {
  if (t.estado === 'concluida') return { texto: `concluída ${dataHora(t.concluidaEm)}`, tom: 'ok' };
  if (!t.prazo) return { texto: 'sem prazo', tom: 'neutral' };
  const falta = new Date(t.prazo).getTime() - agora;
  return falta < 0
    ? { texto: `em atraso há ${duracao(falta)}`, tom: 'late' }
    : { texto: `falta ${duracao(falta)}`, tom: falta < 3600000 ? 'wait' : 'neutral' };
}
