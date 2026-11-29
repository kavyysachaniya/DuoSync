import { Router } from 'express';
import { isDatabaseConfigured, sql } from './db.js';
import { handler } from './security.js';

// Intentionally tiny. There is no reset or maintenance endpoint over HTTP:
// destructive operations live in scripts/reset-database.ts behind explicit environment confirmation.
export const adminRouter = Router();

adminRouter.get(
  '/health',
  handler(async (_req, res) => {
    if (!isDatabaseConfigured()) {
      res.status(503).json({ status: 'unconfigured' });
      return;
    }
    await sql`SELECT 1`;
    res.json({ status: 'healthy' });
  })
);
