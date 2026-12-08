import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../src/config.js';
import { avaliar, type AcaoDeRegra } from '../src/workflow/rules.js';

const now = new Date('2026-11-30T10:00:00Z');
const ctx = { now, config };
const H = 3600 * 1000;

const tarefaDe = (acoes: AcaoDeRegra[]) => {
  const a = acoes.find((x) => x.acao === 'criar_tarefa');
  assert.ok(a && a.acao === 'criar_tarefa', 'devia criar uma tarefa');
  return a.tarefa;
};
const estadosDefinidos = (acoes: AcaoDeRegra[]) =>
  acoes.flatMap((a) => (a.acao === 'definir_estado' ? [a.campos] : []));

test('exame urgente: tarefa com prazo de 2h para a equipa certa', () => {
  const acoes = avaliar('exame.pedido', { pedidoId: 'p1', exame: 'TAC', prioridade: 'urgente', equipa: 'imagiologia', pacienteNome: 'Ana' }, ctx);
  const tarefa = tarefaDe(acoes);
  assert.equal(tarefa.equipa, 'imagiologia');
  assert.equal(tarefa.prazo.getTime(), now.getTime() + 2 * H);
  assert.ok(estadosDefinidos(acoes).some((c) => c.estado === 'em-curso'));
});

test('exame normal: prazo de 24h', () => {
  const acoes = avaliar('exame.pedido', { pedidoId: 'p1', exame: 'Glicemia', prioridade: 'normal', equipa: 'laboratorio', pacienteNome: 'Ana' }, ctx);
  assert.equal(tarefaDe(acoes).prazo.getTime(), now.getTime() + 24 * H);
});

test('factura acima do limite pede aprovação; no limite aprova sozinha', () => {
  const acima = avaliar('factura.criada', { facturaId: 'f1', valor: 500001, numero: '1', pacienteNome: 'Ana' }, ctx);
  assert.equal(tarefaDe(acima).equipa, 'financeiro');
  assert.ok(estadosDefinidos(acima).some((c) => c.estado === 'pendente-aprovacao'));
  assert.ok(!estadosDefinidos(acima).some((c) => c.estado === 'aprovada'));

  const noLimite = avaliar('factura.criada', { facturaId: 'f2', valor: 500000, numero: '2', pacienteNome: 'Ana' }, ctx);
  assert.ok(estadosDefinidos(noLimite).some((c) => c.estado === 'aprovada' && c.aprovacao === 'automatica'));
  assert.ok(!noLimite.some((a) => a.acao === 'criar_tarefa'));
});

test('conclusão de tarefa de exame fecha o pedido', () => {
  const [a] = avaliar('tarefa.concluida', { tipo: 'exame', refId: 'p1' }, ctx);
  assert.ok(a && a.acao === 'definir_estado');
  assert.equal(a.modelo, 'ServiceRequest');
  assert.equal(a.campos.estado, 'concluido');
});

test('decisão manual da factura é aplicada', () => {
  const [a] = avaliar('tarefa.concluida', { tipo: 'aprovacao_factura', refId: 'f1', decisao: 'rejeitada' }, ctx);
  assert.ok(a && a.acao === 'definir_estado');
  assert.equal(a.campos.estado, 'rejeitada');
  assert.equal(a.campos.aprovacao, 'manual');
});

test('atraso: só escala tarefas abertas, vencidas e ainda não escaladas', () => {
  const base = { tarefaId: 't1', titulo: 'X', equipa: 'laboratorio', estado: 'aberta' as const, escalada: false };
  const antes = new Date(now.getTime() - H);
  const depois = new Date(now.getTime() + H);
  const vencida = avaliar('tarefa.verificar', { ...base, prazo: antes }, ctx);
  assert.deepEqual(vencida.map((a) => a.acao).sort(), ['alerta', 'escalar_tarefa']);
  assert.equal(avaliar('tarefa.verificar', { ...base, prazo: depois }, ctx).length, 0);
  assert.equal(avaliar('tarefa.verificar', { ...base, prazo: antes, escalada: true }, ctx).length, 0);
  assert.equal(avaliar('tarefa.verificar', { ...base, prazo: antes, estado: 'concluida' }, ctx).length, 0);
  assert.equal(avaliar('tarefa.verificar', { ...base, prazo: null }, ctx).length, 0);
});
