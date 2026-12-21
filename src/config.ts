import 'dotenv/config';
import type { Baseline, Prioridade } from './tipos.js';

export interface Config {
  port: number;
  databaseUrl: string;
  /** Facturas acima deste valor (Kz) exigem aprovação humana. */
  limiteAprovacaoAOA: number;
  /** Campos obrigatórios com confiança abaixo disto vão para revisão. */
  limiarConfianca: number;
  /** Prazo (SLA) das tarefas de exame, em horas, por prioridade. */
  slaHoras: Record<Prioridade, number>;
  slaAprovacaoHoras: number;
  verificacaoAtrasosMs: number;
  /**
   * Linha de base do processo MANUAL (minutos). São PRESSUPOSTOS inventados,
   * a calibrar com medições reais do hospital; o painel mostra-os como "antes".
   */
  baseline: Baseline;
}

export const config: Config = {
  port: Number(process.env.PORT) || 4000,
  databaseUrl: process.env.DATABASE_URL || 'postgres://hf:hf@127.0.0.1:5432/hospital_flow',
  limiteAprovacaoAOA: Number(process.env.LIMITE_APROVACAO_AOA) || 500000,
  limiarConfianca: Number(process.env.LIMIAR_CONFIANCA) || 0.85,
  slaHoras: { urgente: 2, normal: 24 },
  slaAprovacaoHoras: 24,
  verificacaoAtrasosMs: 5 * 60 * 1000,
  baseline: {
    encaminhamentoMin: 30,
    aprovacaoFacturaMin: 1440,
    registoDocumentoMin: 6,
    revisaoDocumentoMin: 1.5,
  },
};
