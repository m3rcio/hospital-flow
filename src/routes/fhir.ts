import { Router, type Response } from 'express';
import type { Db, Ctx } from '../db/index.js';
import {
  bundle,
  FhirError,
  fromFhirServiceRequest,
  operationOutcome,
  toFhirAppointment,
  toFhirInvoice,
  toFhirPatient,
  toFhirServiceRequest,
} from '../fhir/mapeadores.js';
import { estadoHttp } from '../lib/erros.js';
import { texto, wrap } from '../lib/http.js';
import { ehUuid } from '../lib/util.js';
import { criarPedidoExame } from '../services/entidades.js';
import type { Consulta, Factura, FhirRecurso, Paciente, PedidoExame } from '../tipos.js';

// Nomes de tabela/coluna vêm daqui (lista branca), nunca do pedido.
interface Recurso {
  tabela: string;
  /** Coluna que liga o recurso ao paciente (para pesquisar com ?patient=). */
  colPaciente: string;
  ordem: string;
  mapear(linha: never): FhirRecurso;
  ler(db: Db, paciente: string | null): Promise<FhirRecurso[]>;
  lerUm(db: Db, id: string): Promise<FhirRecurso | null>;
}

function recurso<T>(tabela: string, colPaciente: string, ordem: string, mapear: (linha: T) => FhirRecurso): Recurso {
  return {
    tabela,
    colPaciente,
    ordem,
    mapear: mapear as (linha: never) => FhirRecurso,
    async ler(db, paciente) {
      const linhas = await db.many<T>(
        `SELECT * FROM ${tabela} WHERE ($1::uuid IS NULL OR ${colPaciente} = $1::uuid) ORDER BY ${ordem} LIMIT 100`,
        [paciente],
      );
      return linhas.map(mapear);
    },
    async lerUm(db, id) {
      const linha = await db.one<T>(`SELECT * FROM ${tabela} WHERE id = $1`, [id]);
      return linha ? mapear(linha) : null;
    },
  };
}

const RECURSOS: Record<string, Recurso> = {
  Patient: recurso<Paciente>('patients', 'id', 'nome', toFhirPatient),
  ServiceRequest: recurso<PedidoExame>('service_requests', 'paciente_id', 'solicitado_em DESC', toFhirServiceRequest),
  Appointment: recurso<Consulta>('appointments', 'paciente_id', 'inicio DESC NULLS LAST', toFhirAppointment),
  Invoice: recurso<Factura>('invoices', 'paciente_id', 'emitida_em DESC', toFhirInvoice),
};

const fhir = (res: Response, status: number, corpo: unknown): void => {
  res.status(status).type('application/fhir+json').send(JSON.stringify(corpo));
};
const naoEncontrado = (res: Response, msg: string): void => fhir(res, 404, operationOutcome('error', 'not-found', msg));

export function fhirRouter({ db, tx }: Ctx): Router {
  const router = Router();

  router.get('/metadata', (_req, res) =>
    fhir(res, 200, {
      resourceType: 'CapabilityStatement',
      status: 'draft',
      kind: 'instance',
      fhirVersion: '4.0.1',
      format: ['json'],
      rest: [
        {
          mode: 'server',
          resource: Object.keys(RECURSOS).map((type) => ({
            type,
            interaction: [{ code: 'read' }, { code: 'search-type' }, ...(type === 'ServiceRequest' ? [{ code: 'create' }] : [])],
          })),
        },
      ],
    }),
  );

  // Tudo o que existe sobre um paciente, num só Bundle (vista integrada)
  router.get(
    /^\/Patient\/([^/]+)\/\$everything$/,
    wrap(async (req, res) => {
      const pid = req.params[0];
      if (!ehUuid(pid)) return naoEncontrado(res, 'Paciente não encontrado.');
      const paciente = await db.one<Paciente>('SELECT * FROM patients WHERE id = $1', [pid]);
      if (!paciente) return naoEncontrado(res, 'Paciente não encontrado.');
      const [pedidos, consultas, facturas] = await Promise.all([
        db.many<PedidoExame>('SELECT * FROM service_requests WHERE paciente_id = $1 ORDER BY solicitado_em DESC', [pid]),
        db.many<Consulta>('SELECT * FROM appointments WHERE paciente_id = $1 ORDER BY inicio DESC NULLS LAST', [pid]),
        db.many<Factura>('SELECT * FROM invoices WHERE paciente_id = $1 ORDER BY emitida_em DESC', [pid]),
      ]);
      const recursos: FhirRecurso[] = [
        toFhirPatient(paciente),
        ...pedidos.map(toFhirServiceRequest),
        ...consultas.map(toFhirAppointment),
        ...facturas.map(toFhirInvoice),
      ];
      fhir(res, 200, bundle(recursos));
    }),
  );

  router.post(
    '/ServiceRequest',
    wrap(async (req, res) => {
      const dados = fromFhirServiceRequest(req.body);
      const pedido = await tx(async (d) => {
        const paciente = ehUuid(dados.pacienteId) ? await d.one<Paciente>('SELECT * FROM patients WHERE id = $1', [dados.pacienteId]) : null;
        if (!paciente) throw new FhirError('Paciente referenciado não existe.', 404, 'not-found');
        return criarPedidoExame(d, { paciente, exame: dados.exame, prioridade: dados.prioridade, origem: 'fhir' });
      });
      res.set('Location', `/fhir/ServiceRequest/${pedido.id}`);
      fhir(res, 201, toFhirServiceRequest(pedido));
    }),
  );

  router.get(
    '/:tipo',
    wrap(async (req, res) => {
      // hasOwn: "constructor" ou "toString" existem em qualquer objecto e não são recursos.
      const r = Object.hasOwn(RECURSOS, req.params.tipo) ? RECURSOS[req.params.tipo] : undefined;
      if (!r) return naoEncontrado(res, `Recurso "${req.params.tipo}" não suportado.`);
      const pesquisa = texto(req.query.patient);
      if (pesquisa && !ehUuid(pesquisa)) return fhir(res, 200, bundle([]));
      fhir(res, 200, bundle(await r.ler(db, pesquisa)));
    }),
  );

  router.get(
    '/:tipo/:id',
    wrap(async (req, res) => {
      const r = Object.hasOwn(RECURSOS, req.params.tipo) ? RECURSOS[req.params.tipo] : undefined;
      if (!r || !ehUuid(req.params.id)) return naoEncontrado(res, 'Recurso não encontrado.');
      const encontrado = await r.lerUm(db, req.params.id);
      if (!encontrado) return naoEncontrado(res, 'Recurso não encontrado.');
      fhir(res, 200, encontrado);
    }),
  );

  // Os erros FHIR respondem como OperationOutcome
  router.use((err: unknown, _req: unknown, res: Response, _next: unknown) => {
    const status = estadoHttp(err);
    if (status === 500) console.error(err);
    const code = err instanceof FhirError ? err.code : 'exception';
    fhir(res, status, operationOutcome('error', code, status === 500 || !(err instanceof Error) ? 'Erro interno.' : err.message));
  });

  return router;
}
