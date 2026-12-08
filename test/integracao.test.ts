import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { iniciar } from './helpers.js';

const ms = (s: string) => new Date(s).getTime();

const env = await iniciar();

const PEDIDO = (nome: string, exame = 'Hemograma completo', prio = 'Normal', proc = 'P-1') => `PEDIDO DE EXAME
Paciente: ${nome}
Data de nascimento: 12/03/1985
Processo nº: ${proc}
Exames: ${exame}
Prioridade: ${prio}
Data: 20/11/2026`;

const FACTURA = (valor: string, proc = 'P-1', nome = 'Maria Kiala') => `FACTURA Nº 2026/${valor}
Paciente: ${nome}
Processo nº: ${proc}
Descrição: Internamento
Valor total: ${valor} Kz
Data de emissão: 20/11/2026`;

describe('integração (PostgreSQL)', { skip: !env && 'PostgreSQL de teste indisponível (ver TEST_DATABASE_URL)' }, () => {
  after(() => env?.fechar());
  const http: NonNullable<typeof env>['http'] = (...a) => env!.http(...a);

  test('pedido limpo é validado sozinho e gera tarefa para a equipa certa', async () => {
    const r = await http('POST', '/api/documents', { texto: PEDIDO('Maria Kiala', 'Ecografia abdominal', 'Urgente') });
    assert.equal(r.status, 201);
    assert.equal(r.body.estado, 'validado');
    assert.equal(r.body.validacao, 'automatica');
    assert.equal(r.body.entidadeTipo, 'ServiceRequest');

    const { body: tarefas } = await http('GET', '/api/tasks?estado=aberta');
    assert.equal(tarefas.length, 1);
    assert.equal(tarefas[0].equipa, 'imagiologia');
    assert.equal(tarefas[0].tipo, 'exame');
    const horas = (ms(tarefas[0].prazo) - ms(tarefas[0].createdAt)) / 3600000;
    assert.equal(horas, 2);

    const { body: fhir } = await http('GET', `/fhir/ServiceRequest/${r.body.entidadeId}`);
    assert.equal(fhir.status, 'active'); // regra pôs o pedido em curso
    assert.equal(fhir.priority, 'urgent');
  });

  test('concluir a tarefa fecha o pedido; repetir dá 409', async () => {
    const { body: [tarefa] } = await http('GET', '/api/tasks?estado=aberta');
    const c = await http('POST', `/api/tasks/${tarefa.id}/concluir`, {});
    assert.equal(c.status, 200);
    assert.equal(c.body.estado, 'concluida');
    const { body: fhir } = await http('GET', `/fhir/ServiceRequest/${tarefa.refId}`);
    assert.equal(fhir.status, 'completed');
    assert.equal((await http('POST', `/api/tasks/${tarefa.id}/concluir`, {})).status, 409);
    assert.equal((await http('POST', '/api/tasks/nao-e-uuid/concluir', {})).status, 404);
  });

  test('documento duvidoso vai para revisão e só gera entidades depois de corrigido', async () => {
    const r = await http('POST', '/api/documents', { texto: PEDIDO('J0ao Mateus', 'Glicemia', 'Normal', 'P-2') });
    assert.equal(r.body.estado, 'revisao');
    assert.equal(r.body.entidadeId, null);
    const antes = (await http('GET', '/api/tasks?estado=aberta')).body.length;

    // sem corrigir o nome não passa
    const mau = await http('POST', `/api/documents/${r.body.id}/validar`, { campos: { paciente: '' } });
    assert.equal(mau.status, 422);

    const ok = await http('POST', `/api/documents/${r.body.id}/validar`, { campos: { paciente: 'João Mateus' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.validacao, 'manual');
    assert.equal((await http('GET', '/api/tasks?estado=aberta')).body.length, antes + 1);
    assert.equal((await http('POST', `/api/documents/${r.body.id}/validar`, {})).status, 409);

    const { body: pacientes } = await http('GET', '/api/patients');
    assert.ok(pacientes.some((p: any) => p.nome === 'João Mateus'));
    assert.ok(!pacientes.some((p: any) => p.nome === 'J0ao Mateus'));
  });

  test('rejeitar um documento não cria nada', async () => {
    const r = await http('POST', '/api/documents', { texto: 'recibo qualquer sem tipo' });
    assert.equal(r.body.estado, 'revisao');
    assert.equal(r.body.tipo, 'desconhecido');
    assert.equal((await http('POST', `/api/documents/${r.body.id}/validar`, {})).status, 422);
    const rej = await http('POST', `/api/documents/${r.body.id}/rejeitar`);
    assert.equal(rej.body.estado, 'rejeitado');
  });

  test('revisão pode definir o tipo de um documento desconhecido', async () => {
    const r = await http('POST', '/api/documents', { texto: 'texto ilegível' });
    const ok = await http('POST', `/api/documents/${r.body.id}/validar`, {
      tipo: 'factura',
      campos: { paciente: 'Rui Pinto', valor: '80 000,00' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.entidadeTipo, 'Invoice');
  });

  test('facturas: pequena aprova-se sozinha, grande espera decisão humana', async () => {
    const pequena = await http('POST', '/api/documents', { texto: FACTURA('120.000,00') });
    const grande = await http('POST', '/api/documents', { texto: FACTURA('900.000,00') });

    const f1 = (await http('GET', `/fhir/Invoice/${pequena.body.entidadeId}`)).body;
    const f2 = (await http('GET', `/fhir/Invoice/${grande.body.entidadeId}`)).body;
    assert.equal(f1.status, 'issued');
    assert.equal(f1.totalGross.value, 120000);
    assert.equal(f2.status, 'draft');

    const { body: abertas } = await http('GET', '/api/tasks?estado=aberta&equipa=financeiro');
    assert.equal(abertas.length, 1);
    assert.equal((await http('POST', `/api/tasks/${abertas[0].id}/concluir`, {})).status, 400); // falta decisão
    await http('POST', `/api/tasks/${abertas[0].id}/concluir`, { decisao: 'rejeitada' });
    assert.equal((await http('GET', `/fhir/Invoice/${grande.body.entidadeId}`)).body.status, 'cancelled');
  });

  test('o mesmo processo reutiliza o paciente', async () => {
    const antes = (await http('GET', '/api/patients')).body.length;
    await http('POST', '/api/documents', { texto: PEDIDO('Maria Kiala', 'Urina tipo II', 'Normal', 'P-1') });
    assert.equal((await http('GET', '/api/patients')).body.length, antes);
  });

  test('atrasos: tarefa vencida é escalada uma única vez e fica auditada', async () => {
    await http('POST', '/api/documents', { texto: PEDIDO('Zita Fernandes', 'TAC crânio', 'Urgente', 'P-9') });
    await env!.ctx.db.run(`UPDATE tasks SET prazo = now() - interval '3 hours' WHERE estado = 'aberta' AND equipa = 'imagiologia'`);
    const r1 = await http('POST', '/api/workflow/verificar-atrasos');
    assert.equal(r1.body.escaladas, 1);
    const r2 = await http('POST', '/api/workflow/verificar-atrasos');
    assert.equal(r2.body.escaladas, 0);
    const { body: eventos } = await http('GET', '/api/events');
    assert.ok(eventos.some((e: any) => e.regra === 'tarefa-em-atraso' && e.acao === 'alerta'));
  });

  test('FHIR: Patient, $everything, pesquisa e criação de ServiceRequest', async () => {
    const meta = await http('GET', '/fhir/metadata');
    assert.equal(meta.body.resourceType, 'CapabilityStatement');
    assert.match(meta.headers.get('content-type') ?? '', /fhir\+json/);

    const { body: lista } = await http('GET', '/fhir/Patient');
    assert.equal(lista.resourceType, 'Bundle');
    const maria = lista.entry.map((e: any) => e.resource).find((p: any) => p.identifier?.[0]?.value === 'P-1');
    assert.equal(maria.name[0].text, 'Maria Kiala');
    assert.equal(maria.birthDate, '1985-03-12');

    const { body: tudo } = await http('GET', `/fhir/Patient/${maria.id}/$everything`);
    const tipos = tudo.entry.map((e: any) => e.resource.resourceType);
    assert.ok(tipos.includes('Patient') && tipos.includes('ServiceRequest') && tipos.includes('Invoice'));

    const { body: soDela } = await http('GET', `/fhir/ServiceRequest?patient=${maria.id}`);
    assert.ok(soDela.entry.every((e: any) => e.resource.subject.reference === `Patient/${maria.id}`));

    const novo = await http(
      'POST',
      '/fhir/ServiceRequest',
      { resourceType: 'ServiceRequest', status: 'active', intent: 'order', code: { text: 'Hemoglobina' }, subject: { reference: `Patient/${maria.id}` } },
      { 'content-type': 'application/fhir+json' },
    );
    assert.equal(novo.status, 201);
    assert.match(novo.headers.get('location') ?? '', /^\/fhir\/ServiceRequest\//);
    const tarefas = (await http('GET', '/api/tasks?equipa=laboratorio')).body;
    assert.ok(tarefas.some((t: any) => t.titulo.startsWith('Hemoglobina')));
  });

  test('FHIR: erros respondem como OperationOutcome', async () => {
    const invalido = await http('POST', '/fhir/ServiceRequest', { resourceType: 'ServiceRequest' }, { 'content-type': 'application/fhir+json' });
    assert.equal(invalido.status, 422);
    assert.equal(invalido.body.resourceType, 'OperationOutcome');

    const inexistente = await http(
      'POST',
      '/fhir/ServiceRequest',
      { resourceType: 'ServiceRequest', code: { text: 'X' }, subject: { reference: 'Patient/00000000-0000-0000-0000-000000000000' } },
      { 'content-type': 'application/fhir+json' },
    );
    assert.equal(inexistente.status, 404);
    assert.equal((await http('GET', '/fhir/Patient/xxx')).status, 404);
    assert.equal((await http('GET', '/fhir/Coisa')).status, 404);
  });

  test('entradas hostis não dão 500', async () => {
    assert.equal((await http('POST', '/api/documents', { texto: '   ' })).status, 400);
    const enorme = await http('POST', '/api/documents', { texto: FACTURA('99999999999999999999,00') });
    assert.ok(enorme.status < 500, `esperava erro de cliente, veio ${enorme.status}`);
    assert.ok([200, 201, 400, 409, 422].includes(enorme.status));
  });

  test('nomes herdados de Object não são tratados como recursos nem tipos', async () => {
    assert.equal((await http('GET', '/fhir/constructor')).status, 404);
    assert.equal((await http('GET', '/fhir/__proto__')).status, 404);
    const r = await http('POST', '/api/documents', { texto: 'texto ilegível' });
    assert.equal((await http('POST', `/api/documents/${r.body.id}/validar`, { tipo: 'constructor' })).status, 400);
    await http('POST', `/api/documents/${r.body.id}/rejeitar`);
  });

  test('métricas reflectem o que aconteceu', async () => {
    const { status, body: m } = await http('GET', '/api/metrics');
    assert.equal(status, 200);
    assert.ok(m.exames.total >= 4);
    assert.ok(m.exames.concluidos >= 1);
    assert.ok(m.documentos.total >= 6);
    assert.ok(m.documentos.autoPct > 0 && m.documentos.autoPct < 100);
    assert.ok(m.facturas.automaticas >= 1);
    assert.ok(m.tarefas.escaladas >= 1);
    assert.equal(m.antesDepois.length, 3);
    assert.equal(m.antesDepois.find((x: any) => x.id === 'encaminhamento').depois, 0);
  });
});
