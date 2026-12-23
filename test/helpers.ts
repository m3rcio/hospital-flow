import type { Server } from 'node:http';
import { criarApp } from '../src/app.js';
import { criarDb, migrar, type Ctx } from '../src/db/index.js';

