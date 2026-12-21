import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ehTipoValido, extrair, parseData, parseValor, type Extracao } from '../src/extraction/extractor.js';

const get = (r: Extracao, nome: string) => r.campos.find((c) => c.nome === nome)?.valor;

const PEDIDO = `PEDIDO DE EXAME
Paciente: Maria Kiala
Data de nascimento: 12/03/1985
Processo nº: P-10021
Exames: Hemograma completo
Prioridade: Urgente
Data: 20/11/2026`;

test('pedido limpo é extraído sem revisão', () => {
  const r = extrair(PEDIDO);
  assert.equal(r.tipo, 'pedido_exame');
  assert.equal(get(r, 'paciente'), 'Maria Kiala');
  assert.equal(get(r, 'dataNascimento'), '1985-03-12');
  assert.equal(get(r, 'processo'), 'P-10021');
  assert.equal(get(r, 'exame'), 'Hemograma completo');
  assert.equal(get(r, 'prioridade'), 'urgente');
  assert.equal(get(r, 'data'), '2026-11-20');
  assert.equal(r.requerRevisao, false);
});

test('ruído de OCR num nome (dígito) manda para revisão', () => {
  const r = extrair(PEDIDO.replace('Maria Kiala', 'M4ria Kiala'));
  assert.equal(r.requerRevisao, true);
  assert.deepEqual(r.camposBaixaConfianca, ['paciente']);
});

test('exame em falta fica registado e exige revisão', () => {
  const r = extrair(PEDIDO.replace(/^Exames:.*$/m, ''));
  assert.deepEqual(r.camposEmFalta, ['exame']);
  assert.equal(r.requerRevisao, true);
});

test('prioridade por omissão é normal', () => {
  const r = extrair(PEDIDO.replace(/^Prioridade:.*$/m, ''));
  assert.equal(get(r, 'prioridade'), 'normal');
});

test('factura: valor com formato angolano', () => {
  const r = extrair(`FACTURA Nº 2026/0451
Paciente: Ana Neto
Processo nº: P-10077
Descrição: Internamento 3 dias
Valor total: 1.250.000,00 Kz
Data de emissão: 20/11/2026`);
  assert.equal(r.tipo, 'factura');
  assert.equal(get(r, 'numero'), '2026/0451');
  assert.equal(get(r, 'valor'), 1250000);
  assert.equal(r.requerRevisao, false);
});

test('factura: valor ilegível cai para revisão', () => {
  const r = extrair(`FACTURA Nº 10
Paciente: Ana Neto
Valor total: 1.2S0.000,00 Kz`);
  assert.equal(r.requerRevisao, true);
});

test('texto sem tipo reconhecível exige revisão', () => {
  const r = extrair('lista de compras: pão, leite');
  assert.equal(r.tipo, 'desconhecido');
  assert.equal(r.requerRevisao, true);
});

test('parseValor', () => {
  assert.equal(parseValor('1.250.000,00 Kz'), 1250000);
  assert.equal(parseValor('1 250 000,00'), 1250000);
  assert.equal(parseValor('1,250,000.00'), 1250000);
  assert.equal(parseValor('15.000'), 15000);
  assert.equal(parseValor('250,50'), 250.5);
  assert.equal(parseValor('abc'), null);
  assert.equal(parseValor(null), null);
});

test('parseData rejeita datas impossíveis', () => {
  assert.equal(parseData('05/03/2026'), '2026-03-05');
  assert.equal(parseData('31/02/2026'), null);
  assert.equal(parseData('sem data'), null);
});

test('ehTipoValido não se deixa enganar por nomes herdados de Object', () => {
  assert.equal(ehTipoValido('factura'), true);
  assert.equal(ehTipoValido('pedido_exame'), true);
  for (const intruso of ['desconhecido', 'constructor', 'toString', '__proto__', '', 42, null]) {
    assert.equal(ehTipoValido(intruso), false, `"${String(intruso)}" não devia ser um tipo válido`);
  }
});
