// Tipos de domínio. Este ficheiro NÃO tem imports: o cliente importa-o directamente
// (import type), por isso servidor e interface partilham a mesma definição.

export type Prioridade = 'urgente' | 'normal';
export type TipoDocumento = 'pedido_exame' | 'factura' | 'desconhecido';
export type TipoDocumentoValido = Exclude<TipoDocumento, 'desconhecido'>;
export type EstadoDocumento = 'revisao' | 'validado' | 'rejeitado';
export type Validacao = 'automatica' | 'manual';
export type EstadoPedido = 'pedido' | 'em-curso' | 'concluido' | 'cancelado';
export type EstadoFactura = 'pendente-aprovacao' | 'aprovada' | 'rejeitada' | 'paga';
export type EstadoConsulta = 'agendado' | 'chegou' | 'concluido' | 'cancelado';
export type EstadoTarefa = 'aberta' | 'concluida';
export type TipoTarefa = 'exame' | 'aprovacao_factura';
export type Decisao = 'aprovada' | 'rejeitada';
export type Genero = 'masculino' | 'feminino' | 'outro';
export type Origem = 'documento' | 'fhir' | 'manual';
export type TipoEntidade = 'ServiceRequest' | 'Invoice';

/** Um campo extraído de um documento, com a confiança da leitura (0 a 1). */
export interface Campo {
  nome: string;
  valor: string | number | null;
  confianca: number;
}

// Linhas da base de dados, já em camelCase. As datas são Date no servidor
// e chegam como string ISO ao cliente (ver Jsonify).

export interface Paciente {
  id: string;
  nome: string;
  nomeNorm: string;
  dataNascimento: string | null;
  genero: Genero | null;
  telefone: string | null;
  processo: string | null;
  createdAt: Date;
}

export interface Documento {
  id: string;
  tipo: TipoDocumento;
  textoOriginal: string | null;
  fonte: 'texto' | 'ficheiro';
  nomeFicheiro: string | null;
  campos: Campo[];
  requerRevisao: boolean;
  estado: EstadoDocumento;
  validacao: Validacao | null;
  entidadeTipo: TipoEntidade | null;
  entidadeId: string | null;
  createdAt: Date;
}

export interface PedidoExame {
  id: string;
  pacienteId: string;
  exame: string;
  prioridade: Prioridade;
  equipa: string | null;
  estado: EstadoPedido;
  solicitadoEm: Date;
  concluidoEm: Date | null;
  origem: Origem;
  documentoId: string | null;
}

export interface Factura {
  id: string;
  pacienteId: string;
  numero: string | null;
  descricao: string | null;
  valor: number;
  moeda: string;
  estado: EstadoFactura;
  emitidaEm: Date;
  aprovadaEm: Date | null;
  aprovacao: Validacao | null;
  documentoId: string | null;
}

export interface Consulta {
  id: string;
  pacienteId: string;
  especialidade: string | null;
  inicio: Date | null;
  chegadaEm: Date | null;
  atendidoEm: Date | null;
  estado: EstadoConsulta;
}

export interface Tarefa {
  id: string;
  titulo: string;
  tipo: TipoTarefa;
  equipa: string;
  estado: EstadoTarefa;
  prazo: Date | null;
  concluidaEm: Date | null;
  escalada: boolean;
  refTipo: string | null;
  refId: string | null;
  decisao: Decisao | null;
  createdAt: Date;
}

export interface EventoAuditoria {
  id: number;
  evento: string;
  regra: string;
  acao: string;
  detalhe: unknown;
  em: Date;
}

/** Como um tipo fica depois de passar por JSON: as datas viram strings. */
export type Jsonify<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? Jsonify<U>[]
    : T extends object
      ? { [K in keyof T]: Jsonify<T[K]> }
      : T;

// Métricas do painel

export interface Baseline {
  encaminhamentoMin: number;
  aprovacaoFacturaMin: number;
  registoDocumentoMin: number;
  revisaoDocumentoMin: number;
}

export interface AntesDepois {
  id: 'encaminhamento' | 'factura' | 'documento';
  nome: string;
  antes: number;
  depois: number | null;
  nota: string;
}

export interface Metricas {
  geradoEm: Date;
  exames: {
    total: number;
    concluidos: number;
    pendentes: number;
    tempoMedioMin: number | null;
    porPrioridade: { prioridade: Prioridade; concluidos: number; tempoMedioMin: number | null }[];
  };
  facturas: {
    total: number;
    automaticas: number;
    manuais: number;
    pendentes: number;
    rejeitadas: number;
    autoPct: number | null;
    tempoMedioMin: number | null;
  };
  documentos: {
    total: number;
    emRevisao: number;
    rejeitados: number;
    validadosAuto: number;
    validadosManual: number;
    autoPct: number | null;
  };
  tarefas: {
    abertas: number;
    atrasadas: number;
    escaladas: number;
    slaExamesPct: number | null;
    porEquipa: { equipa: string; abertas: number; atrasadas: number }[];
  };
  espera: { atendidas: number; tempoMedioMin: number | null };
  antesDepois: AntesDepois[];
}

// FHIR R4 (subconjunto usado)

export interface FhirReferencia {
  reference: string;
}

export interface FhirPatient {
  resourceType: 'Patient';
  id: string;
  identifier?: { system: string; value: string }[];
  name: { text: string; family?: string; given: string[] }[];
  gender: 'male' | 'female' | 'other' | 'unknown';
  birthDate?: string;
  telecom?: { system: 'phone'; value: string }[];
}

export interface FhirServiceRequest {
  resourceType: 'ServiceRequest';
  id: string;
  status: 'active' | 'completed' | 'revoked' | 'unknown';
  intent: 'order';
  priority: 'urgent' | 'routine';
  code: { text: string };
  subject: FhirReferencia;
  authoredOn?: string;
}

export interface FhirAppointment {
  resourceType: 'Appointment';
  id: string;
  status: 'booked' | 'arrived' | 'fulfilled' | 'cancelled' | 'proposed';
  description?: string;
  start?: string;
  participant: { actor: FhirReferencia; status: 'accepted' }[];
}

export interface FhirInvoice {
  resourceType: 'Invoice';
  id: string;
  status: 'draft' | 'issued' | 'balanced' | 'cancelled';
  subject: FhirReferencia;
  date?: string;
  lineItem?: { chargeItemCodeableConcept: { text: string } }[];
  totalGross: { value: number; currency: string };
}

export type FhirRecurso = FhirPatient | FhirServiceRequest | FhirAppointment | FhirInvoice;

export interface FhirBundle<T = FhirRecurso> {
  resourceType: 'Bundle';
  type: 'searchset';
  total: number;
  entry: { fullUrl: string; resource: T }[];
}
