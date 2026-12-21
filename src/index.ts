import { criarApp } from './app.js';
import { config } from './config.js';
import { criarDb, migrar } from './db/index.js';
import { verificarAtrasos } from './services/workflow.js';

const ctx = criarDb(config.databaseUrl);
await migrar(ctx.db);
criarApp(ctx).listen(config.port, () => console.log(`API em http://localhost:${config.port}`));

setInterval(
  () => ctx.tx((d) => verificarAtrasos(d)).catch((e: unknown) => console.error('Falha na verificação de atrasos:', e)),
  config.verificacaoAtrasosMs,
);
