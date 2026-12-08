// Mapeadores entre o modelo interno (linhas SQL em camelCase) e recursos FHIR R4 (subconjunto).
import type {
  Consulta,
  Factura,
  FhirAppointment,
  FhirBundle,
  FhirInvoice,
  FhirPatient,
  FhirServiceRequest,
  Genero,
  Paciente,
  PedidoExame,
  Prioridade,
} from '../tipos.js';

const SISTEMA_PROCESSO = 'urn:hospital-flow:processo';
const refPaciente = (r: { pacienteId: string }) => ({ reference: `Patient/${r.pacienteId}` });
const iso = (d: Date | null | undefined): string | undefined => (d ? new Date(d).toISOString() : undefined);

export class FhirError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 422, code = 'invalid') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const operationOutcome = (severity: 'error' | 'warning', code: string, diagnostics: string) => ({
  resourceType: 'OperationOutcome' as const,
  issue: [{ severity, code, diagnostics }],
});

export function toFhirPatient(p: Paciente): FhirPatient {
  const partes = String(p.nome || '').trim().split(/\s+/);
  const generos: Record<Genero, FhirPatient['gender']> = { masculino: 'male', feminino: 'female', outro: 'other' };
  return {
    resourceType: 'Patient',
    id: String(p.id),
    identifier: p.processo ? [{ system: SISTEMA_PROCESSO, value: p.processo }] : undefined,
    name: [{ text: p.nome, family: partes.length > 1 ? partes[partes.length - 1] : undefined, given: partes.slice(0, -1) }],
    gender: p.genero ? generos[p.genero] : 'unknown',
    birthDate: p.dataNascimento || undefined,
    telecom: p.telefone ? [{ system: 'phone', value: p.telefone }] : undefined,
  };
}

export function toFhirServiceRequest(r: PedidoExame): FhirServiceRequest {
  const estados: Record<PedidoExame['estado'], FhirServiceRequest['status']> = {
    pedido: 'active',
    'em-curso': 'active',
    concluido: 'completed',
    cancelado: 'revoked',
  };
  return {
    resourceType: 'ServiceRequest',
    id: String(r.id),
    status: estados[r.estado],
    intent: 'order',
    priority: r.prioridade === 'urgente' ? 'urgent' : 'routine',
    code: { text: r.exame },
    subject: refPaciente(r),
    authoredOn: iso(r.solicitadoEm),
  };
}

export function toFhirAppointment(a: Consulta): FhirAppointment {
  const estados: Record<Consulta['estado'], FhirAppointment['status']> = {
    agendado: 'booked',
    chegou: 'arrived',
    concluido: 'fulfilled',
    cancelado: 'cancelled',
  };
  return {
    resourceType: 'Appointment',
    id: String(a.id),
    status: estados[a.estado],
    description: a.especialidade ?? undefined,
    start: iso(a.inicio),
    participant: [{ actor: refPaciente(a), status: 'accepted' }],
  };
}

export function toFhirInvoice(i: Factura): FhirInvoice {
  const estados: Record<Factura['estado'], FhirInvoice['status']> = {
    'pendente-aprovacao': 'draft',
    aprovada: 'issued',
    paga: 'balanced',
    rejeitada: 'cancelled',
  };
  return {
    resourceType: 'Invoice',
    id: String(i.id),
    status: estados[i.estado],
    subject: refPaciente(i),
    date: iso(i.emitidaEm),
    lineItem: i.descricao ? [{ chargeItemCodeableConcept: { text: i.descricao } }] : undefined,
    totalGross: { value: i.valor, currency: i.moeda || 'AOA' },
  };
}

export interface PedidoFhirRecebido {
  pacienteId: string;
  exame: string;
  prioridade: Prioridade;
}

/** Valida um ServiceRequest vindo de outro sistema. O corpo é `unknown`: nada é assumido. */
export function fromFhirServiceRequest(corpo: unknown): PedidoFhirRecebido {
  const r = (corpo ?? {}) as {
    resourceType?: unknown;
    priority?: unknown;
    code?: { text?: string; coding?: { display?: string }[] };
    subject?: { reference?: string };
  };
  if (r.resourceType !== 'ServiceRequest') throw new FhirError('resourceType deve ser "ServiceRequest".');
  const exame = r.code?.text || r.code?.coding?.[0]?.display;
  if (!exame) throw new FhirError('Falta code.text (ou code.coding[0].display).');
  const m = /^Patient\/(.+)$/.exec(r.subject?.reference || '');
  if (!m) throw new FhirError('subject.reference deve ter o formato "Patient/{id}".');
  return {
    pacienteId: m[1],
    exame,
    prioridade: r.priority === 'urgent' || r.priority === 'asap' || r.priority === 'stat' ? 'urgente' : 'normal',
  };
}

export const bundle = <T extends { resourceType: string; id: string }>(resources: T[]): FhirBundle<T> => ({
  resourceType: 'Bundle',
  type: 'searchset',
  total: resources.length,
  entry: resources.map((resource) => ({ fullUrl: `${resource.resourceType}/${resource.id}`, resource })),
});
