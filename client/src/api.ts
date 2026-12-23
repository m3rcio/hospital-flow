import { useCallback, useEffect, useRef, useState } from 'react';

interface Opcoes {
  metodo?: 'GET' | 'POST';
  corpo?: unknown;
  formData?: FormData;
  headers?: Record<string, string>;
}

/** Corpo de erro da API (`erro`) ou de um OperationOutcome FHIR (`issue`). */
interface CorpoErro {
  erro?: string;
  issue?: { diagnostics?: string }[];
}

export const mensagemDe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** O tipo T é uma promessa sobre o que o servidor devolve; os tipos vêm de server/src/tipos.ts. */
export async function api<T = unknown>(caminho: string, { metodo = 'GET', corpo, formData, headers }: Opcoes = {}): Promise<T> {
  const r = await fetch(caminho, {
    method: metodo,
    headers: { ...(corpo ? { 'content-type': 'application/json' } : {}), ...headers },
    body: formData ?? (corpo ? JSON.stringify(corpo) : undefined),
  });
  const texto = await r.text();
  let dados: unknown = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = null;
  }
  if (!r.ok) {
    const e = (dados ?? {}) as CorpoErro;
    throw new Error(e.erro || e.issue?.[0]?.diagnostics || `Pedido falhou (${r.status}).`);
  }
  return dados as T;
}

export interface Carregamento<T> {
  dados: T | null;
  erro: string | null; 
  recarregar: () => Promise<void>;
}

/** Carrega um recurso e permite recarregar; opcionalmente actualiza de x em x ms. Caminho null = não carregar. */
export function useFetch<T>(caminho: string | null, { every }: { every?: number } = {}): Carregamento<T> {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const vivo = useRef(true);

  const carregar = useCallback(async () => {
    if (!caminho) {
      setDados(null);
      setErro(null);
      return;
    }
    try {
      const d = await api<T>(caminho);
      if (vivo.current) {
        setDados(d);
        setErro(null);
      }
    } catch (e) {
      if (vivo.current) setErro(mensagemDe(e));
    }
  }, [caminho]);

  useEffect(() => {
    vivo.current = true;
    void carregar();
    const id = every ? setInterval(() => void carregar(), every) : null;
    return () => {
      vivo.current = false;
      if (id) clearInterval(id);
    };
  }, [carregar, every]);

  return { dados, erro, recarregar: carregar };
}
