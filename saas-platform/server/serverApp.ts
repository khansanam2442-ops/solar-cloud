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
  const isDev = process.env.VITE_DEV === 'true' || (cfg.nodeEnv !== 'production' && !fs.existsSync(path.resolve(baseDir, '../dist/index.html')));

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: process.cwd(),
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      path.resolve(process.cwd(), 'dist'),
      path.resolve(baseDir),
      path.resolve(baseDir, '../dist')
    ];
    const distDir = distCandidates.find(d => fs.existsSync(path.join(d, 'index.html'))) || distCandidates[0];
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send('SaaS Control UI build not found. Run npm run build.');
      }
    });
  }

  app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`[SolarPulse SaaS Control Plane] Listening on http://0.0.0.0:${cfg.port}`);
  });
}

bootstrapSaasServer().catch(err => {
  console.error('[SaaS Server Fatal]', err);
  process.exit(1);
});
