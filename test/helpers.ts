import type { Server } from 'node:http';
import { criarApp } from '../src/app.js';
import { criarDb, migrar, type Ctx } from '../src/db/index.js';

export const TEST_URL = process.env.TEST_DATABASE_URL || 'postgres://hf:hf@127.0.0.1:5432/hospital_flow_test';

export interface Resposta {
  status: number;
  // O corpo depende da rota; os testes afirmam sobre os campos que lhes interessam.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

export interface Ambiente {
  ctx: Ctx;
  http(metodo: string, caminho: string, corpo?: unknown, headers?: Record<string, string>): Promise<Resposta>;
  fechar(): Promise<void>;
}

const semLigacao = (e: unknown): boolean => {
  const codigos = ['ECONNREFUSED', 'ENOTFOUND', '28P01', '3D000'];
  const erro = e as { code?: string; errors?: { code?: string }[] };
  return codigos.includes(erro.code ?? '') || !!erro.errors?.some((x) => x.code === 'ECONNREFUSED');
};

/** Liga à base de testes, recria o esquema e sobe a API numa porta livre. null se não houver PostgreSQL. */
export async function iniciar(): Promise<Ambiente | null> {
  const nomeBd = new URL(TEST_URL).pathname.slice(1);
  if (!nomeBd.endsWith('_test')) throw new Error(`Recuso apagar "${nomeBd}": a base de testes tem de acabar em _test.`);

  const ctx = criarDb(TEST_URL);
  try {
    await ctx.db.run('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } catch (e) {
    await ctx.close().catch(() => {});
    if (semLigacao(e)) return null;
    throw e;
  }
  await migrar(ctx.db);

  const server = await new Promise<Server>((resolve) => {
    const s = criarApp(ctx).listen(0, '127.0.0.1', () => resolve(s));
  });
  const endereco = server.address();
  if (endereco === null || typeof endereco === 'string') throw new Error('Servidor sem porta.');
  const base = `http://127.0.0.1:${endereco.port}`;

  async function http(metodo: string, caminho: string, corpo?: unknown, headers: Record<string, string> = {}): Promise<Resposta> {
    const r = await fetch(base + caminho, {
      method: metodo,
      headers: { ...(corpo ? { 'content-type': 'application/json' } : {}), ...headers },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const texto = await r.text();
    let body: unknown = null;
    try {
      body = texto ? JSON.parse(texto) : null;
    } catch {
      body = texto;
    }
    return { status: r.status, body, headers: r.headers };
  }

  return {
    ctx,
    http,
    async fechar() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.close();
    },
  };
}
