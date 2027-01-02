import express, { NextFunction, Request, Response } from 'express';
import pkg from '../package.json' with { type: 'json' };
import { isProduction, getAllowedOrigins } from './config.js';
import { authRouter } from './auth.js';
import { workspaceRouter } from './workspace.js';
import { dataRouter } from './data.js';
import { syncRouter } from './sync.js';
import { notificationsRouter } from './notifications.js';
import { mediaRouter } from './media.js';
import { adminRouter } from './admin.js';
import { pushRouter } from './push.js';
import { cronRouter } from './cron.js';
import { datesRouter } from './dates.js';
import { questionsRouter } from './questions.js';
import { HttpError } from './security.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const largeJson = express.json({ limit: '6mb' });
const defaultJson = express.json({ limit: '256kb' });
const LARGE_JSON_PATHS = new Set([
  '/api/media',
  '/media',
  '/api/dates/photos/upload-complete',
  '/dates/photos/upload-complete',
  '/api/dates/photos/replace-complete',
  '/dates/photos/replace-complete',
  '/api/questions/photos/upload-complete',
  '/questions/photos/upload-complete',
]);
app.use((req: Request, res: Response, next: NextFunction) => {
  if (LARGE_JSON_PATHS.has(req.path)) {
    largeJson(req, res, next);
    return;
  }
  defaultJson(req, res, next);
});

// Security headers for every API response.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// The app and API share an origin, so no CORS headers are sent unless origins are explicitly allowed.
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && getAllowedOrigins().includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-DuoSync-Client');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

const mount = (name: string, router: express.Router) => app.use([`/api/${name}`, `/${name}`], router);
mount('auth', authRouter);
mount('workspace', workspaceRouter);
mount('data', dataRouter);
mount('sync', syncRouter);
mount('notifications', notificationsRouter);
mount('media', mediaRouter);
mount('admin', adminRouter);
mount('push', pushRouter);
mount('cron', cronRouter);
mount('dates', datesRouter);
mount('questions', questionsRouter);

app.get(['/api', '/api/index'], (_req, res) => {
  res.json({ app: 'DuoSync API', status: 'online', version: pkg.version });
});

app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found', code: 'not_found', path: req.path });
});

// Central error mapping: typed errors keep their message; database constraint failures become 4xx; the rest is opaque.
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'That upload is too large.', code: 'too_large' });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON body.', code: 'bad_json' });
    return;
  }
  const pg = err?.code as string | undefined;
  if (pg === '23514') {
    res.status(400).json({ error: 'Those details do not fit together (check the dates and quantities).', code: 'invalid_state' });
    return;
  }
  if (pg === '23505') {
    res.status(409).json({ error: 'That already exists or conflicts with the current state.', code: 'conflict' });
    return;
  }
  if (pg === '23503') {
    res.status(409).json({ error: 'That item is referenced elsewhere and cannot be removed right now.', code: 'foreign_key_conflict' });
    return;
  }
  if (pg === '40P01') {
    res.status(503).json({ error: 'The server was busy updating data. Please retry.', code: 'deadlock_retry' });
    return;
  }
  if (pg === '22P02' || pg === '22007' || pg === '22008' || pg === '2201W') {
    res.status(400).json({ error: 'A value in the request is not valid.', code: 'invalid_value' });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal_error' });
});

export default app;
