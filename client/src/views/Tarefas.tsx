import { useState } from 'react';
import type { Decisao, Jsonify, Tarefa } from '../../../server/src/tipos';
import { api, mensagemDe, useFetch } from '../api';
import { equipa, plural, prazo, type Tom } from '../format';

export default function Tarefas() {
  const [estado, setEstado] = useState('aberta');
  const [eq, setEq] = useState('');
  const [msg, setMsg] = useState<{ tom: Tom; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const params = new URLSearchParams({ ...(estado && { estado }), ...(eq && { equipa: eq }) });
  const { dados, erro, recarregar } = useFetch<Jsonify<Tarefa>[]>(`/api/tasks?${params}`, { every: 30000 });

  async function concluir(t: Jsonify<Tarefa>, decisao?: Decisao) {
    setOcupado(t.id);
    try {
      await api(`/api/tasks/${t.id}/concluir`, { metodo: 'POST', corpo: { decisao } });
      setMsg({ tom: 'ok', texto: decisao === 'aprovada' ? 'Factura aprovada.' : decisao === 'rejeitada' ? 'Factura rejeitada.' : 'Tarefa concluída.' });
      await recarregar();
    } catch (e) {
      setMsg({ tom: 'late', texto: mensagemDe(e) });
    } finally {
      setOcupado(null);
    }
  }

  async function verificar() {
    try {
      const r = await api<{ escaladas: number; verificadas: number }>('/api/workflow/verificar-atrasos', { metodo: 'POST' });
      setMsg({ tom: 'ok', texto: `${plural(r.escaladas, 'tarefa escalada', 'tarefas escaladas')} (${r.verificadas} verificadas).` });
      await recarregar();
    } catch (e) {
      setMsg({ tom: 'late', texto: mensagemDe(e) });
    }
  }

  return (
    <>
      <h1>Tarefas</h1>
      <p className="sub">Cada pedido de exame e cada factura grande gera uma tarefa com prazo e equipa. O que passa do prazo é escalado.</p>

      <div className="filtros">
        <div className="campo">
          <label htmlFor="f-estado">Estado</label>
          <select id="f-estado" value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="aberta">Abertas</option>
            <option value="concluida">Concluídas</option>
            <option value="">Todas</option>
          </select>
        </div>
        <div className="campo">
          <label htmlFor="f-equipa">Equipa</label>
          <select id="f-equipa" value={eq} onChange={(e) => setEq(e.target.value)}>
            <option value="">Todas</option>
            <option value="laboratorio">Laboratório</option>
            <option value="imagiologia">Imagiologia</option>
            <option value="financeiro">Financeiro</option>
          </select>
        </div>
        <button type="button" className="btn sec" onClick={verificar}>Verificar atrasos agora</button>
        {msg && <span className={`estado ${msg.tom}`} role="status">{msg.texto}</span>}
      </div>

      {erro && <p className="erro" role="alert">{erro}</p>}
      {!dados ? (
        <p className="carregar">A carregar…</p>
      ) : !dados.length ? (
        <p className="vazio">Nenhuma tarefa com estes filtros.</p>
      ) : (
        <div className="rolar">
          <table className="tabela">
            <thead>
              <tr><th>Tarefa</th><th>Equipa</th><th>Prazo</th><th><span className="so-leitor">Acções</span></th></tr>
            </thead>
            <tbody>
              {dados.map((t) => {
                const p = prazo(t);
                return (
                  <tr key={t.id}>
                    <td>
                      {t.titulo}
                      {t.escalada && t.estado === 'aberta' && <span className="tag late">Escalada</span>}
                    </td>
                    <td>{equipa(t.equipa)}</td>
                    <td><span className={`texto-${p.tom}`}>{p.texto}</span></td>
                    <td className="col-acao">
                      {t.estado === 'aberta' &&
                        (t.tipo === 'aprovacao_factura' ? (
                          <>
                            <button type="button" className="btn small" disabled={ocupado === t.id} onClick={() => concluir(t, 'aprovada')}>Aprovar</button>
                            <button type="button" className="btn sec small" disabled={ocupado === t.id} onClick={() => concluir(t, 'rejeitada')}>Rejeitar</button>
                          </>
                        ) : (
                          <button type="button" className="btn small" disabled={ocupado === t.id} onClick={() => concluir(t)}>Concluir</button>
                        ))}
                      {t.estado === 'concluida' && t.decisao && <span className="meta">{t.decisao === 'aprovada' ? 'Aprovada' : 'Rejeitada'}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
