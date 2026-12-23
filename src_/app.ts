import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Ctx } from './db/index.js';
import { estadoHttp, mensagemPublica } from './lib/erros.js';
import { apiRouter } from './routes/api.js';
import { fhirRouter } from './routes/fhir.js';

export function criarApp(ctx: Ctx): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ type: ['application/json', 'application/fhir+json'], limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api', apiRouter(ctx));
  app.use('/fhir', fhirRouter(ctx));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = estadoHttp(err);
    if (status === 500) console.error(err);
    res.status(status).json({ erro: mensagemPublica(err, status) });
  });
  return app;
}
