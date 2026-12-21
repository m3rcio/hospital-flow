import { useEffect, useState } from 'react';
import Documentos from './views/Documentos';
import Integracao from './views/Integracao';
import Painel from './views/Painel';
import Tarefas from './views/Tarefas';
import type { Vista } from './views/tipos';

const VISTAS: { id: string; nome: string; Comp: Vista }[] = [
  { id: 'painel', nome: 'Painel', Comp: Painel },
  { id: 'documentos', nome: 'Documentos', Comp: Documentos },
  { id: 'tarefas', nome: 'Tarefas', Comp: Tarefas },
  { id: 'integracao', nome: 'Integração', Comp: Integracao },
];

const lerHash = (): string => {
  const id = window.location.hash.replace('#/', '');
  return VISTAS.some((v) => v.id === id) ? id : 'painel';
};

export default function App() {
  const [vista, setVista] = useState(lerHash);

  useEffect(() => {
    const aoMudar = () => setVista(lerHash());
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
  }, []);

  const ir = (id: string): void => {
    window.location.hash = `#/${id}`;
  };
  const { Comp } = VISTAS.find((v) => v.id === vista) ?? VISTAS[0];

  return (
    <>
      <header className="topo">
        <div className="topo-in">
          <a className="marca" href="#/painel" aria-label="Fluxo Hospitalar, ir para o painel">
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
              <rect width="26" height="26" rx="7" fill="var(--accent)" />
              <path d="M5 13h4l2.5-5 3 10 2.5-5H21" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Fluxo Hospitalar</span>
          </a>
          <nav aria-label="Secções">
            {VISTAS.map((v) => (
              <a key={v.id} href={`#/${v.id}`} aria-current={v.id === vista ? 'page' : undefined}>
                {v.nome}
              </a>
            ))}
          </nav>
          <p className="aviso-sintetico">Dados sintéticos de demonstração</p>
        </div>
      </header>
      <main>
        <Comp ir={ir} />
      </main>
    </>
  );
}
