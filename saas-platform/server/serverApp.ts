import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { getSaasConfig } from './config';
import { controlDb } from './db/controlPool';
import { resolveSaasSessionMiddleware } from './middleware/auth';
import { csrfProtection } from './middleware/security';
import { authAndAdminRouter } from './routes/authAndAdminRoutes';
import { coreRouter } from './routes/coreRoutes';
import { adminOpsRouter } from './routes/adminOpsRoutes';
import { runSubscriptionLifecycleSweep } from './services/subscriptionService';

async function bootstrapSaasServer() {
  const cfg = getSaasConfig();
  const app = express();
  app.set('trust proxy', 1);

  app.use(cookieParser());
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Connect Control Plane MySQL 8 database
  await controlDb.init();

  // Periodic subscription lifecycle sweep (expiry -> grace -> auto-suspend) every 15 minutes
  setInterval(() => {
    runSubscriptionLifecycleSweep().catch(err =>
      console.warn('[SaaS Lifecycle Sweep]', err?.message || err)
    );
  }, 15 * 60 * 1000);

  // Session & CSRF Middleware on /api
  app.use('/api', resolveSaasSessionMiddleware);
  app.use('/api', csrfProtection);

  // API Routers
  app.use('/api', authAndAdminRouter);
  app.use('/api', coreRouter);
  app.use('/api', adminOpsRouter);

  // Guarantee JSON 404 for unknown API paths
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ success: false, message: 'SaaS API endpoint not found.' });
  });

  // Frontend serving (Vite dev middleware vs compiled production dist)
  const baseDir = typeof __dirname !== 'undefined' ? __dirname : path.resolve(process.cwd(), 'server');
  const distCandidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(baseDir),
    path.resolve(baseDir, '../dist'),
    path.resolve(process.cwd())
  ];
  const resolvedDistDir = distCandidates.find(d => fs.existsSync(path.join(d, 'index.html'))) || distCandidates[0];
  const hasBuiltIndex = fs.existsSync(path.join(resolvedDistDir, 'index.html'));
  const isDev = process.env.VITE_DEV === 'true' || (cfg.nodeEnv !== 'production' && !hasBuiltIndex);

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: process.cwd(),
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    // Never expose internal backend bundles, source maps, SQL schemas, or config files via HTTP
    app.use((req, res, next) => {
      const p = req.path.toLowerCase();
      if (
        p.startsWith('/sql/') ||
        p === '/sql' ||
        p.startsWith('/migrations/') ||
        p.startsWith('/scripts/') ||
        p.startsWith('/server/') ||
        p.startsWith('/src/') ||
        p.startsWith('/node_modules/') ||
        p === '/server.cjs' ||
        p === '/server.cjs.map' ||
        p === '/app.cjs' ||
        p === '/package.json' ||
        p === '/package-lock.json' ||
        p === '/tsconfig.json' ||
        p.startsWith('/.env') ||
        p.startsWith('/.git') ||
        p === '/.htaccess'
      ) {
        return res.status(404).type('text/plain').send('Not Found');
      }
      return next();
    });

    const assetsDir = path.join(resolvedDistDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, {
        maxAge: '1y',
        immutable: true,
        fallthrough: false
      }));
    }

    app.use(express.static(resolvedDistDir, {
      index: 'index.html',
      dotfiles: 'deny',
      maxAge: '1d'
    }));

    app.get('*', (req, res) => {
      const ext = path.extname(req.path);
      if (ext && ext !== '.html') {
        return res.status(404).type('text/plain').send('Not Found');
      }
      const indexFile = path.join(resolvedDistDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(indexFile);
      }
      return res.status(503).send('SaaS Control UI build not found. Run npm run build.');
    });
  }

  app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`[SolarPulse SaaS Control Plane] Listening on http://0.0.0.0:${cfg.port} (mode=${isDev ? 'development' : 'production'}, dist=${resolvedDistDir})`);
  });
}

bootstrapSaasServer().catch(err => {
  console.error('[SaaS Server Fatal]', err);
  process.exit(1);
});
