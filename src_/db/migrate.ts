import { config } from '../config.js';
import { criarDb, migrar } from './index.js';

const { db, close } = criarDb(config.databaseUrl);
try {
  await migrar(db);
  console.log('Esquema aplicado.');
} finally {
  await close();
}
