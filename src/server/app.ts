import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config.js';
import { pool } from './db.js';
import { HttpError } from './http.js';
import { apiLimiter, originGuard } from './middleware.js';
import authRoutes from './routes/auth.routes.js';
import callerRoutes from './routes/caller.routes.js';
import adminRoutes from './routes/admin.routes.js';
import ownerRoutes from './routes/owner.routes.js';

export function createApp() {
  const app = express();
  if (process.env.TRUST_PROXY) {
    const hops = Number(process.env.TRUST_PROXY);
    app.set('trust proxy', Number.isFinite(hops) ? hops : process.env.TRUST_PROXY);
  }
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(cors({ origin: [config.clientOrigin, config.appUrl], credentials: true }));
  app.use(express.json({ limit: '3mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'up', time: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  app.use('/api', apiLimiter, originGuard);
  app.use('/api/auth', authRoutes);
  app.use('/api/caller', callerRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/owner', ownerRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found' });
  });

  // Serve the built client when it exists (production / npm start).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const clientDir = [path.resolve(here, '../client'), path.resolve(here, '../../dist/client'), path.resolve(process.cwd(), 'dist/client')].find((p) =>
    fs.existsSync(path.join(p, 'index.html')),
  );
  if (clientDir) {
    app.use(express.static(clientDir, { index: false }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  // Central error handler.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.code, message: err.message, ...(err.extra || {}) });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: err.issues[0]?.message || 'Invalid input' });
      return;
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({ error: 'FILE_TOO_LARGE', message: 'Uploaded file is too large' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'INVALID_JSON', message: 'Invalid JSON body' });
      return;
    }
    if (err?.code === '42501') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'You do not have access to this action' });
      return;
    }
    if (typeof err?.code === 'string' && err.code.startsWith('22')) {
      res.status(400).json({ error: 'INVALID_INPUT', message: 'Invalid input value' });
      return;
    }
    if (typeof err?.code === 'string' && err.code.startsWith('23')) {
      res.status(409).json({ error: 'CONFLICT', message: 'This record conflicts with an existing record' });
      return;
    }
    console.error('[error]', err?.message || err);
    res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' });
  });

  return app;
}
