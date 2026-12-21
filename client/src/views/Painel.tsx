import type { ReactNode } from 'react';
import type { AntesDepois as ItemAD, Documento, Jsonify, Metricas, Tarefa } from '../../../server/src/tipos';
import { useFetch } from '../api';
import { duracao, equipa, minutos, percent, plural } from '../format';
import type { PropsVista } from './tipos';

const TIPO_DOC: Record<Documento['tipo'], string> = { pedido_exame: 'Pedido de exame', factura: 'Factura', desconhecido: 'Documento não reconhecido' };

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="par">
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function AntesDepois({ itens }: { itens: ItemAD[] }) {
  return (
    <ul className="lista-limpa antes-depois">
      {itens.map((i) => {
        const max = Math.max(i.antes, i.depois ?? 0) || 1;
        const largura = (v: number): string => `${Math.max((v / max) * 100, v > 0 ? 1.5 : 0.6)}%`;
        return (
          <li key={i.id}>
            <h3>{i.nome}</h3>
            <div className="linha-barra">
              <span className="rotulo-barra">Antes</span>
              <div className="trilho">
                <div className="barra antes" style={{ width: largura(i.antes) }} />
              </div>
              <span className="valor-barra">{minutos(i.antes)}</span>
            </div>
            <div className="linha-barra">
              <span className="rotulo-barra">Depois</span>
              <div className="trilho">
                <div className="barra depois" style={{ width: largura(i.depois ?? 0) }} />
              </div>
              <span className="valor-barra">{minutos(i.depois)}</span>
            </div>
            <p className="nota">{i.nota}</p>
          </li>
        );
      })}
    </ul>
  );
}

function CargaPorEquipa({ equipas }: { equipas: Jsonify<Metricas>['tarefas']['porEquipa'] }) {
  const max = Math.max(...equipas.map((e) => e.abertas), 1);
  return (
    <ul className="lista-limpa">
      {equipas.map((e) => (
        <li key={e.equipa} className="linha-barra carga">
          <span className="rotulo-barra larga">{equipa(e.equipa)}</span>
          <div className="trilho" role="img" aria-label={`${e.abertas} abertas, ${e.atrasadas} em atraso`}>
            <div className="barra neutra" style={{ width: `${(e.abertas / max) * 100}%` }}>
              <div className="barra atraso" style={{ width: e.abertas ? `${(e.atrasadas / e.abertas) * 100}%` : 0 }} />
            </div>
          </div>
          <span className="valor-barra larga">
            {e.abertas} {e.abertas === 1 ? 'aberta' : 'abertas'}
            {e.atrasadas ? `, ${e.atrasadas} em atraso` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Painel({ ir }: PropsVista) {
  const m = useFetch<Jsonify<Metricas>>('/api/metrics', { every: 30000 });
  const abertas = useFetch<Jsonify<Tarefa>[]>('/api/tasks?estado=aberta', { every: 30000 });
  const revisao = useFetch<Jsonify<Documento>[]>('/api/documents?estado=revisao', { every: 30000 });

  const erro = m.erro || abertas.erro || revisao.erro;
  if (erro) return <p className="erro" role="alert">Não foi possível carregar o painel: {erro}</p>;
  if (!m.dados || !abertas.dados || !revisao.dados) return <p className="carregar">A carregar…</p>;

  const agora = Date.now();
  const atrasadas = abertas.dados
    .filter((t): t is typeof t & { prazo: string } => t.prazo !== null && new Date(t.prazo).getTime() < agora)
    .sort((a, b) => new Date(a.prazo).getTime() - new Date(b.prazo).getTime());
  const x = m.dados;

  const partes = [];
  if (atrasadas.length) partes.push(plural(atrasadas.length, 'tarefa em atraso', 'tarefas em atraso'));
  if (revisao.dados.length) partes.push(plural(revisao.dados.length, 'documento à espera de revisão', 'documentos à espera de revisão'));
  const titulo = partes.length ? `${partes.join(' e ')}.` : 'Tudo em dia.';

  return (
    <>
      <h1>{titulo}</h1>
      <p className="sub">
        {plural(abertas.dados.length, 'tarefa aberta', 'tarefas abertas')} no total, em {x.tarefas.porEquipa.length} equipas.
      </p>

      <section className="bloco" aria-labelledby="h-atencao">
        <h2 id="h-atencao">Precisa de atenção</h2>
        {!atrasadas.length && !revisao.dados.length ? (
          <p className="vazio">Nada em atraso e nenhum documento à espera de revisão.</p>
        ) : (
          <ul className="lista-limpa linhas">
            {atrasadas.map((t) => (
              <li key={t.id} className="item-acao">
                <div>
                  <strong>{t.titulo}</strong>
                  <span className="meta">
                    {equipa(t.equipa)}, em atraso há {duracao(new Date(t.prazo).getTime() - agora)}
                    {t.escalada && <span className="tag late">Escalada</span>}
                  </span>
                </div>
                <button type="button" className="btn sec small" onClick={() => ir('tarefas')}>Abrir tarefas</button>
              </li>
            ))}
            {revisao.dados.map((d) => (
              <li key={d.id} className="item-acao">
                <div>
                  <strong>{TIPO_DOC[d.tipo]}</strong>
                  <span className="meta">Recebido há {duracao(new Date(d.createdAt).getTime() - agora)}, aguarda confirmação dos campos</span>
                </div>
                <button type="button" className="btn sec small" onClick={() => ir('documentos')}>Rever</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="duas">
        <section className="bloco" aria-labelledby="h-corre">
          <h2 id="h-corre">Como está a correr</h2>
          <dl className="pares">
            <Linha rotulo="Documentos">
              {percent(x.documentos.autoPct)} entraram sem revisão humana ({x.documentos.validadosAuto} de {x.documentos.total}).
              {' '}{x.documentos.validadosManual} foram corrigidos por uma pessoa e {x.documentos.rejeitados} rejeitados.
            </Linha>
            <Linha rotulo="Facturas">
              {percent(x.facturas.autoPct)} aprovadas automaticamente. {x.facturas.pendentes} à espera de decisão, {x.facturas.rejeitadas} rejeitadas.
            </Linha>
            <Linha rotulo="Exames">
              {x.exames.concluidos} de {x.exames.total} concluídos. Urgentes em {minutos(x.exames.porPrioridade[0].tempoMedioMin)} e normais em{' '}
              {minutos(x.exames.porPrioridade[1].tempoMedioMin)}, em média.
            </Linha>
            <Linha rotulo="Prazos">{percent(x.tarefas.slaExamesPct)} dos exames concluídos dentro do prazo definido para a prioridade.</Linha>
            <Linha rotulo="Consultas">
              Espera média de {minutos(x.espera.tempoMedioMin)} entre a chegada e o atendimento ({x.espera.atendidas} consultas).
            </Linha>
          </dl>
        </section>

        <section className="bloco" aria-labelledby="h-carga">
          <h2 id="h-carga">Tarefas abertas por equipa</h2>
          <CargaPorEquipa equipas={x.tarefas.porEquipa} />
          <p className="nota">A parte a vermelho é a que já passou do prazo.</p>
        </section>
      </div>

      <section className="bloco" aria-labelledby="h-ad">
        <h2 id="h-ad">Antes e depois da automação</h2>
        <AntesDepois itens={x.antesDepois} />
        <p className="legenda-ad">
          <span className="amostra antes" /> Antes: pressuposto sobre o processo manual, a calibrar com medições do hospital.
          <span className="amostra depois" /> Depois: medido neste sistema, com dados sintéticos.
        </p>
      </section>
    </>
  );
}
