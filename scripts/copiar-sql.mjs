// O tsc não copia ficheiros .sql: o esquema precisa de ir para dist/ ao lado do código compilado.
import { cpSync } from 'node:fs';

cpSync(new URL('../src/db/schema.sql', import.meta.url), new URL('../dist/db/schema.sql', import.meta.url));
console.log('schema.sql copiado para dist/db/');
