import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromFhirServiceRequest, toFhirPatient } from '../src/fhir/mapeadores.js';
import { calcularMetricas } from '../src/metrics/metricas.js';
import type { Baseline } from '../src/tipos.js';

const t = (iso: string): Date => new Date(iso);
const agora = t('2026-11-30T12:00:00Z');
const baseline: Baseline = { encaminhamentoMin: 30, aprovacaoFacturaMin: 1440, registoDocumentoMin: 6, revisaoDocumentoMin: 1.5 };

test('métricas: médias, percentagens e atrasos', () => {
  const m = calcularMetricas({
    agora,
    baseline,
    pedidos: [
      { id: 'p1', prioridade: 'urgente', estado: 'concluido', solicitadoEm: t('2026-11-30T08:00:00Z'), concluidoEm: t('2026-11-30T09:00:00Z') },
      { id: 'p2', prioridade: 'normal', estado: 'concluido', solicitadoEm: t('2026-11-30T08:00:00Z'), concluidoEm: t('2026-11-30T11:00:00Z') },
      { id: 'p3', prioridade: 'normal', estado: 'em-curso', solicitadoEm: t('2026-11-30T10:00:00Z') },
    ],
    facturas: [
      { estado: 'aprovada', aprovacao: 'automatica', emitidaEm: t('2026-11-29T10:00:00Z'), aprovadaEm: t('2026-11-29T10:00:00Z') },
      { estado: 'aprovada', aprovacao: 'manual', emitidaEm: t('2026-11-29T10:00:00Z'), aprovadaEm: t('2026-11-29T12:00:00Z') },
      { estado: 'pendente-aprovacao', emitidaEm: t('2026-11-30T10:00:00Z') },
    ],
    tarefas: [
      { tipo: 'exame', refId: 'p1', createdAt: t('2026-11-30T08:06:00Z'), estado: 'concluida', equipa: 'laboratorio', prazo: t('2026-11-30T10:00:00Z'), concluidaEm: t('2026-11-30T09:00:00Z') },
      { tipo: 'exame', refId: 'p2', createdAt: t('2026-11-30T08:00:00Z'), estado: 'concluida', equipa: 'laboratorio', prazo: t('2026-11-30T10:00:00Z'), concluidaEm: t('2026-11-30T11:00:00Z') },
      { tipo: 'exame', refId: 'p3', createdAt: t('2026-11-30T10:00:00Z'), estado: 'aberta', equipa: 'laboratorio', prazo: t('2026-11-30T11:00:00Z'), escalada: true },
      { tipo: 'aprovacao_factura', estado: 'aberta', equipa: 'financeiro', prazo: t('2026-12-01T10:00:00Z') },
    ],
    documentos: [
      { estado: 'validado', validacao: 'automatica' },
      { estado: 'validado', validacao: 'automatica' },
      { estado: 'validado', validacao: 'manual' },
      { estado: 'revisao' },
    ],
    consultas: [{ chegadaEm: t('2026-11-30T08:00:00Z'), atendidoEm: t('2026-11-30T08:30:00Z') }],
  });

  assert.equal(m.exames.tempoMedioMin, 120);
  assert.equal(m.exames.pendentes, 1);
  assert.equal(m.exames.porPrioridade[0].tempoMedioMin, 60);
  assert.equal(m.facturas.autoPct, 50);
  assert.equal(m.facturas.tempoMedioMin, 60);
  assert.equal(m.facturas.pendentes, 1);
  assert.equal(m.documentos.autoPct, 50);
  assert.equal(m.documentos.emRevisao, 1);
  assert.equal(m.tarefas.abertas, 2);
  assert.equal(m.tarefas.atrasadas, 1);
  assert.equal(m.tarefas.escaladas, 1);
  assert.equal(m.tarefas.slaExamesPct, 50);
  assert.deepEqual(m.tarefas.porEquipa.find((e) => e.equipa === 'laboratorio'), { equipa: 'laboratorio', abertas: 1, atrasadas: 1 });
  assert.equal(m.espera.tempoMedioMin, 30);
  const item = (id: string) => m.antesDepois.find((x) => x.id === id);
  assert.equal(item('encaminhamento')?.depois, 2); // (6 + 0 + 0) / 3
  assert.equal(item('factura')?.depois, 60);
  assert.equal(item('documento')?.depois, 1.5 / 4);
  assert.ok(!m.antesDepois.some((x) => (x.id as string) === 'exame'), 'o tempo de conclusão do exame não é uma melhoria atribuível ao sistema');
});

test('métricas sem dados não rebentam', () => {
  const m = calcularMetricas({ agora, baseline });
  assert.equal(m.exames.tempoMedioMin, null);
  assert.equal(m.facturas.autoPct, null);
  assert.equal(m.tarefas.slaExamesPct, null);
});

test('FHIR: Patient e validação do ServiceRequest recebido', () => {
  const p = toFhirPatient({
    id: 'abc',
    nome: 'Maria da Silva Kiala',
    nomeNorm: 'maria da silva kiala',
    processo: 'P-1',
    genero: 'feminino',
    dataNascimento: '1985-03-12',
    telefone: null,
    createdAt: agora,
  });
  assert.equal(p.name[0].family, 'Kiala');
  assert.deepEqual(p.name[0].given, ['Maria', 'da', 'Silva']);
  assert.equal(p.gender, 'female');
  assert.equal(p.identifier?.[0].value, 'P-1');

  assert.throws(() => fromFhirServiceRequest({ resourceType: 'Patient' }), /ServiceRequest/);
  assert.throws(() => fromFhirServiceRequest({ resourceType: 'ServiceRequest', subject: { reference: 'Patient/1' } }), /code\.text/);
  assert.throws(() => fromFhirServiceRequest({ resourceType: 'ServiceRequest', code: { text: 'TAC' } }), /subject\.reference/);
  assert.throws(() => fromFhirServiceRequest(null), /ServiceRequest/);
  assert.deepEqual(
    fromFhirServiceRequest({ resourceType: 'ServiceRequest', code: { text: 'TAC' }, subject: { reference: 'Patient/9' }, priority: 'stat' }),
    { pacienteId: '9', exame: 'TAC', prioridade: 'urgente' },
  );
});
