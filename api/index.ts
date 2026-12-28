import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server.js';

const app = createApiApp();

/**
 * Vercel Serverless Function entrypoint for all /api/* routes (including /api/sms/* and /api/admin/sms/*).
 * Preserves the original /api/* request path across Vercel rewrites before delegating to the Express API app.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  const currentUrl = req.url || '/';
  if (currentUrl === '/api/index' || currentUrl.startsWith('/api/index?')) {
    const originalHeader =
      (req.headers['x-invoke-path'] as string | undefined) ||
      (req.headers['x-forwarded-uri'] as string | undefined) ||
      (req.headers['x-original-url'] as string | undefined);
    if (originalHeader && originalHeader.startsWith('/api/')) {
      const qsIndex = currentUrl.indexOf('?');
      const qs = qsIndex >= 0 ? currentUrl.slice(qsIndex) : '';
      req.url = originalHeader.includes('?') ? originalHeader : `${originalHeader}${qs}`;
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
