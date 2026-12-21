import { readFileSync } from 'node:fs';
import pg from 'pg';

// DATE e NUMERIC chegam como string por omissão; queremos string ISO e number.
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1700, (v: string) => parseFloat(v));
pg.types.setTypeParser(20, (v: string) => parseInt(v, 10));

type Linha = Record<string, unknown>;

/** Acesso à base de dados. Os resultados vêm com chaves em camelCase. */
export interface Db {
  many<T = Linha>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Primeira linha, ou null se não houver. */
  one<T = Linha>(sql: string, params?: unknown[]): Promise<T | null>;
  /** Primeira linha; lança erro se não houver (para INSERT ... RETURNING). */
  oneOrThrow<T = Linha>(sql: string, params?: unknown[]): Promise<T>;
  /** Executa e devolve o número de linhas afectadas. */
  run(sql: string, params?: unknown[]): Promise<number>;
}

export interface Ctx {
  db: Db;
  /** Executa fn numa transacção; faz ROLLBACK se lançar. Não se aninha. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const camelChave = (k: string): string => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
// Só converte as chaves do nível de topo: o conteúdo de colunas JSON fica como está.
const camel = (row: Linha): Linha => Object.fromEntries(Object.entries(row).map(([k, v]) => [camelChave(k), v]));

interface Executor {
  query(sql: string, params?: unknown[]): Promise<pg.QueryResult>;
}

function executor(exec: Executor): Db {
  const many = async <T>(sql: string, params?: unknown[]): Promise<T[]> =>
    (await exec.query(sql, params)).rows.map(camel) as T[];
  const one = async <T>(sql: string, params?: unknown[]): Promise<T | null> => (await many<T>(sql, params))[0] ?? null;
  const oneOrThrow = async <T>(sql: string, params?: unknown[]): Promise<T> => {
    const linha = await one<T>(sql, params);
    if (linha === null) throw new Error('A consulta devia ter devolvido uma linha.');
    return linha;
  };
  const run = async (sql: string, params?: unknown[]): Promise<number> => (await exec.query(sql, params)).rowCount ?? 0;
  return { many, one, oneOrThrow, run };
}

export function criarDb(url: string): Ctx {
  const pool = new pg.Pool({ connectionString: url, max: 10 });

  async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const resultado = await fn(executor(client));
      await client.query('COMMIT');
      return resultado;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  return { db: executor(pool), tx, close: () => pool.end() };
}

export async function migrar(db: Db): Promise<void> {
  await db.run(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
}
