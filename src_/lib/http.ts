import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Envolve um handler async para que os erros cheguem ao middleware de erros do Express. */
export const wrap =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Um parâmetro de query só conta se for uma string (podia ser lista ou objecto). */
export const texto = (q: unknown): string | null => (typeof q === 'string' && q !== '' ? q : null);
