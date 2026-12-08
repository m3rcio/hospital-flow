import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import type { Ctx } from '../db/index.js';
import { ocrImagem } from '../extraction/ocr.js';
import { HttpError } from '../lib/erros.js';
import { texto, wrap } from '../lib/http.js';
import { calcularMetricas } from '../metrics/metricas.js';
import { ingerir, rejeitar, validar } from '../services/ingestao.js';
import { concluirTarefa, verificarAtrasos } from '../services/workflow.js';
import type { Consulta, Documento, EventoAuditoria, Factura, Paciente, PedidoExame, Tarefa } from '../tipos.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const ESTADOS_DOCUMENTO = ['revisao', 'validado', 'rejeitado'];
const ESTADOS_TAREFA = ['aberta', 'concluida'];
const permitido = (valor: string | null, validos: string[]): string | null => (valor && validos.includes(valor) ? valor : null);

export function apiRouter({ db, tx }: Ctx): Router {
  const api = Router();

  api.get(
    '/patients',
    wrap(async (_req, res) => {
      res.json(await db.many<Paciente>('SELECT * FROM patients ORDER BY nome LIMIT 200'));
    }),
  );

  // Entrada: texto colado (já extraído) ou ficheiro (.txt / imagem com OCR)
  api.post(
    '/documents',
    upload.single('ficheiro'),
    wrap(async (req, res) => {
      let conteudo: unknown = req.body?.texto;
      let fonte: 'texto' | 'ficheiro' = 'texto';
      let nomeFicheiro: string | undefined;
      if (req.file) {
        fonte = 'ficheiro';
        nomeFicheiro = req.file.originalname;
        if (req.file.mimetype.startsWith('text/')) conteudo = req.file.buffer.toString('utf8');
        else if (req.file.mimetype.startsWith('image/')) conteudo = await ocrImagem(req.file.buffer); // fora da transacção: é lento
        else throw new HttpError(415, 'Formato não suportado. Envie texto ou imagem.');
      }
      res.status(201).json(await tx((d) => ingerir(d, { texto: conteudo, fonte, nomeFicheiro })));
    }),
  );

  api.get(
    '/documents',
    wrap(async (req, res) => {
      const estado = permitido(texto(req.query.estado), ESTADOS_DOCUMENTO);
      res.json(
        await db.many<Documento>('SELECT * FROM documents WHERE ($1::text IS NULL OR estado = $1) ORDER BY created_at DESC LIMIT 100', [estado]),
      );
    }),
  );
  api.post(
    '/documents/:id/validar',
    wrap(async (req, res) => {
      res.json(await tx((d) => validar(d, req.params.id, req.body)));
    }),
  );
  api.post(
    '/documents/:id/rejeitar',
    wrap(async (req, res) => {
      res.json(await tx((d) => rejeitar(d, req.params.id)));
    }),
  );

  api.get(
    '/tasks',
    wrap(async (req, res) => {
      const estado = permitido(texto(req.query.estado), ESTADOS_TAREFA);
      const equipa = texto(req.query.equipa);
      res.json(
        await db.many<Tarefa>(
          `SELECT * FROM tasks WHERE ($1::text IS NULL OR estado = $1) AND ($2::text IS NULL OR equipa = $2)
           ORDER BY estado, prazo LIMIT 300`,
          [estado, equipa],
        ),
      );
    }),
  );
  api.post(
    '/tasks/:id/concluir',
    wrap(async (req, res) => {
      res.json(await tx((d) => concluirTarefa(d, req.params.id, { decisao: req.body?.decisao })));
    }),
  );

  api.post(
    '/workflow/verificar-atrasos',
    wrap(async (_req, res) => {
      res.json(await tx((d) => verificarAtrasos(d)));
    }),
  );
  api.get(
    '/events',
    wrap(async (_req, res) => {
      res.json(await db.many<EventoAuditoria>('SELECT * FROM workflow_events ORDER BY em DESC, id DESC LIMIT 100'));
    }),
  );

  api.get(
    '/metrics',
    wrap(async (_req, res) => {
      const [pedidos, facturas, tarefas, documentos, consultas] = await Promise.all([
        db.many<PedidoExame>('SELECT * FROM service_requests'),
        db.many<Factura>('SELECT * FROM invoices'),
        db.many<Tarefa>('SELECT * FROM tasks'),
        db.many<Pick<Documento, 'id' | 'estado' | 'validacao'>>('SELECT id, estado, validacao FROM documents'),
        db.many<Consulta>('SELECT * FROM appointments'),
      ]);
      res.json(calcularMetricas({ pedidos, facturas, tarefas, documentos, consultas, baseline: config.baseline }));
    }),
  );

  return api;
}
