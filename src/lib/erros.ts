export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function lerPropriedade<T>(e: unknown, chave: string, tipo: 'string' | 'number'): T | null {
  if (typeof e !== 'object' || e === null || !(chave in e)) return null;
  const v = (e as Record<string, unknown>)[chave];
  return typeof v === tipo ? (v as T) : null;
}

const codigo = (e: unknown): string => lerPropriedade<string>(e, 'code', 'string') ?? '';

/** Código HTTP para um erro. Códigos do PostgreSQL: classe 22 = dados inválidos, 23 = integridade. */
export function estadoHttp(err: unknown): number {
  const status = lerPropriedade<number>(err, 'status', 'number');
  if (status !== null) return status;
  if (codigo(err) === 'LIMIT_FILE_SIZE') return 413;
  if (codigo(err).startsWith('22')) return 400;
  if (codigo(err).startsWith('23')) return 409;
  return 500;
}

/** Mensagem segura para mostrar a quem chama: nunca expõe erros internos da base de dados. */
export function mensagemPublica(err: unknown, status: number): string {
  if (codigo(err) === 'LIMIT_FILE_SIZE') return 'Ficheiro demasiado grande (máximo 5 MB).';
  if (lerPropriedade<number>(err, 'status', 'number') !== null && err instanceof Error) return err.message;
  return ({ 400: 'Dados inválidos.', 409: 'Conflito com dados existentes.' } as Record<number, string>)[status] ?? 'Erro interno.';
}
