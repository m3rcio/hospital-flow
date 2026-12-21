import { useState } from 'react';
import type { EventoAuditoria, FhirAppointment, FhirBundle, FhirInvoice, FhirPatient, FhirRecurso, FhirServiceRequest, Jsonify, Paciente as PacienteDb } from '../../../server/src/tipos';
import { useFetch } from '../api';
import { dataHora } from '../format';

const LINHA = {
  ServiceRequest: (r: FhirServiceRequest) => `${r.code.text}, estado ${r.status}, prioridade ${r.priority}`,
  Appointment: (r: FhirAppointment) => `${r.description || 'Consulta'}, estado ${r.status}`,
  Invoice: (r: FhirInvoice) => `${r.totalGross.value.toLocaleString('pt-PT')} ${r.totalGross.currency}, estado ${r.status}`,
};
type TipoGrupo = keyof typeof LINHA;
const GRUPOS: [TipoGrupo, string][] = [
  ['ServiceRequest', 'Pedidos de exame'],
  ['Appointment', 'Consultas'],
  ['Invoice', 'Facturas'],
];

function descrever(r: FhirRecurso): string {
  switch (r.resourceType) {
    case 'ServiceRequest':
      return LINHA.ServiceRequest(r);
    case 'Appointment':
      return LINHA.Appointment(r);
    case 'Invoice':
      return LINHA.Invoice(r);
    case 'Patient':
      return r.name[0]?.text ?? r.id;
  }
}

function Paciente({ id }: { id: string }) {
  const { dados, erro } = useFetch<FhirBundle>(id ? `/fhir/Patient/${id}/$everything` : null);
  if (!id) return <p className="vazio">Escolha um paciente para ver tudo o que o hospital sabe sobre ele, num só pedido.</p>;
  if (erro) return <p className="erro" role="alert">{erro}</p>;
  if (!dados) return <p className="carregar">A carregar…</p>;

  const recursos = dados.entry.map((e) => e.resource);
  const p = recursos.find((r): r is FhirPatient => r.resourceType === 'Patient');
  if (!p) return <p className="erro" role="alert">A resposta não inclui o paciente.</p>;
  return (
    <div className="vista-paciente">
      <h3>{p.name[0].text}</h3>
      <p className="meta">
        Processo {p.identifier?.[0]?.value ?? 'sem número'}
        {p.birthDate ? `, nascido a ${new Date(p.birthDate).toLocaleDateString('pt-PT')}` : ''}
      </p>
      {GRUPOS.map(([tipo, nome]) => {
        const itens = recursos.filter((r) => r.resourceType === tipo);
        return (
          <div key={tipo} className="grupo">
            <h4>{nome} ({itens.length})</h4>
            {itens.length ? (
              <ul className="lista-limpa linhas compacta">
                {itens.slice(0, 6).map((r) => <li key={r.id}>{descrever(r)}</li>)}
              </ul>
            ) : (
              <p className="vazio">Sem registos.</p>
            )}
          </div>
        );
      })}
      <details>
        <summary>Ver a resposta FHIR em bruto</summary>
        <pre className="original json">{JSON.stringify(dados, null, 2)}</pre>
      </details>
    </div>
  );
}

export default function Integracao() {
  const pacientes = useFetch<Jsonify<PacienteDb>[]>('/api/patients');
  const eventos = useFetch<Jsonify<EventoAuditoria>[]>('/api/events', { every: 30000 });
  const [pid, setPid] = useState('');

  return (
    <>
      <h1>Integração e auditoria</h1>
      <p className="sub">Os sistemas que hoje não se falam passam a trocar dados em FHIR, o formato padrão de saúde. Cada regra que dispara fica registada.</p>

      <section className="bloco" aria-labelledby="h-fhir">
        <h2 id="h-fhir">Vista integrada do paciente</h2>
        <div className="campo">
          <label htmlFor="pac">Paciente</label>
          <select id="pac" value={pid} onChange={(e) => setPid(e.target.value)}>
            <option value="">Escolher…</option>
            {pacientes.dados?.map((p) => (
              <option key={p.id} value={p.id}>{p.nome}{p.processo ? ` (${p.processo})` : ''}</option>
            ))}
          </select>
        </div>
        <p className="meta">Pedido feito: <code>GET /fhir/Patient/{'{id}'}/$everything</code></p>
        <Paciente id={pid} />
      </section>

      <section className="bloco" aria-labelledby="h-audit">
        <h2 id="h-audit">Registo das regras</h2>
        {eventos.erro && <p className="erro" role="alert">{eventos.erro}</p>}
        <div className="rolar">
          <table className="tabela">
            <thead>
              <tr><th>Quando</th><th>Regra</th><th>Acção</th><th>Detalhe</th></tr>
            </thead>
            <tbody>
              {eventos.dados?.slice(0, 25).map((e) => (
                <tr key={e.id}>
                  <td>{dataHora(e.em)}</td>
                  <td>{e.regra}</td>
                  <td>{e.acao}</td>
                  <td className="detalhe">{JSON.stringify(e.detalhe).slice(0, 90)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
