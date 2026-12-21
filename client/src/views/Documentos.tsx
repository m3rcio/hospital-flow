import { useState, type FormEvent } from 'react';
import type { Documento, Jsonify, TipoDocumento } from '../../../server/src/tipos';
import { api, mensagemDe, useFetch } from '../api';
import { dataHora, type Tom } from '../format';

type Doc = Jsonify<Documento>;

const LIMIAR = 0.85;

// [nome, rótulo, obrigatório]
type DefCampo = readonly [nome: string, rotulo: string, obrigatorio?: boolean];
const CAMPOS: Partial<Record<TipoDocumento, readonly DefCampo[]>> = {
  pedido_exame: [
    ['paciente', 'Paciente', true],
    ['dataNascimento', 'Data de nascimento (aaaa-mm-dd)'],
    ['processo', 'Processo'],
    ['exame', 'Exame', true],
    ['prioridade', 'Prioridade (normal ou urgente)'],
    ['data', 'Data (aaaa-mm-dd)'],
  ],
  factura: [
    ['paciente', 'Paciente', true],
    ['processo', 'Processo'],
    ['numero', 'Número da factura'],
    ['descricao', 'Descrição'],
    ['valor', 'Valor (Kz)', true],
    ['data', 'Data (aaaa-mm-dd)'],
  ],
};
const TIPO_DOC: Record<TipoDocumento, string> = { pedido_exame: 'Pedido de exame', factura: 'Factura', desconhecido: 'Documento não reconhecido' };

const hoje = new Date().toLocaleDateString('pt-PT');
const EXEMPLOS = [
  {
    nome: 'Pedido de exame legível',
    texto: `PEDIDO DE EXAME\nPaciente: Luzia Cassule\nData de nascimento: 04/09/1979\nProcesso nº: P-20318\nExames: Raio-X do tórax\nPrioridade: Urgente\nData: ${hoje}`,
  },
  {
    nome: 'Pedido com erro de leitura',
    texto: `PEDIDO DE EXAME\nPaciente: Domingos N3ala\nData de nascimento: 17/02/1966\nProcesso nº: P-20377\nExames: Glicemia em jejum\nPrioridade: Normal\nData: ${hoje}`,
  },
  {
    nome: 'Factura de valor alto',
    texto: `FACTURA Nº 2026/0999\nPaciente: Teresa Gomes\nProcesso nº: P-20411\nDescrição: Cirurgia ambulatória\nValor total: 1.480.000,00 Kz\nData de emissão: ${hoje}`,
  },
];

function Entrada({ aoEnviar }: { aoEnviar: () => Promise<void> }) {
  const [texto, setTexto] = useState('');
  const [ficheiro, setFicheiro] = useState<File | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState<{ tom: Tom; texto: string } | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setMsg(null);
    try {
      let d: Doc;
      if (ficheiro) {
        const fd = new FormData();
        fd.append('ficheiro', ficheiro);
        d = await api<Doc>('/api/documents', { metodo: 'POST', formData: fd });
      } else {
        d = await api<Doc>('/api/documents', { metodo: 'POST', corpo: { texto } });
      }
      setMsg(
        d.estado === 'validado'
          ? { tom: 'ok', texto: `Validado automaticamente. ${d.entidadeTipo === 'Invoice' ? 'Factura registada.' : 'Pedido registado e encaminhado à equipa.'}` }
          : { tom: 'wait', texto: 'Enviado para revisão. Confirme os campos na lista abaixo.' },
      );
      setTexto('');
      setFicheiro(null);
      await aoEnviar();
    } catch (err) {
      setMsg({ tom: 'late', texto: mensagemDe(err) });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <form onSubmit={enviar} className="form-doc">
      <label htmlFor="texto">Texto do documento (já lido do papel)</label>
      <textarea
        id="texto"
        rows={8}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        disabled={!!ficheiro}
        placeholder="Cole aqui o texto de um pedido de exame ou de uma factura."
      />
      <div className="acoes">
        <span className="meta">Exemplos:</span>
        {EXEMPLOS.map((x) => (
          <button key={x.nome} type="button" className="btn sec small" onClick={() => { setFicheiro(null); setTexto(x.texto); }}>
            {x.nome}
          </button>
        ))}
      </div>
      <div className="acoes">
        <label className="ficheiro">
          Ou envie um ficheiro (texto ou imagem)
          <input type="file" accept="text/*,image/*" onChange={(e) => setFicheiro(e.target.files?.[0] ?? null)} />
        </label>
      </div>
      <div className="acoes">
        <button type="submit" className="btn" disabled={ocupado || (!texto.trim() && !ficheiro)}>
          {ocupado ? 'A enviar…' : 'Enviar documento'}
        </button>
        {msg && <span className={`estado ${msg.tom}`} role="status">{msg.texto}</span>}
      </div>
    </form>
  );
}

function Revisao({ doc, aoMudar }: { doc: Doc; aoMudar: () => Promise<void> }) {
  const [tipo, setTipo] = useState<TipoDocumento>(doc.tipo);
  const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(doc.campos.map((c) => [c.nome, c.valor == null ? '' : String(c.valor)])));
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const lista = CAMPOS[tipo] ?? [];

  async function acao(rota: 'validar' | 'rejeitar', corpo?: unknown) {
    setOcupado(true);
    setErro(null);
    try {
      await api(`/api/documents/${doc.id}/${rota}`, { metodo: 'POST', corpo });
      await aoMudar();
    } catch (e) {
      setErro(mensagemDe(e));
      setOcupado(false);
    }
  }

  const dicas = (nome: string, obrigatorio?: boolean): { tom: Tom; texto: string } | null => {
    const c = doc.campos.find((x) => x.nome === nome);
    const v = valores[nome] ?? '';
    if (obrigatorio && !v.trim()) return { tom: 'late', texto: 'Em falta' };
    if (c && v === (c.valor == null ? '' : String(c.valor)) && c.confianca < LIMIAR && obrigatorio) return { tom: 'wait', texto: 'Leitura pouco fiável: confirme' };
    return null;
  };

  return (
    <li className="revisao">
      <div>
        <h3>{TIPO_DOC[doc.tipo]}</h3>
        <p className="meta">Recebido {dataHora(doc.createdAt)}</p>
        <pre className="original" aria-label="Texto original do documento">{doc.textoOriginal}</pre>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void acao('validar', { tipo, campos: valores });
        }}
      >
        {doc.tipo === 'desconhecido' && (
          <div className="campo">
            <label htmlFor={`tipo-${doc.id}`}>Tipo de documento</label>
            <select id={`tipo-${doc.id}`} value={tipo} onChange={(e) => setTipo(e.target.value as TipoDocumento)}>
              <option value="desconhecido">Escolher…</option>
              <option value="pedido_exame">Pedido de exame</option>
              <option value="factura">Factura</option>
            </select>
          </div>
        )}
        {lista.map(([nome, rotulo, obrig]) => {
          const dica = dicas(nome, obrig);
          const id = `${doc.id}-${nome}`;
          return (
            <div className="campo" key={nome}>
              <label htmlFor={id}>{rotulo}{obrig ? ' *' : ''}</label>
              <input
                id={id}
                value={valores[nome] ?? ''}
                aria-describedby={dica ? `${id}-d` : undefined}
                aria-invalid={dica?.tom === 'late' || undefined}
                className={dica ? dica.tom : ''}
                onChange={(e) => setValores({ ...valores, [nome]: e.target.value })}
              />
              {dica && <span id={`${id}-d`} className={`dica ${dica.tom}`}>{dica.texto}</span>}
            </div>
          );
        })}
        <div className="acoes">
          <button type="submit" className="btn" disabled={ocupado || !lista.length}>Validar documento</button>
          <button type="button" className="btn sec" disabled={ocupado} onClick={() => void acao('rejeitar')}>Rejeitar documento</button>
        </div>
        {erro && <p className="erro" role="alert">{erro}</p>}
      </form>
    </li>
  );
}

export default function Documentos() {
  const todos = useFetch<Doc[]>('/api/documents', { every: 20000 });

  const emRevisao = todos.dados?.filter((d) => d.estado === 'revisao') ?? [];
  const recentes = todos.dados?.filter((d) => d.estado !== 'revisao').slice(0, 15) ?? [];

  return (
    <>
      <h1>Documentos</h1>
      <p className="sub">Os campos são extraídos automaticamente. Só o que o sistema lê com pouca confiança passa por uma pessoa.</p>

      <section className="bloco" aria-labelledby="h-nova">
        <h2 id="h-nova">Enviar um documento</h2>
        <Entrada aoEnviar={todos.recarregar} />
      </section>

      <section className="bloco" aria-labelledby="h-rev">
        <h2 id="h-rev">À espera de revisão ({emRevisao.length})</h2>
        {todos.erro && <p className="erro" role="alert">{todos.erro}</p>}
        {!todos.dados ? (
          <p className="carregar">A carregar…</p>
        ) : emRevisao.length ? (
          <ul className="lista-limpa">
            {emRevisao.map((d) => (
              <Revisao key={d.id} doc={d} aoMudar={todos.recarregar} />
            ))}
          </ul>
        ) : (
          <p className="vazio">Nenhum documento à espera. Envie um dos exemplos com erro de leitura para ver a revisão.</p>
        )}
      </section>

      <section className="bloco" aria-labelledby="h-rec">
        <h2 id="h-rec">Processados recentemente</h2>
        <div className="rolar">
          <table className="tabela">
            <thead>
              <tr><th>Tipo</th><th>Resultado</th><th>Recebido</th></tr>
            </thead>
            <tbody>
              {recentes.map((d) => (
                <tr key={d.id}>
                  <td>{TIPO_DOC[d.tipo]}</td>
                  <td>
                    {d.estado === 'rejeitado' ? (
                      <span className="tag late">Rejeitado</span>
                    ) : d.validacao === 'manual' ? (
                      <span className="tag wait">Validado após revisão</span>
                    ) : (
                      <span className="tag ok">Validado automaticamente</span>
                    )}
                  </td>
                  <td>{dataHora(d.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
