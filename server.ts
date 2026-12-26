import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getDatabaseFallbackReason, initDb } from './server/db.ts';
import { createApiRouter } from './server/routes.ts';

function parseAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const candidates = [process.env.CORS_ORIGIN || '', process.env.APP_URL || ''];

  for (const rawList of candidates) {
    for (const part of rawList.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === 'MY_APP_URL') continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          origins.add(parsed.origin);
        }
      } catch {
        // Ignore malformed non-URL placeholders
      }
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://127.0.0.1:5173');
  }

  return origins;
}

function isOriginAllowed(
  origin: string,
  req: express.Request,
  allowedOrigins: Set<string>,
  allowVercelPreviews: boolean
): boolean {
  if (allowedOrigins.has(origin)) return true;

  // Always allow exact same-host origin
  const host = req.get('host');
  if (host) {
    const proto =
      (typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0].trim()
        : '') || req.protocol;
    if (origin === `${proto}://${host}` || origin === `https://${host}` || origin === `http://${host}`) {
      return true;
    }
  }

  if (allowVercelPreviews && /^https:\/\/[a-zA-Z0-9-]+\.vercel\.app$/.test(origin)) {
    return true;
  }

  return false;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction && !process.env.SESSION_SECRET) {
    console.warn(
      'WARNING: SESSION_SECRET is not set in production. Sessions will invalidate if the server restarts or scales.'
    );
  }

  // Initialize database schema (Supabase PostgreSQL via DATABASE_URL, or SQLite fallback) without auto-seeding demo data
  const db = await initDb();
  const fallbackReason = getDatabaseFallbackReason();
  if (process.env.REQUIRE_POSTGRES === 'true' && db.dialect !== 'postgres') {
    throw new Error(
      `REQUIRE_POSTGRES=true is enabled, but PostgreSQL is not active (${fallbackReason || 'DATABASE_URL missing'}).`
    );
  }
  console.log(
    `Database initialized (${
      db.dialect === 'postgres'
        ? 'Supabase PostgreSQL via DATABASE_URL'
        : fallbackReason
          ? `SQLite local car_leasing.db (fallback after PostgreSQL ${fallbackReason})`
          : 'SQLite local car_leasing.db'
    })`
  );

  // Baseline security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
    if (isProduction && (req.secure || (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https'))) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Strict origin-validated CORS for /api (supports split Vercel frontend -> Render backend)
  const allowedOrigins = parseAllowedOrigins();
  const allowVercelPreviews = process.env.CORS_ALLOW_VERCEL_PREVIEWS === 'true';

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Vary', 'Origin');

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.length > 0) {
      if (isOriginAllowed(originHeader, req, allowedOrigins, allowVercelPreviews)) {
        res.setHeader('Access-Control-Allow-Origin', originHeader);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
        res.setHeader('Access-Control-Max-Age', '86400');
      } else if (req.method === 'OPTIONS') {
        res.status(403).json({ error: 'CORS origin not allowed.' });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  // Support JSON payloads including base64 document uploads up to 8MB
  app.use(express.json({ limit: '8mb' }));

  app.use('/api', createApiRouter());

  // Error handler for malformed JSON or unexpected API exceptions (no stack trace or DB credential leaks)
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? Number((err as { status: number }).status)
          : err instanceof SyntaxError
            ? 400
            : 500;
      const rawMessage = err instanceof Error ? err.message : 'Internal server error.';
      const safeMessage = status >= 500 ? 'A secure server operation failed. Please try again.' : rawMessage;
      if (status >= 500) {
        console.error('[INFRA_ERROR] API Exception:', rawMessage);
      }
      res.status(status).json({ error: safeMessage });
      return;
    }
    next(err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtmlPath);
      });
    } else {
      // Backend-only deployment (e.g. Render API paired with Vercel SPA frontend)
      app.get('/', (_req, res) => {
        res.json({
          status: 'ok',
          service: 'dragonkite-management-system-api',
          company: 'Dragonkite Kenya Ltd',
          health: '/api/health',
        });
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Dragonkite Kenya Ltd (Dragon Kite Management System) server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
