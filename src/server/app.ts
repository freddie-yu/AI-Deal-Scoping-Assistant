import { ExportCommands } from '../application/export.js';
import { DeliverableCommands } from '../application/deliverables.js';
import { EstimationCommands } from '../application/estimation.js';
import { ImpactCommands } from '../application/impact.js';
import { QualityCommands } from '../application/quality.js';
import express, { type ErrorRequestHandler } from 'express';
import { resolve } from 'node:path';
import type { SessionRepository } from '../persistence/repository.js';
import { SessionCommands } from '../application/sessions.js';
import { ApplicationError, ValidationError } from '../application/errors.js';
import { ScopeCommands } from '../application/scope.js';
import { enterpriseRoutes } from './enterprise.js';
import { accessBoundary, type AccessPolicy } from './deployment.js';
export function createApp(repository: SessionRepository, policy: AccessPolicy = { kind: 'local' }) {
  const app = express(); const commands = new SessionCommands(repository); const scope = new ScopeCommands(repository); const deliverables = new DeliverableCommands(repository);
  const estimation = new EstimationCommands(repository);
  const impact = new ImpactCommands(repository);
  const quality = new QualityCommands(repository); const exports = new ExportCommands(repository);
  app.disable('x-powered-by');
  app.use(accessBoundary(policy));
  let analysisRunning = false;
  app.use(express.json({ limit: '128kb', inflate: false }));
  if(policy.kind==='enterprise') enterpriseRoutes(app,policy.repository);
  app.get('/api/sessions/:id/package', async (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(await exports.preview(req.params.id)); });
  app.post('/api/sessions/:id/package/acknowledge', async (req, res) => { res.json(await exports.acknowledge(req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/package/export', async (req, res) => {
    const result = await exports.download(req.params.id, req.body as unknown);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'attachment; filename="' + result.filename + '"');
    res.setHeader('X-Export-Receipt-Id', result.receipt.id);
    res.setHeader('X-Content-SHA256', result.receipt.fileHash);
    res.type('text/markdown; charset=utf-8').send(Buffer.from(result.markdown, 'utf8'));
  });
  app.get('/api/health', (_req, res) => { res.json({ status: 'ok', deployment: policy.kind, intake: process.env.PILOT_LOCAL_MODEL?.trim() ? 'ollama' : 'structured' }); });
  app.get('/api/ready', async (_req, res) => {
    if (policy.kind !== 'local') {
      try { await policy.ready(); } catch { res.status(503).json({ status: 'unavailable', storage: 'unwritable' }); return; }
    }
    res.json({ status: 'ready', storage: policy.kind === 'enterprise'?'postgres-connected':policy.kind === 'private' ? 'writable' : 'not-probed' });
  });
  app.get('/api/seeds', async (_req, res) => { res.json(policy.kind !== 'local' ? [] : await commands.seeds()); });
  app.post('/api/sessions/seed', async (req, res) => { if (policy.kind !== 'local') throw new ValidationError('Demo sessions are disabled in private deployment.'); res.status(201).json(await commands.createSeed(req.body as unknown)); });
  app.post('/api/sessions', async (req, res) => {
    if (policy.kind !== 'local' && req.body?.providerMode !== 'PILOT') throw new ValidationError('HTTPS deployment requires a sanitized PILOT session.', ['providerMode']);
    res.status(201).json(await commands.create(req.body as unknown));
  });
  app.get('/api/sessions/:id', async (req, res) => { res.json(await commands.load(req.params.id)); });
  app.post('/api/sessions/:id/input', async (req, res) => { res.json(await scope.saveInput(req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/analyze', async (req, res) => {
    if(policy.kind==='enterprise') {
      try{res.json(await policy.repository.exclusiveAnalysis(req.params.id,()=>scope.analyze(req.params.id,req.body as unknown)));}
      catch(e){if(e instanceof ApplicationError&&e.status===429)res.setHeader('Retry-After','10');throw e;}
      return;
    }
    if (policy.kind === 'private' && analysisRunning) {
      res.setHeader('Retry-After', '10'); res.status(429).json({ error: { code: 'BUSY', message: 'An analysis is already running. Wait for it to finish, then retry.' } }); return;
    }
    if (policy.kind === 'private') analysisRunning = true;
    try { res.json(await scope.analyze(req.params.id, req.body as unknown)); }
    finally { if (policy.kind === 'private') analysisRunning = false; }
  });
  app.post('/api/sessions/:id/conflicts',async(req,res)=>{res.json(await scope.reportConflict(req.params.id,req.body as unknown));});
  app.post('/api/sessions/:id/conflicts/:conflictId/resolve',async(req,res)=>{res.json(await scope.resolveConflict(req.params.id,req.params.conflictId,req.body as unknown));});
  app.post('/api/sessions/:id/conflicts/:conflictId/dismiss',async(req,res)=>{res.json(await scope.dismissConflict(req.params.id,req.params.conflictId,req.body as unknown));});
  app.post('/api/sessions/:id/sources/review',async(req,res)=>{res.json(await scope.reviewSources(req.params.id,req.body as unknown));});
  app.get('/api/sessions/:id/scope', async (req, res) => { res.json(await scope.readScope(req.params.id)); });
  app.patch('/api/sessions/:id/requirements/:itemId', async (req, res) => { res.json(await scope.editRequirement(req.params.id, req.params.itemId, req.body as unknown)); });
  app.post('/api/sessions/:id/requirements/:itemId/expected-users', async (req, res) => { res.json(await scope.changeExpectedUsers(req.params.id, req.params.itemId, req.body as unknown)); });
  app.patch('/api/sessions/:id/assumptions/:itemId', async (req, res) => { res.json(await scope.editAssumption(req.params.id, req.params.itemId, req.body as unknown)); });
  app.post('/api/sessions/:id/questions/:itemId/answer', async (req, res) => { res.json(await scope.answerQuestion(req.params.id, req.params.itemId, req.body as unknown)); });
  for (const collection of ['requirements', 'assumptions', 'questions'] as const) app.post(`/api/sessions/:id/${collection}/:itemId/review`, async (req, res) => { res.json(await scope.review(req.params.id, collection, req.params.itemId, req.body as unknown)); });
  app.post('/api/sessions/:id/approve', async (req, res) => { res.json(await scope.approve(req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/generate', async (req, res) => { res.json(await deliverables.generate(req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/runs/:runId/sections/:sectionId/review', async (req, res) => { res.json(await deliverables.review(req.params.id, req.params.runId, req.params.sectionId, req.body as unknown)); });
  app.get('/api/sessions/:id/artifacts', async (req, res) => { res.json(await deliverables.read(req.params.id)); });
  app.get('/api/sessions/:id/coverage', async (req, res) => { res.json((await deliverables.read(req.params.id)).coverage); });
  app.get('/api/sessions/:id/diagram', async (req, res) => { res.json((await deliverables.read(req.params.id)).diagram); });
  app.get('/api/sessions/:id/estimate', async (req, res) => { res.json(await estimation.read(req.params.id)); });
  app.get('/api/sessions/:id/impact', async (req, res) => { res.json(await impact.read(req.params.id)); });
  app.post('/api/sessions/:id/impact/recalculate', async (req, res) => { res.json(await impact.recalculate(req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/impact/regenerate', async (req, res) => { res.json(await deliverables.generateAffected(req.params.id, req.body as unknown)); });
  app.get('/api/sessions/:id/quality', async (req, res) => { res.json(await quality.read(req.params.id)); });
  app.post('/api/sessions/:id/quality/evaluate', async (req, res) => { res.json(await quality.evaluate(req.params.id, req.body as unknown)); });
  app.get('/api/sessions/:id/estimate/ledger', async (req, res) => { res.json(await estimation.read(req.params.id)); });
  for (const action of ['prepare', 'reconcile', 'review', 'calculate'] as const) app.post(`/api/sessions/:id/estimate/${action}`, async (req, res) => { res.json(await estimation[action](req.params.id, req.body as unknown)); });
  app.post('/api/sessions/:id/estimate/boundaries', async (req, res) => { res.json(await estimation.addBoundary(req.params.id, req.body as unknown)); });
  app.patch('/api/sessions/:id/estimate/configuration', async (req, res) => { res.json(await estimation.configure(req.params.id, req.body as unknown)); });
  app.patch('/api/sessions/:id/estimate/units/:unitId', async (req, res) => { res.json(await estimation.editUnit(req.params.id, req.params.unitId, req.body as unknown)); });
  app.delete('/api/sessions/:id', async (req, res) => { await commands.delete(req.params.id, req.body as unknown); res.sendStatus(204); });
  app.use('/api', (_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } }); });
  app.use(express.static(resolve('dist/client')));
  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    const failure = error instanceof ApplicationError ? error : error instanceof SyntaxError ? new ValidationError('Request body must be valid JSON.') : error instanceof Error && 'type' in error && error.type === 'entity.too.large' ? new ApplicationError('VALIDATION_ERROR', 'Request exceeds the 128 KB limit.', 413) : error instanceof Error && 'type' in error && error.type === 'encoding.unsupported' ? new ApplicationError('UNSUPPORTED_ENCODING', 'Compressed request bodies are not accepted.', 415) : new ApplicationError('INTERNAL_ERROR', 'The request could not be completed.', 500);
    res.status(failure.status).json({ error: { code: failure.code, message: failure.message, paths: failure.paths } });
  };
  app.use(errorHandler); return app;
}

