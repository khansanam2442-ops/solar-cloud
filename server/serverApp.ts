import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import http from 'http';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { createServer as createViteServer } from 'vite';
import Pusher from 'pusher';
import { GoogleGenAI } from '@google/genai';
import { apiRouter, extractSessionToken, isCustomerUser } from './routes/apiRouter';
import { dbManager } from './mysqlDatabase';
import { authService } from './services/authService';
import { accountingService } from './services/accountingService';
import { saasService } from './services/saasService';
import { isOpaqueSessionToken, isTokenRevoked, verifyToken } from './services/tokenService';
import { isSelfWorkforceTarget, scrubClientErrorMessage } from './middleware/security';
import { DEFAULT_TENANT_ID, getCurrentTenantId, runWithTenantContext } from './utils/tenantRequestContext';
import {
  assertActiveTenantSubscription,
  enforceTenantUserLimit,
  portalContextMiddleware,
  RequestWithTenant
} from './middleware/tenantContext';

let expirySchedulerStarted = false;

function cleanEnv(val?: string | null): string {
  if (!val) return '';
  let cleaned = String(val).trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith('${') && cleaned.endsWith('}')) {
    cleaned = cleaned.slice(2, -1).trim();
  }
  if (cleaned === 'undefined' || cleaned === 'null') return '';
  return cleaned;
}

function getPusherConfig() {
  const appId = cleanEnv(process.env.PUSHER_APP_ID || process.env.VITE_PUSHER_APP_ID);
  const key = cleanEnv(
    process.env.PUSHER_APP_KEY ||
    process.env.VITE_PUSHER_APP_KEY ||
    process.env.PUSHER_KEY ||
    process.env.VITE_PUSHER_KEY
  );
  const secret = cleanEnv(process.env.PUSHER_APP_SECRET || process.env.PUSHER_SECRET);
  const cluster = cleanEnv(
    process.env.PUSHER_APP_CLUSTER ||
    process.env.VITE_PUSHER_APP_CLUSTER ||
    process.env.PUSHER_CLUSTER ||
    process.env.VITE_PUSHER_CLUSTER
  ) || 'ap2';

  return { appId, key, secret, cluster };
}

// Pusher Server-side instance
let pusherServer: Pusher | null = null;
let pusherLogged = false;

function getPusherServer(): Pusher | null {
  if (pusherServer) return pusherServer;

  const { appId, key, secret, cluster } = getPusherConfig();

  if (appId && key && secret) {
    try {
      pusherServer = new Pusher({
        appId,
        key,
        secret,
        cluster,
        useTLS: true
      });
      if (!pusherLogged) {
        pusherLogged = true;
        console.log(`[Pusher Server] configured: true`);
        console.log(`[Pusher Server] cluster: ${cluster}`);
        console.log(`[Pusher Server] public key configured: true`);
        console.log(`[Pusher Server] secret configured: true`);
      }
      return pusherServer;
    } catch (err: any) {
      console.warn('[Pusher Server] Failed to initialize Pusher server:', err?.message || err);
    }
  } else if (!pusherLogged) {
    pusherLogged = true;
    console.log(`[Pusher Server] configured: false`);
    console.log(`[Pusher Server] cluster: ${cluster || 'none'}`);
    console.log(`[Pusher Server] public key configured: ${Boolean(key)}`);
    console.log(`[Pusher Server] secret configured: ${Boolean(secret)}`);
  }
  return null;
}

// Trigger initial server check & log diagnostics on startup
getPusherServer();

async function createServerApp(httpServer?: http.Server) {
  const app = express();

  // Disable ETag globally so dynamic API responses never return cached 304 Not Modified payloads
  app.set('etag', false);

  // Trust reverse proxies (Google Cloud Run / load balancers) so req.secure and req.protocol accurately reflect HTTPS
  app.set('trust proxy', 1);

  // Request correlation ID + CORS + timing + anti-cache headers for dynamic API endpoints
  app.use((req, res, next) => {
    if (req.url && req.url.includes('//')) {
      const qIdx = req.url.indexOf('?');
      const pathPart = (qIdx >= 0 ? req.url.slice(0, qIdx) : req.url).replace(/\/+/g, '/');
      const queryPart = qIdx >= 0 ? req.url.slice(qIdx) : '';
      req.url = (pathPart || '/') + queryPart;
    }
    const reqStartedAt = process.hrtime.bigint();
    const incomingReqId = String(req.headers['x-request-id'] || '').replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64);
    const requestId = incomingReqId || `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    (req as any).requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const origWriteHead = res.writeHead.bind(res);
    (res as any).writeHead = (...args: any[]) => {
      if (!res.headersSent) {
        const elapsedMs = Number(process.hrtime.bigint() - reqStartedAt) / 1e6;
        res.setHeader('X-Response-Time', `${elapsedMs.toFixed(1)}ms`);
      }
      return origWriteHead(...args);
    };

    res.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - reqStartedAt) / 1e6;
      if (elapsedMs > 500 && (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/auth'))) {
        console.warn(`[Perf Slow API] ${req.method} ${req.originalUrl} -> ${res.statusCode} in ${elapsedMs.toFixed(1)}ms (reqId=${requestId})`);
      }
    });

    const rawAllowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(s => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean);
    const allowedEnvOrigins = new Set(rawAllowedOrigins.filter(o => !o.includes('*')));
    const allowedWildcardPatterns = rawAllowedOrigins.filter(o => o.includes('*'));
    const configuredMainDomain = saasService.getMainDomain();

    const resolveOriginAllowed = (rawOrigin: string | undefined): boolean => {
      if (!rawOrigin) return false;
      const normalized = rawOrigin.trim().replace(/\/+$/, '').toLowerCase();
      if (allowedEnvOrigins.has(normalized)) return true;
      try {
        const parsed = new URL(rawOrigin);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        const hostname = parsed.hostname.toLowerCase();

        // Support wildcard patterns in ALLOWED_ORIGINS such as https://*.solarurja.com or *.solarurja.com
        for (const pat of allowedWildcardPatterns) {
          const schemeSplit = pat.split('://');
          const patScheme = schemeSplit.length === 2 ? `${schemeSplit[0]}:` : null;
          const patHost = schemeSplit.length === 2 ? schemeSplit[1] : schemeSplit[0];
          if (patScheme && parsed.protocol !== patScheme) continue;
          if (patHost.startsWith('*.')) {
            const baseDomain = patHost.slice(2).split(':')[0];
            if (hostname === baseDomain || hostname.endsWith(`.${baseDomain}`)) {
              return true;
            }
          }
        }

        // Same configured MAIN_DOMAIN or subdomain of MAIN_DOMAIN
        if (
          configuredMainDomain &&
          (hostname === configuredMainDomain || hostname.endsWith(`.${configuredMainDomain}`)) &&
          (parsed.protocol === 'https:' || process.env.NODE_ENV !== 'production')
        ) {
          return true;
        }

        const reqHosts = [
          String(req.headers.host || '').split(',')[0].trim().toLowerCase(),
          String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase()
        ].filter(Boolean);
        const parsedHostLower = parsed.host.toLowerCase();
        const parsedHostnameLower = hostname;
        if (
          reqHosts.includes(parsedHostLower) ||
          reqHosts.some((h) => h.replace(/:\d+$/, '') === parsedHostnameLower)
        ) {
          return true;
        }
        if (
          process.env.NODE_ENV !== 'production' &&
          (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost'))
        ) {
          return true;
        }
      } catch {
        return false;
      }
      return false;
    };

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const originAllowed = origin ? resolveOriginAllowed(origin) : false;

    if (origin && originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, x-auth-token, x-session-token, x-admin-token, x-admin-key, x-tenant-slug, x-saas-token');
      res.setHeader('Access-Control-Expose-Headers', 'Set-Cookie, X-Request-Id, X-Response-Time, X-SolarUrja-Portal');
    } else if (!origin) {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id, x-auth-token, x-session-token, x-admin-token, x-admin-key, x-tenant-slug, x-saas-token');
      res.setHeader('Access-Control-Expose-Headers', 'Set-Cookie, X-Request-Id, X-Response-Time, X-SolarUrja-Portal');
    }
    res.setHeader('Vary', 'Origin, Cookie, Authorization, Accept-Encoding, Host, X-Tenant-Slug');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (req.path.startsWith('/api') || req.path.startsWith('/auth')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      res.setHeader('X-Accel-Expires', '0');
      res.setHeader('X-LiteSpeed-Cache-Control', 'no-cache');
    }

    if (req.method === 'OPTIONS') {
      if (origin && !originAllowed) {
        res.status(403).json({ success: false, error: 'Origin not allowed by CORS policy.' });
        return;
      }
      res.sendStatus(204);
      return;
    }

    // Lightweight async gzip compression for JSON API responses >= 1KB
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const supportsGzip = /\bgzip\b/i.test(acceptEncoding);
    const isSseRoute = req.path.includes('/events') || req.path.includes('/stream');
    if (supportsGzip && !isSseRoute) {
      const origJson = res.json.bind(res);
      res.json = ((body: any) => {
        if (res.headersSent || res.getHeader('Content-Encoding')) {
          return origJson(body);
        }
        try {
          const jsonText = JSON.stringify(body);
          if (Buffer.byteLength(jsonText, 'utf8') < 1024) {
            return origJson(body);
          }
          zlib.gzip(Buffer.from(jsonText, 'utf8'), { level: 6 }, (err, compressed) => {
            if (res.headersSent) return;
            if (err || !compressed) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.send(jsonText);
              return;
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Content-Length', String(compressed.length));
            res.end(compressed);
          });
          return res;
        } catch {
          return origJson(body);
        }
      }) as any;
    }

    next();
  });

  try {
    await dbManager.init();
  } catch (dbInitErr: any) {
    console.warn('[Server Startup] MySQL database initialization notice:', dbInitErr?.message || dbInitErr);
  }

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));
  app.use(cookieParser());
  // Bind active portal mode & AsyncLocalStorage tenant context across ALL backend routes
  app.use(portalContextMiddleware as any);

  // Ensure persistent employee document and uploads directories exist
  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  const employeeUploadsDir = path.join(uploadsDir, 'employees');
  try {
    if (!fs.existsSync(employeeUploadsDir)) {
      fs.mkdirSync(employeeUploadsDir, { recursive: true });
    }
  } catch (err: any) {
    console.warn('[Server Startup] Notice creating uploads directory:', err?.message || err);
  }

  const isAccountDisabled = (status: unknown): boolean =>
    ['DISABLED', 'INACTIVE', 'TERMINATED', 'SUSPENDED'].includes(String(status || 'ACTIVE').trim().toUpperCase());

  // Helper to resolve an authenticated tenant user session on direct Express routes
  const resolveSessionUser = async (req: express.Request): Promise<any | null> => {
    const portalCtx = (req as RequestWithTenant).portalContext;
    if (!portalCtx || portalCtx.portalMode !== 'TENANT' || !portalCtx.found || !portalCtx.subscription?.accessAllowed) {
      return null;
    }
    const expectedTenantId = portalCtx.tenantId || DEFAULT_TENANT_ID;
    const token = extractSessionToken(req);
    if (!token || isTokenRevoked(token)) return null;
    if (!isOpaqueSessionToken(token)) {
      const preJwt = verifyToken(token);
      if (preJwt.valid && (preJwt.payload?.scope === 'SAAS_OWNER' || (preJwt.payload?.tenantId && preJwt.payload.tenantId !== expectedTenantId))) {
        return null;
      }
    }
    await dbManager.ensureConnected().catch(() => false);
    const pool = dbManager.getPool();
    if (pool) {
      if (await authService.isTokenRevokedInDb(pool, token).catch(() => false)) return null;
      const val = await authService.validateSession(pool, token, expectedTenantId).catch(() => ({ valid: false, user: null, reason: undefined }));
      if (val.valid && val.user) return { ...val.user, tenantId: val.user.tenantId || expectedTenantId };
      if (val.reason === 'DISABLED' || val.reason === 'EXPIRED' || val.reason === 'TENANT_MISMATCH' || isOpaqueSessionToken(token)) return null;
    }
    const jwtVal = verifyToken(token);
    if (jwtVal.valid && jwtVal.payload) {
      if (jwtVal.payload.scope === 'SAAS_OWNER') return null;
      if (jwtVal.payload.tenantId && jwtVal.payload.tenantId !== expectedTenantId) return null;
      if (pool && (await authService.isJwtIssuedBeforePasswordChange(pool, jwtVal.payload).catch(() => false))) {
        return null;
      }
      const user = await dbManager.findUserByIdOrEmail(jwtVal.payload.sub || jwtVal.payload.email).catch(() => null);
      if (user && isAccountDisabled(user.status)) return null;
      return user ? { ...user, tenantId: expectedTenantId } : null;
    }
    return null;
  };

  // Serve persistent uploads strictly behind tenant + session authentication and role/ownership checks
  app.use('/uploads', async (req, res, next) => {
    try {
      const portalCtx = (req as RequestWithTenant).portalContext;
      if (!portalCtx || portalCtx.portalMode !== 'TENANT' || !portalCtx.found || !portalCtx.subscription?.accessAllowed) {
        res.status(403).json({ success: false, error: 'Forbidden: Active tenant workspace required to access uploaded files.' });
        return;
      }
      const activeTenantId = String(portalCtx.tenantId || DEFAULT_TENANT_ID).replace(/[^a-zA-Z0-9_-]/g, '_');

      const actor = await resolveSessionUser(req);
      if (!actor) {
        res.status(401).json({ success: false, error: 'Authentication required to access uploaded files.' });
        return;
      }
      if (isAccountDisabled(actor.status)) {
        res.status(403).json({ success: false, error: 'Account is disabled.' });
        return;
      }

      const rawRelPath = decodeURIComponent(req.path || '').replace(/\\/g, '/');
      if (rawRelPath.includes('..') || rawRelPath.includes('\0')) {
        res.status(400).json({ success: false, error: 'Invalid file path.' });
        return;
      }

      // If path explicitly targets /tenants/<id>/..., ensure <id> matches active tenant
      let relPath = rawRelPath;
      const explicitTenantMatch = rawRelPath.match(/^\/tenants\/([^/]+)(\/.*)$/i);
      if (explicitTenantMatch) {
        if (explicitTenantMatch[1] !== activeTenantId) {
          res.status(403).json({ success: false, code: 'TENANT_MISMATCH', error: 'Forbidden: Cross-tenant file access denied.' });
          return;
        }
        relPath = explicitTenantMatch[2];
      }

      const tenantUploadsRoot = path.resolve(uploadsDir, 'tenants', activeTenantId);
      const tenantCandidate = path.resolve(tenantUploadsRoot, relPath.replace(/^\/+/, ''));
      const legacyCandidate = path.resolve(uploadsDir, relPath.replace(/^\/+/, ''));
      const hasTenantFile = tenantCandidate.startsWith(tenantUploadsRoot + path.sep) && fs.existsSync(tenantCandidate);
      const hasLegacyFile = activeTenantId === DEFAULT_TENANT_ID && legacyCandidate.startsWith(uploadsDir + path.sep) && fs.existsSync(legacyCandidate);

      if (!hasTenantFile && !hasLegacyFile) {
        res.status(404).json({ success: false, error: 'Uploaded file not found.' });
        return;
      }

      const projectMatch = relPath.match(/^\/projects\/([^/]+)\//i);
      const empMatch = relPath.match(/^\/employees\/([^/]+)\/([^/]+)\//i);
      const poMatch = relPath.match(/^\/purchase-bills\/([^/]+)\//i);
      const claimMatch = relPath.match(/^\/expense-claims\/([^/]+)\//i);

      if (isCustomerUser(actor)) {
        if (!projectMatch) {
          res.status(403).json({ success: false, error: 'Forbidden: Customer accounts cannot access internal files.' });
          return;
        }
        const projectId = projectMatch[1];
        const projects = await dbManager.getProjects().catch(() => []);
        const proj = projects.find((p: any) => p.id === projectId);
        const linkedCustId = String(actor.linkedEntityId || actor.customerId || '').trim();
        const actorEmail = String(actor.email || '').trim().toLowerCase();
        let owns = Boolean(proj && linkedCustId && proj.customerId === linkedCustId);
        if (!owns && proj && actorEmail) {
          const custs = await dbManager.getCustomers().catch(() => []);
          const c = custs.find((x: any) => x.id === proj.customerId);
          if (c && String(c.email || '').trim().toLowerCase() === actorEmail) owns = true;
        }
        if (!owns) {
          res.status(403).json({ success: false, error: 'Forbidden: You do not have permission to access this project file.' });
          return;
        }
      } else if (projectMatch) {
        // Internal staff with active session can access project files
      } else if (empMatch) {
        const targetEmpId = empMatch[1];
        const category = empMatch[2].toLowerCase();
        if (category !== 'profile') {
          const roleUpper = String(actor.role || '').trim().toUpperCase();
          const isPriv = ['ADMIN', 'SUPER ADMIN', 'HR MANAGER'].includes(roleUpper);
          const actorCandidates = [actor.id, actor.userId, actor.employeeId]
            .filter(Boolean)
            .flatMap((v) => {
              const raw = String(v).trim();
              const san = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
              return raw === san ? [raw] : [raw, san];
            });
          if (!isPriv && !actorCandidates.includes(targetEmpId)) {
            res.status(403).json({ success: false, error: 'Forbidden: Insufficient permissions to access employee documents.' });
            return;
          }
        }
      } else if (poMatch) {
        const canAccessPo = await dbManager.hasAclPermission(
          actor.role,
          ['inventory.purchase_orders', 'finance.vendors', 'finance.view'],
          ['Admin', 'Super Admin', 'Accountant', 'Project Manager', 'Sales Manager']
        );
        if (!canAccessPo) {
          res.status(403).json({ success: false, error: 'Forbidden: Insufficient permissions to access purchase bill files.' });
          return;
        }
      } else if (claimMatch) {
        const claimId = claimMatch[1];
        const pool = dbManager.getPool();
        if (!pool) {
          res.status(503).json({ success: false, code: 'DB_UNAVAILABLE', error: 'Database unavailable to verify expense claim access.' });
          return;
        }
        try {
          await accountingService.assertCanAccessExpenseClaim(pool, claimId, actor, false);
        } catch (aclErr: any) {
          const code = typeof aclErr?.statusCode === 'number' ? aclErr.statusCode : 403;
          res.status(code).json({ success: false, error: aclErr?.message || 'Forbidden: Cannot access this expense attachment.' });
          return;
        }
      } else {
        res.status(403).json({ success: false, error: 'Forbidden: Access to this upload directory is restricted.' });
        return;
      }

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.sendFile(hasTenantFile ? tenantCandidate : legacyCandidate);
    } catch {
      res.status(401).json({ success: false, error: 'Authentication required to access uploaded files.' });
    }
  });

  app.use('/api', apiRouter);

  // Fallback mount for reverse proxies that strip the /api prefix before forwarding
  app.use('/auth', (req, res, next) => {
    req.url = '/auth' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/settings/email', (req, res, next) => {
    req.url = '/settings/email' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/email', (req, res, next) => {
    req.url = '/email' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/vendor-sales-invoices', (req, res, next) => {
    req.url = '/vendor-sales-invoices' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/vendors', (req, res, next) => {
    req.url = '/vendors' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/products', (req, res, next) => {
    req.url = '/products' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/accounting', (req, res, next) => {
    req.url = '/accounting' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });
  app.use('/expenses', (req, res, next) => {
    req.url = '/expenses' + (req.url === '/' ? '' : req.url);
    apiRouter(req, res, next);
  });

  // API Health & Live Database Ping Check
  app.get(['/api/health', '/api/status', '/api/status.php'], async (req, res) => {
    const portalCtx = (req as RequestWithTenant).portalContext;
    const ping = await dbManager.ping(2500);
    res.json({
      success: true,
      status: 'ONLINE',
      app: 'Solar Urja ERP SaaS Platform',
      version: '2.0.0',
      dbConnected: ping.ok,
      dbStatus: ping.ok ? 'UP' : 'DOWN',
      dbLatencyMs: ping.latencyMs,
      ...(ping.ok ? {} : { dbErrorCode: ping.code || 'DB_UNAVAILABLE', dbMessage: ping.message }),
      portalMode: portalCtx?.portalMode || 'SAAS_MAIN',
      environment: process.env.NODE_ENV || 'development',
      server_time: new Date().toISOString(),
      features: {
        spa_routing: true,
        multi_tenant_saas: true,
        client_persistence: 'mysql_only',
        gemini_proxy: Boolean(process.env.GEMINI_API_KEY),
        database_helper: true
      }
    });
  });

  // Authoritative MySQL Connectivity Health Endpoint (runs real SELECT 1 against MySQL pool)
  app.get('/api/health/db', async (req, res) => {
    const requestId = (req as any).requestId || String(res.getHeader('X-Request-Id') || '');
    const ping = await dbManager.ping(3000);
    if (!ping.ok) {
      res.status(503).json({
        success: false,
        status: 'DOWN',
        dbConnected: false,
        code: 'DB_UNAVAILABLE',
        errorCode: ping.code || 'DB_UNAVAILABLE',
        latencyMs: ping.latencyMs,
        ...(requestId ? { requestId } : {}),
        error: ping.message || 'MySQL database connection is unavailable.',
        message: ping.message || 'MySQL database connection is unavailable.',
        serverTime: new Date().toISOString()
      });
      return;
    }
    res.json({
      success: true,
      status: 'UP',
      dbConnected: true,
      mode: 'LIVE_MYSQL_POOL',
      latencyMs: ping.latencyMs,
      ...(requestId ? { requestId } : {}),
      serverTime: new Date().toISOString()
    });
  });

  // DB Status Check (Admin-only Live MySQL Pool Diagnostics)
  app.get(['/api/db', '/api/db.php'], async (req, res) => {
    const actor = await resolveSessionUser(req);
    if (!actor) {
      res.status(401).json({ success: false, error: 'Authentication required.' });
      return;
    }
    const roleUpper = String(actor.role || '').trim().toUpperCase();
    if (roleUpper !== 'ADMIN' && roleUpper !== 'SUPER ADMIN') {
      res.status(403).json({ success: false, error: 'Access denied: Administrator role required.' });
      return;
    }
    const status = dbManager.getStatus();
    res.json({
      status: status.connected ? 'ONLINE' : 'OFFLINE',
      ...status,
      message: status.connected
        ? `Connected to MySQL database "${status.database}" on ${status.host}:${status.port}`
        : `MySQL database is not reachable on ${status.host || 'configured host'}:${status.port}.`
    });
  });

  // Centralized timing constants
  const STALE_SIGNAL_MS = 45 * 1000; // 45s threshold before marking GPS signal stale
  const PRESENCE_TIMEOUT_MS = 120 * 1000; // 120s (2 minutes) timeout for presence with clock-skew tolerance

  interface WorkforceRecord {
    tenantId?: string;
    userId: string;
    employeeId?: string;
    employeeCode?: string;
    name?: string;
    email?: string;
    role?: string;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    heading?: number;
    speed?: number;
    batteryLevel?: number;
    activity?: string;
    updatedAt: string;
    lastSeenAt: string;
    isOnline: boolean;
    isSharingLocation: boolean;
    hasLocation: boolean;
    isFieldWorker?: boolean;
    signalState?: 'live' | 'stale' | 'offline';
    secondsSinceSeen?: number;
    status: 'online' | 'moving' | 'idle' | 'offline';
  }

  const workforceState = new Map<string, WorkforceRecord>();
  const sseClients = new Set<express.Response>();

  const wfMapKey = (tenantId: string, userId: string) => `${tenantId}:${userId}`;

  // Deduplicate and resolve canonical employee ID scoped to tenant
  function resolveCanonicalWorkforceKey(id: string, email?: string, employeeCode?: string, name?: string, tenantId = getCurrentTenantId()): string {
    const cleanId = (id || '').trim();
    const cleanEmail = (email || (cleanId.includes('@') ? cleanId : '')).trim().toLowerCase();
    const cleanCode = (employeeCode || '').trim().toUpperCase();
    const cleanName = (name || '').trim().toLowerCase();

    if (cleanId && !cleanId.includes('@')) {
      return wfMapKey(tenantId, cleanId);
    }

    for (const [key, rec] of workforceState.entries()) {
      if ((rec.tenantId || DEFAULT_TENANT_ID) !== tenantId) continue;
      if (cleanEmail && rec.email && rec.email.trim().toLowerCase() === cleanEmail) {
        return key;
      }
      if (cleanCode && rec.employeeCode && rec.employeeCode.trim().toUpperCase() === cleanCode) {
        return key;
      }
      if (cleanName && rec.name && rec.name.trim().toLowerCase() === cleanName) {
        return key;
      }
    }

    return wfMapKey(tenantId, cleanId || cleanEmail || cleanCode || 'unknown-user');
  }

  function persistWorkforceState(): boolean {
    return true;
  }

  function syncWorkforceState(): void {
    // Live MySQL is queried directly via dbManager.getWorkforceLocations()
  }

  // Helper to broadcast via Pusher AND tenant-isolated SSE
  async function broadcastWorkforceEvent(eventType: string, data: any, tenantId = getCurrentTenantId()) {
    const pusher = getPusherServer();
    if (pusher) {
      try {
        await pusher.trigger(`tenant-${tenantId}`, eventType, { ...data, tenantId });
      } catch (err: any) {
        console.warn(`[Pusher Server] Trigger failed for event '${eventType}':`, err?.message || err);
      }
    }

    const sseMessage = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
    const targetEntityId = String(data?.userId || data?.employeeId || '').trim();
    sseClients.forEach((client) => {
      try {
        if ((client as any).__tenantId !== tenantId) {
          return;
        }
        const isSup = Boolean((client as any).__workforceSupervisor);
        const clientActor = (client as any).__workforceActor;
        if (!isSup && (!clientActor || !isSelfWorkforceTarget(clientActor, targetEntityId))) {
          return;
        }
        client.write(sseMessage);
      } catch {
        sseClients.delete(client);
      }
    });
  }

  // Helper to authenticate tenant staff (non-Customer) session from cookie or Bearer header
  async function authenticateStaffSession(
    req: express.Request,
    res: express.Response,
    requireModule?: string
  ): Promise<{ id: string; email: string; role: string; employeeId?: string; name?: string; tenantId?: string } | null> {
    if (!assertActiveTenantSubscription(req as RequestWithTenant, res)) return null;
    const portalCtx = (req as RequestWithTenant).portalContext!;
    const expectedTenantId = portalCtx.tenantId || DEFAULT_TENANT_ID;
    if (requireModule) {
      const enabledMods = portalCtx.subscription?.limits?.enabledModules || [];
      if (!enabledMods.includes(requireModule)) {
        res.status(403).json({
          success: false,
          code: 'MODULE_NOT_IN_PLAN',
          module: requireModule,
          message: `The "${requireModule}" ERP module is not enabled on your active subscription plan.`
        });
        return null;
      }
    }

    const token = extractSessionToken(req);
    if (!token || isTokenRevoked(token)) {
      res.status(401).json({ success: false, error: 'Authentication required for workforce tracking.' });
      return null;
    }

    if (!isOpaqueSessionToken(token)) {
      const preJwt = verifyToken(token);
      if (preJwt.valid && preJwt.payload?.scope === 'SAAS_OWNER') {
        res.status(403).json({ success: false, code: 'SAAS_TOKEN_ON_TENANT', error: 'SaaS Owner tokens cannot access tenant endpoints.' });
        return null;
      }
      if (preJwt.valid && preJwt.payload?.tenantId && preJwt.payload.tenantId !== expectedTenantId) {
        res.status(403).json({ success: false, code: 'TENANT_MISMATCH', error: 'Cross-tenant session rejected.' });
        return null;
      }
    }

    let user: any = null;
    const pool = dbManager.getPool();
    if (pool) {
      const val = await authService.validateSession(pool, token, expectedTenantId).catch(() => ({ valid: false, user: null, reason: undefined }));
      if (val.valid && val.user) user = val.user;
      else if (val.reason === 'TENANT_MISMATCH') {
        res.status(403).json({ success: false, code: 'TENANT_MISMATCH', error: 'Cross-tenant session rejected.' });
        return null;
      } else if (val.reason === 'DISABLED') {
        res.status(403).json({ success: false, error: 'Account is disabled.' });
        return null;
      } else if (val.reason === 'EXPIRED' || isOpaqueSessionToken(token)) {
        res.status(401).json({ success: false, error: 'Invalid or expired session.' });
        return null;
      }
    }
    if (!user) {
      const jwtVal = verifyToken(token);
      if (jwtVal.valid && jwtVal.payload) {
        if (jwtVal.payload.scope === 'SAAS_OWNER') {
          res.status(403).json({ success: false, code: 'SAAS_TOKEN_ON_TENANT', error: 'SaaS Owner tokens cannot access tenant endpoints.' });
          return null;
        }
        if (jwtVal.payload.tenantId && jwtVal.payload.tenantId !== expectedTenantId) {
          res.status(403).json({ success: false, code: 'TENANT_MISMATCH', error: 'Cross-tenant session rejected.' });
          return null;
        }
        user = await dbManager.findUserByIdOrEmail(jwtVal.payload.sub || jwtVal.payload.email).catch(() => null);
      }
    }
    if (!user) {
      res.status(401).json({ success: false, error: 'Invalid or expired session.' });
      return null;
    }
    if (String(user.role || '').toLowerCase().trim() === 'customer') {
      res.status(403).json({ success: false, error: 'Customer accounts cannot access workforce tracking.' });
      return null;
    }
    if (isAccountDisabled(user.status)) {
      res.status(403).json({ success: false, error: 'Account is disabled.' });
      return null;
    }
    return { ...user, tenantId: expectedTenantId };
  }

  // Periodic stale presence check (every 15 seconds)
  setInterval(() => {
    syncWorkforceState();
    let changed = false;
    const now = Date.now();
    workforceState.forEach((rec) => {
      if (rec.isOnline) {
        const recTenantId = rec.tenantId || DEFAULT_TENANT_ID;
        const lastSeen = rec.lastSeenAt ? new Date(rec.lastSeenAt).getTime() : 0;
        const elapsed = now - lastSeen;
        if (elapsed > PRESENCE_TIMEOUT_MS) {
          rec.isOnline = false;
          rec.isSharingLocation = false;
          rec.status = 'offline';
          rec.signalState = 'offline';
          rec.secondsSinceSeen = Math.round(elapsed / 1000);
          changed = true;
          runWithTenantContext({ tenantId: recTenantId, portalMode: 'TENANT' }, async () => {
            await dbManager.setWorkforceOffline(rec.userId, rec.email).catch(() => {});
          }).catch(() => {});
          broadcastWorkforceEvent('presence.updated', {
            userId: rec.userId,
            employeeId: rec.employeeId || rec.userId,
            employeeCode: rec.employeeCode,
            name: rec.name,
            email: rec.email,
            role: rec.role,
            isFieldWorker: true,
            isOnline: false,
            lastSeenAt: rec.lastSeenAt,
            isSharingLocation: false,
            signalState: 'offline',
            status: 'offline'
          }, recTenantId);
        } else if (elapsed > STALE_SIGNAL_MS && rec.signalState !== 'stale') {
          rec.signalState = 'stale';
          rec.secondsSinceSeen = Math.round(elapsed / 1000);
          changed = true;
          broadcastWorkforceEvent('presence.updated', {
            userId: rec.userId,
            employeeId: rec.employeeId || rec.userId,
            employeeCode: rec.employeeCode,
            name: rec.name,
            email: rec.email,
            role: rec.role,
            isFieldWorker: true,
            isOnline: true,
            lastSeenAt: rec.lastSeenAt,
            isSharingLocation: rec.isSharingLocation,
            signalState: 'stale',
            latitude: rec.latitude,
            longitude: rec.longitude,
            accuracy: rec.accuracy,
            speed: rec.speed,
            status: rec.status
          }, recTenantId);
        }
      }
    });
    if (changed) {
      persistWorkforceState();
    }
  }, 15000);

  // Pusher Client Configuration (Authenticated Staff Only)
  app.get('/api/pusher/config', async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();
    const { key, cluster } = getPusherConfig();
    if (key) {
      res.json({
        configured: true,
        key,
        cluster,
        channel: `tenant-${tenantId}`,
        event: 'location.updated'
      });
    } else {
      res.json({
        configured: false,
        key: null,
        cluster: null,
        channel: `tenant-${tenantId}`,
        event: 'location.updated',
        error: 'Pusher public configuration is missing on the server.'
      });
    }
  });

  // Pusher Production Diagnostic Status (Authenticated Staff Only)
  app.get('/api/pusher/status', async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();
    const { appId, key, secret, cluster } = getPusherConfig();
    const serverConfigured = Boolean(appId && key && secret);
    res.json({
      serverConfigured,
      publicKeyConfigured: Boolean(key),
      clusterConfigured: Boolean(cluster),
      cluster: cluster || null,
      channel: `tenant-${tenantId}`,
      locationEvent: 'location.updated',
      presenceEvent: 'presence.updated'
    });
  });

  // Find existing employee record by ID, email, or employeeCode within tenant
  function findExistingWorkforceRecord(userId: string, email?: string, employeeCode?: string, tenantId = getCurrentTenantId()): WorkforceRecord | undefined {
    syncWorkforceState();
    const cleanId = userId ? userId.trim().toLowerCase() : '';
    const cleanEmail = email ? email.trim().toLowerCase() : '';
    const cleanCode = employeeCode ? employeeCode.trim().toLowerCase() : '';

    const canonicalKey = resolveCanonicalWorkforceKey(userId, email, employeeCode, undefined, tenantId);
    if (canonicalKey && workforceState.has(canonicalKey)) {
      return workforceState.get(canonicalKey);
    }
    const directKey = wfMapKey(tenantId, userId);
    if (userId && workforceState.has(directKey)) return workforceState.get(directKey);

    for (const rec of workforceState.values()) {
      if ((rec.tenantId || DEFAULT_TENANT_ID) !== tenantId) continue;
      if (cleanId && rec.userId && rec.userId.trim().toLowerCase() === cleanId) {
        return rec;
      }
      if (cleanEmail && rec.email && rec.email.trim().toLowerCase() === cleanEmail) {
        return rec;
      }
      if (cleanCode && rec.employeeCode && rec.employeeCode.trim().toLowerCase() === cleanCode) {
        return rec;
      }
    }
    return undefined;
  }

  const isWorkforceSupervisorActor = async (actor: any): Promise<boolean> => {
    if (!actor) return false;
    const roleUpper = String(actor.role || '').trim().toUpperCase();
    if (['ADMIN', 'SUPER ADMIN', 'HR MANAGER', 'PROJECT MANAGER', 'SERVICE MANAGER'].includes(roleUpper)) {
      return true;
    }
    return dbManager.hasAclPermission(actor.role, 'live_tracking.view', []).catch(() => false);
  };

  const filterWorkforceRecordsForActor = async (records: WorkforceRecord[], actor: any): Promise<WorkforceRecord[]> => {
    if (await isWorkforceSupervisorActor(actor)) {
      return records;
    }
    return records.filter((rec) =>
      Boolean(
        (rec.userId && isSelfWorkforceTarget(actor, rec.userId)) ||
        (rec.employeeId && isSelfWorkforceTarget(actor, rec.employeeId)) ||
        (rec.employeeCode && isSelfWorkforceTarget(actor, rec.employeeCode))
      )
    );
  };

  // Admin/Staff Load: Fetch Verified Active Field Employees' Latest Known Locations & Presence
  app.get(['/api/workforce/locations', '/api/workforce/status', '/api/locations'], async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();

    try {
      const dbRecords = await dbManager.getWorkforceLocations();

      for (const [k, rec] of workforceState.entries()) {
        if ((rec.tenantId || DEFAULT_TENANT_ID) === tenantId) {
          workforceState.delete(k);
        }
      }
      dbRecords.forEach((rec) => {
        if (rec && rec.userId) {
          workforceState.set(wfMapKey(tenantId, rec.userId), { ...rec, tenantId });
        }
      });

      const scopedRecords = await filterWorkforceRecordsForActor(dbRecords, actor);

      res.json({
        success: true,
        count: scopedRecords.length,
        locations: scopedRecords,
        workforce: scopedRecords,
        users: scopedRecords
      });
    } catch (err: any) {
      const isUnavailable = err?.code === 'DB_UNAVAILABLE' || err?.statusCode === 503 || err?.name === 'DbConnectionError';
      if (isUnavailable) {
        console.warn('[Workforce Locations] MySQL unavailable (503):', err?.message || 'Disconnected');
      } else {
        console.error('[Workforce Locations] Error:', err);
      }
      const statusCode = isUnavailable ? 503 : 500;
      res.status(statusCode).json({
        success: false,
        code: isUnavailable ? 'DB_UNAVAILABLE' : 'SERVER_ERROR',
        error: scrubClientErrorMessage(err, 'Failed to fetch workforce locations from MySQL.', statusCode)
      });
    }
  });

  // Realtime Workforce Server-Sent Events (SSE) Stream
  app.get(['/api/workforce/stream', '/api/location/stream'], async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();

    const isSup = await isWorkforceSupervisorActor(actor);
    let initialList: WorkforceRecord[] = [];
    try {
      const dbRecords = await dbManager.getWorkforceLocations();
      for (const [k, rec] of workforceState.entries()) {
        if ((rec.tenantId || DEFAULT_TENANT_ID) === tenantId) {
          workforceState.delete(k);
        }
      }
      dbRecords.forEach((rec) => {
        if (rec && rec.userId) {
          workforceState.set(wfMapKey(tenantId, rec.userId), { ...rec, tenantId });
        }
      });
      initialList = await filterWorkforceRecordsForActor(dbRecords, actor);
    } catch {
      const tenantRecords = Array.from(workforceState.values()).filter((r) => (r.tenantId || DEFAULT_TENANT_ID) === tenantId);
      initialList = await filterWorkforceRecordsForActor(tenantRecords, actor);
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write('\n');

    res.write(`event: workforce.snapshot\ndata: ${JSON.stringify(initialList)}\n\n`);

    (res as any).__tenantId = tenantId;
    (res as any).__workforceActor = actor;
    (res as any).__workforceSupervisor = isSup;
    sseClients.add(res);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // Recent GPS coordinate history for an employee (Self or Admin/HR/Service Manager only)
  app.get('/api/workforce/history/:employeeId', async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;

    try {
      const targetId = String(req.params.employeeId || '').trim();
      if (!isSelfWorkforceTarget(actor, targetId)) {
        res.status(403).json({
          success: false,
          error: 'Access denied: You can only view your own workforce location history.'
        });
        return;
      }
      const limit = Number(req.query.limit || 50);
      const history = await dbManager.getWorkforceLocationHistory(targetId, limit);
      res.json({ success: true, count: history.length, history });
    } catch (err: any) {
      const isUnavailable = err?.code === 'DB_UNAVAILABLE' || err?.statusCode === 503 || err?.name === 'DbConnectionError';
      const statusCode = isUnavailable ? 503 : 500;
      res.status(statusCode).json({
        success: false,
        error: scrubClientErrorMessage(err, 'Failed to load workforce location history.', statusCode)
      });
    }
  });

  function pruneWorkforceStateAliases(tenantId: string, canonicalId: string, verified: { authUid?: string; email?: string; employeeCode?: string }) {
    const canonicalKey = wfMapKey(tenantId, canonicalId);
    const emailLower = (verified.email || '').trim().toLowerCase();
    const codeUpper = (verified.employeeCode || '').trim().toUpperCase();
    for (const [key, rec] of workforceState.entries()) {
      if ((rec.tenantId || DEFAULT_TENANT_ID) !== tenantId || key === canonicalKey) continue;
      const matchesAuth = verified.authUid && rec.userId === verified.authUid;
      const matchesEmail = emailLower && rec.email && rec.email.trim().toLowerCase() === emailLower;
      const matchesCode = codeUpper && rec.employeeCode && rec.employeeCode.trim().toUpperCase() === codeUpper;
      if (matchesAuth || matchesEmail || matchesCode) {
        workforceState.delete(key);
      }
    }
  }

  // Presence Heartbeat Endpoint: Field worker broadcasts heartbeat every 20 seconds
  app.post(['/api/presence/heartbeat', '/api/presence'], async (req, res) => {
    const actor = await authenticateStaffSession(req, res);
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();

    try {
      const { isSharingLocation } = req.body || {};

      // Strictly verify the authenticated user exists as an active eligible field worker in MySQL
      const verified = await dbManager.resolveVerifiedFieldStaff(actor.id, actor.email, actor.employeeId);
      if (!verified) {
        res.json({
          success: true,
          tracked: false,
          online: false,
          isOnline: false,
          message: 'Non-field staff account; field presence tracking skipped.'
        });
        return;
      }

      const targetId = verified.id;
      pruneWorkforceStateAliases(tenantId, targetId, verified);
      const existing = findExistingWorkforceRecord(targetId, verified.email, verified.employeeCode, tenantId);
      const timestamp = new Date().toISOString();

      const updated: WorkforceRecord = {
        tenantId,
        userId: targetId,
        employeeId: verified.id,
        employeeCode: verified.employeeCode || targetId,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        isFieldWorker: true,
        latitude: existing?.latitude,
        longitude: existing?.longitude,
        accuracy: existing?.accuracy,
        heading: existing?.heading,
        speed: existing?.speed,
        batteryLevel: existing?.batteryLevel,
        activity: existing?.activity,
        updatedAt: timestamp,
        lastSeenAt: timestamp,
        isOnline: true,
        isSharingLocation: typeof isSharingLocation === 'boolean' ? isSharingLocation : (existing?.isSharingLocation ?? false),
        signalState: 'live',
        secondsSinceSeen: 0,
        hasLocation: Boolean(existing?.hasLocation && typeof existing?.latitude === 'number' && typeof existing?.longitude === 'number'),
        status:
          existing?.hasLocation && typeof existing?.latitude === 'number' && typeof existing?.longitude === 'number'
            ? (existing.speed && existing.speed > 3 ? 'moving' : 'idle')
            : 'online'
      };

      workforceState.set(wfMapKey(tenantId, targetId), updated);

      await dbManager.saveWorkforceHeartbeat({
        userId: verified.id,
        employeeCode: verified.employeeCode,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        isSharingLocation: updated.isSharingLocation
      });

      persistWorkforceState();

      const presencePayload = {
        userId: targetId,
        employeeId: verified.id,
        employeeCode: updated.employeeCode,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        isFieldWorker: true,
        isOnline: true,
        lastSeenAt: timestamp,
        isSharingLocation: updated.isSharingLocation,
        signalState: 'live' as const,
        latitude: updated.latitude,
        longitude: updated.longitude,
        status: updated.status,
        speed: updated.speed,
        accuracy: updated.accuracy,
        batteryLevel: updated.batteryLevel,
        activity: updated.activity
      };
      await broadcastWorkforceEvent('presence.updated', presencePayload, tenantId);

      res.json({
        success: true,
        tracked: true,
        online: true,
        isOnline: true,
        userId: targetId,
        employeeId: verified.id,
        isSharingLocation: updated.isSharingLocation,
        timestamp,
        record: updated
      });
    } catch (err: any) {
      const isUnavailable = err?.code === 'DB_UNAVAILABLE' || err?.statusCode === 503 || err?.name === 'DbConnectionError';
      const statusCode = isUnavailable ? 503 : 500;
      console.error('[Heartbeat Error]:', err);
      res.status(statusCode).json({
        success: false,
        error: scrubClientErrorMessage(err, 'Error processing heartbeat', statusCode)
      });
    }
  });

  // Explicit Offline / Disconnect Endpoint: Called when employee pauses sharing or logs out
  app.post('/api/presence/offline', async (req, res) => {
    const actor = await authenticateStaffSession(req, res);
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();

    try {
      const targetId = actor.id;
      const verified = await dbManager.resolveVerifiedFieldStaff(targetId, actor.email, actor.employeeId).catch(() => null);
      const canonicalId = verified ? verified.id : targetId;
      const existing = findExistingWorkforceRecord(canonicalId, actor.email, actor.employeeId, tenantId);
      const timestamp = new Date().toISOString();

      if (existing) {
        existing.isOnline = false;
        existing.isSharingLocation = false;
        existing.status = 'offline';
        existing.signalState = 'offline';
        existing.lastSeenAt = timestamp;
        workforceState.set(wfMapKey(tenantId, existing.userId), existing);
        persistWorkforceState();
      }

      await dbManager.setWorkforceOffline(canonicalId, actor.email).catch((dbErr) => {
        console.warn('[Presence] MySQL setWorkforceOffline error:', dbErr);
      });

      const offlineTarget = existing || verified;
      if (offlineTarget) {
        await broadcastWorkforceEvent('presence.updated', {
          userId: canonicalId,
          employeeId: canonicalId,
          employeeCode: existing?.employeeCode || verified?.employeeCode || canonicalId,
          name: offlineTarget.name,
          email: offlineTarget.email,
          role: offlineTarget.role,
          isFieldWorker: true,
          isOnline: false,
          lastSeenAt: timestamp,
          isSharingLocation: false,
          signalState: 'offline',
          status: 'offline'
        }, tenantId);
      }

      res.json({ success: true, online: false, isOnline: false, message: 'User presence set to offline.' });
    } catch (err: any) {
      res.status(500).json({ success: false, error: scrubClientErrorMessage(err, 'Error updating offline presence', 500) });
    }
  });

  // Realtime Live Location Update Endpoint (Field Worker GPS -> Backend -> Pusher event 'location.updated')
  app.post(['/api/update-location', '/api/location/update', '/api/location'], async (req, res) => {
    const actor = await authenticateStaffSession(req, res, 'live_tracking');
    if (!actor) return;
    const tenantId = actor.tenantId || getCurrentTenantId();

    try {
      const {
        latitude,
        longitude,
        accuracy,
        heading,
        speed,
        timestamp,
        activity,
        batteryLevel
      } = req.body || {};

      const numLat = Number(latitude);
      const numLng = Number(longitude);
      if (
        latitude === null ||
        latitude === undefined ||
        longitude === null ||
        longitude === undefined ||
        !Number.isFinite(numLat) ||
        !Number.isFinite(numLng) ||
        numLat < -90 ||
        numLat > 90 ||
        numLng < -180 ||
        numLng > 180
      ) {
        res.status(400).json({
          success: false,
          error: 'Invalid or missing location coordinates (latitude [-90..90], longitude [-180..180]).'
        });
        return;
      }

      const verified = await dbManager.resolveVerifiedFieldStaff(actor.id, actor.email, actor.employeeId);
      if (!verified) {
        res.status(403).json({
          success: false,
          error: 'Only active verified field personnel can submit GPS coordinates.'
        });
        return;
      }

      pruneWorkforceStateAliases(tenantId, verified.id, verified);

      const nowIso = timestamp || new Date().toISOString();
      const numSpeed = speed !== undefined && Number.isFinite(Number(speed)) ? Number(speed) : undefined;
      const numAccuracy = accuracy !== undefined && Number.isFinite(Number(accuracy)) ? Number(accuracy) : undefined;
      const numHeading = heading !== undefined && Number.isFinite(Number(heading)) ? Number(heading) : undefined;
      const numBattery = batteryLevel !== undefined && Number.isFinite(Number(batteryLevel)) ? Number(batteryLevel) : undefined;
      const isMoving = numSpeed !== undefined && numSpeed > 3;

      const payload = {
        userId: verified.id,
        employeeId: verified.id,
        employeeCode: verified.employeeCode || verified.id,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        isFieldWorker: true,
        isSharingLocation: true,
        signalState: 'live' as const,
        status: (isMoving ? 'moving' : 'idle') as 'moving' | 'idle',
        latitude: numLat,
        longitude: numLng,
        accuracy: numAccuracy,
        heading: numHeading,
        speed: numSpeed,
        timestamp: nowIso,
        activity: activity ? String(activity) : isMoving ? 'In Transit / Moving' : 'On Site / Active',
        batteryLevel: numBattery
      };

      const existing = findExistingWorkforceRecord(verified.id, verified.email, verified.employeeCode, tenantId);
      const updatedRecord: WorkforceRecord = {
        tenantId,
        userId: verified.id,
        employeeId: verified.id,
        employeeCode: verified.employeeCode || verified.id,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        isFieldWorker: true,
        latitude: numLat,
        longitude: numLng,
        accuracy: numAccuracy,
        heading: numHeading,
        speed: numSpeed,
        batteryLevel: numBattery ?? existing?.batteryLevel,
        activity: payload.activity,
        updatedAt: nowIso,
        lastSeenAt: nowIso,
        isOnline: true,
        isSharingLocation: true,
        signalState: 'live',
        secondsSinceSeen: 0,
        hasLocation: true,
        status: isMoving ? 'moving' : 'idle'
      };

      workforceState.set(wfMapKey(tenantId, verified.id), updatedRecord);
      persistWorkforceState();

      await dbManager.saveWorkforceLocation({
        userId: verified.id,
        employeeCode: verified.employeeCode,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        latitude: numLat,
        longitude: numLng,
        accuracy: numAccuracy,
        heading: numHeading,
        speed: numSpeed,
        batteryLevel: numBattery,
        activity: payload.activity
      });

      await broadcastWorkforceEvent('location.updated', payload, tenantId);

      res.json({
        success: true,
        broadcasted: true,
        payload
      });
    } catch (err: any) {
      const isUnavailable = err?.code === 'DB_UNAVAILABLE' || err?.statusCode === 503 || err?.name === 'DbConnectionError';
      const statusCode = isUnavailable ? 503 : 500;
      console.error('[Location Update] Error:', err);
      res.status(statusCode).json({
        success: false,
        error: scrubClientErrorMessage(err, 'Error processing location update', statusCode)
      });
    }
  });

  // Gemini Generative Language Proxy Endpoint (Authenticated Staff/Admin Only)
  app.post(['/api/gemini', '/api/gemini.php'], async (req, res) => {
    try {
      const actor = await authenticateStaffSession(req, res);
      if (!actor) return;

      const { prompt, systemInstruction, model } = req.body || {};

      if (!prompt || typeof prompt !== 'string') {
        res.status(400).json({ error: 'Missing "prompt" string in request payload.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured.',
          help: 'Set GEMINI_API_KEY in your environment variables to enable AI assistance.'
        });
        return;
      }

      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: model || 'gemini-2.5-flash',
        contents: prompt,
        config: {
          systemInstruction: systemInstruction || 'You are an expert Solar EPC and CRM AI assistant.'
        }
      });

      const text = response.text || '';
      res.json({
        candidates: [
          {
            content: {
              parts: [{ text }]
            }
          }
        ],
        text
      });
    } catch (err: any) {
      console.error('Gemini API Error:', err);
      res.status(500).json({
        error: scrubClientErrorMessage(err, 'Error generating content with Gemini API', 500)
      });
    }
  });

  // Helper to verify authenticated Admin/HR session for direct /api/admin/* endpoints
  const verifyAdminOrHrSession = async (req: express.Request, res: express.Response): Promise<any | null> => {
    if (!assertActiveTenantSubscription(req as RequestWithTenant, res)) return null;
    const expectedTenantId = (req as RequestWithTenant).portalContext?.tenantId || DEFAULT_TENANT_ID;

    const token = extractSessionToken(req);
    if (!token || isTokenRevoked(token)) {
      res.status(401).json({ success: false, message: 'Authentication required. Please log in.' });
      return null;
    }
    if (!isOpaqueSessionToken(token)) {
      const preJwt = verifyToken(token);
      if (preJwt.valid && (preJwt.payload?.scope === 'SAAS_OWNER' || (preJwt.payload?.tenantId && preJwt.payload.tenantId !== expectedTenantId))) {
        res.status(403).json({ success: false, code: 'TENANT_MISMATCH', message: 'Cross-tenant or non-tenant session token rejected.' });
        return null;
      }
    }
    let user: any = null;
    const pool = dbManager.getPool();
    if (pool) {
      if (await authService.isTokenRevokedInDb(pool, token).catch(() => false)) {
        res.status(401).json({ success: false, message: 'Session has been revoked. Please log in.' });
        return null;
      }
      const val = await authService.validateSession(pool, token, expectedTenantId).catch(() => ({ valid: false, user: null, reason: undefined }));
      if (val.valid && val.user) user = val.user;
      else if (val.reason === 'TENANT_MISMATCH') {
        res.status(403).json({ success: false, code: 'TENANT_MISMATCH', message: 'Session belongs to another tenant workspace.' });
        return null;
      } else if (val.reason === 'DISABLED') {
        res.status(403).json({ success: false, message: 'Account has been disabled.' });
        return null;
      } else if (val.reason === 'EXPIRED' || isOpaqueSessionToken(token)) {
        res.status(401).json({ success: false, message: 'Invalid or expired session.' });
        return null;
      }
    }
    if (!user) {
      const jwtVal = verifyToken(token);
      if (jwtVal.valid && jwtVal.payload) {
        if (pool && (await authService.isJwtIssuedBeforePasswordChange(pool, jwtVal.payload).catch(() => false))) {
          res.status(401).json({ success: false, message: 'Session invalidated after password change. Please log in.' });
          return null;
        }
        user = await dbManager.findUserByIdOrEmail(jwtVal.payload.sub || jwtVal.payload.email).catch(() => null);
      }
    }
    if (!user) {
      res.status(401).json({ success: false, message: 'Invalid or expired session.' });
      return null;
    }
    if (isAccountDisabled(user.status)) {
      res.status(403).json({ success: false, message: 'Account has been disabled.' });
      return null;
    }
    if (!['Admin', 'Super Admin', 'HR Manager'].includes(user.role)) {
      res.status(403).json({ success: false, message: 'Access denied: Administrative or HR Manager role required.' });
      return null;
    }
    return { ...user, tenantId: expectedTenantId };
  };

  // Admin Authentication Status (Authenticated Admin/HR Only)
  app.get('/api/admin/auth-status', async (req, res) => {
    const actor = await verifyAdminOrHrSession(req, res);
    if (!actor) return;
    res.json({
      configured: true,
      auth: 'local_erp'
    });
  });

  const isTopAdminRole = (role: unknown): boolean =>
    ['ADMIN', 'SUPER ADMIN'].includes(String(role || '').trim().toUpperCase());

  // Create Employee Login Account endpoint (Persisted to MySQL solar_users and solar_employee)
  app.post(['/api/admin/create-employee-account', '/api/admin/create-user'], enforceTenantUserLimit as any, async (req, res) => {
    try {
      const actor = await verifyAdminOrHrSession(req, res);
      if (!actor) return;

      const { id, email, password, displayName, systemRole, employeeCode, phone, department, designation, isFieldWorker, is_field_worker } = req.body || {};

      if (!email || typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ success: false, message: 'A valid email address is required.' });
        return;
      }

      if (!password || typeof password !== 'string' || password.length < 6) {
        res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
        return;
      }

      const cleanEmail = email.trim().toLowerCase();
      const cleanName = (displayName || cleanEmail.split('@')[0] || 'Solar Employee').trim();
      const cleanRole = systemRole || 'Site Survey Engineer';
      const cleanCode = employeeCode ? String(employeeCode).trim() : `EMP-${Math.floor(100 + Math.random() * 900)}`;
      const uid = (id && typeof id === 'string' && id.trim())
        ? id.trim()
        : `usr-${employeeCode ? String(employeeCode).toLowerCase().replace(/[^a-z0-9_-]/g, '') : Date.now()}`;

      if (!isTopAdminRole(actor.role) && isTopAdminRole(cleanRole)) {
        res.status(403).json({
          success: false,
          message: 'Access denied: Only Administrators can provision Admin or Super Admin accounts.'
        });
        return;
      }
      if (!isTopAdminRole(actor.role)) {
        const existingTarget = (await dbManager.findUserByIdOrEmail(uid).catch(() => null))
          || (await dbManager.findUserByIdOrEmail(cleanEmail).catch(() => null));
        if (existingTarget && isTopAdminRole(existingTarget.role)) {
          res.status(403).json({
            success: false,
            message: 'Access denied: Only Administrators can modify or overwrite Administrator accounts.'
          });
          return;
        }
      }

      const rawFw = isFieldWorker !== undefined ? isFieldWorker : is_field_worker;
      const resolvedFieldWorker = rawFw !== undefined ? Boolean(rawFw === true || rawFw === 1 || rawFw === 'true' || rawFw === '1') : undefined;

      // Save user record to MySQL with bcrypt password hashing
      const savedUser = await dbManager.saveUser({
        id: uid,
        name: cleanName,
        email: cleanEmail,
        password: password.trim(),
        role: cleanRole,
        employee_id: cleanCode,
        phone: phone || '',
        department: department || 'Operations',
        designation: designation || cleanRole,
        ...(resolvedFieldWorker !== undefined ? { isFieldWorker: resolvedFieldWorker } : {}),
        status: 'ACTIVE'
      }, { actor });

      // Save corresponding employee record to MySQL
      await dbManager.saveEmployee({
        id: savedUser.id || uid,
        authUid: savedUser.id || uid,
        employee_code: cleanCode,
        employeeCode: cleanCode,
        name: cleanName,
        email: cleanEmail,
        phone: phone || '',
        department: department || 'Operations',
        designation: designation || cleanRole,
        system_role: cleanRole,
        systemRole: cleanRole,
        ...(resolvedFieldWorker !== undefined ? { isFieldWorker: resolvedFieldWorker } : {}),
        login_enabled: 1,
        loginEnabled: true,
        account_status: 'ACTIVE',
        status: 'ACTIVE'
      }, actor);

      res.status(201).json({
        success: true,
        uid: savedUser.id || uid,
        message: 'Account provisioned and securely saved to MySQL.'
      });
    } catch (err: any) {
      console.error('[Create Employee Account Error]:', err?.message || err);
      const status = typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 400;
      res.status(status).json({
        success: false,
        message: scrubClientErrorMessage(err, 'Failed to create user account.', status)
      });
    }
  });

  // Update Employee Login Account endpoint (Persisted to MySQL)
  app.post(['/api/admin/update-employee-account', '/api/admin/update-user'], async (req, res) => {
    try {
      const actor = await verifyAdminOrHrSession(req, res);
      if (!actor) return;

      const { uid, password, disabled, name, displayName, systemRole, role, phone, department, designation, employeeCode, isFieldWorker, is_field_worker } = req.body || {};

      if (!uid || typeof uid !== 'string') {
        res.status(400).json({ success: false, message: 'Employee Auth UID is required.' });
        return;
      }

      if (!isTopAdminRole(actor.role)) {
        if (isTopAdminRole(systemRole || role)) {
          res.status(403).json({
            success: false,
            message: 'Access denied: Only Administrators can assign Admin or Super Admin privileges.'
          });
          return;
        }
        const existingTarget = await dbManager.findUserByIdOrEmail(uid).catch(() => null);
        if (existingTarget && isTopAdminRole(existingTarget.role)) {
          res.status(403).json({
            success: false,
            message: 'Access denied: Only Administrators can modify or reset Administrator accounts.'
          });
          return;
        }
      }

      const statusValue = typeof disabled === 'boolean' ? (disabled ? 'DISABLED' : 'ACTIVE') : undefined;
      const rawFw = isFieldWorker !== undefined ? isFieldWorker : is_field_worker;

      const userUpdates: any = { id: uid };
      if (name || displayName) userUpdates.name = (displayName || name).trim();
      if (systemRole || role) userUpdates.role = systemRole || role;
      if (phone) userUpdates.phone = phone.trim();
      if (department) userUpdates.department = department.trim();
      if (designation) userUpdates.designation = designation.trim();
      if (employeeCode) userUpdates.employee_id = employeeCode.trim();
      if (statusValue) userUpdates.status = statusValue;
      if (rawFw !== undefined) {
        userUpdates.isFieldWorker = Boolean(rawFw === true || rawFw === 1 || rawFw === 'true' || rawFw === '1');
      }

      await dbManager.saveUser(userUpdates, { updateOnly: true, actor });

      // Update password only after saveUser verifies target existence & authorization
      if (password && typeof password === 'string' && password.trim().length >= 6) {
        await dbManager.updateUserPassword(uid, password.trim());
      }

      res.json({
        success: true,
        uid,
        message: 'Account updated successfully in MySQL.'
      });
    } catch (err: any) {
      console.error('[Update Employee Account Error]:', err?.message || err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
      res.status(status).json({
        success: false,
        message: scrubClientErrorMessage(err, 'Failed to update employee account.', status)
      });
    }
  });

  // Explicit 404 handler for unknown API routes (registered after all API routes, before static/SPA)
  // Ensures any unmatched /api or /api/* (or stripped /auth/*, /accounting/*) requests return a genuine JSON error response, never index.html
  app.all(['/api', '/api/*', '/auth', '/auth/*', '/accounting', '/accounting/*'], (req, res) => {
    res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      error: req.originalUrl.includes('/accounting') ? 'Accounting API endpoint not found' : 'API endpoint not found',
      path: req.originalUrl,
      method: req.method
    });
  });

  // Global JSON error handler for API/Auth routes (handles malformed JSON, payload-too-large, DB unavailability, and unexpected errors without HTML 500s)
  const jsonApiErrorHandler: express.ErrorRequestHandler = (err: any, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    const reqUrl = String(req.originalUrl || req.url || '');
    const isApiLike =
      reqUrl.startsWith('/api') ||
      reqUrl.startsWith('/auth') ||
      reqUrl.startsWith('/accounting') ||
      String(req.headers.accept || '').includes('application/json');

    if (!isApiLike) {
      return next(err);
    }

    const requestId = (req as any).requestId || String(res.getHeader('X-Request-Id') || '');
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({
        success: false,
        code: 'INVALID_JSON',
        ...(requestId ? { requestId } : {}),
        error: 'Invalid JSON request payload.',
        message: 'Invalid JSON request payload.'
      });
      return;
    }
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      res.status(413).json({
        success: false,
        code: 'PAYLOAD_TOO_LARGE',
        ...(requestId ? { requestId } : {}),
        error: 'Request payload exceeds maximum allowed size.',
        message: 'Request payload exceeds maximum allowed size.'
      });
      return;
    }

    const errCode = String(err?.code || '').toUpperCase();
    const isUnavailable =
      errCode === 'DB_UNAVAILABLE' ||
      err?.statusCode === 503 ||
      err?.name === 'DbConnectionError' ||
      ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(errCode);

    const statusCode = isUnavailable
      ? 503
      : (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : (typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500));

    const safeMessage = isUnavailable
      ? 'Database service is temporarily unavailable. Please retry shortly.'
      : scrubClientErrorMessage(err, 'Internal server error while processing request.', statusCode);

    console.error(`[Express JSON Error][reqId=${requestId || 'n/a'}] ${req.method} ${reqUrl} -> ${statusCode}:`, err?.message || err);
    res.status(statusCode).json({
      success: false,
      code: isUnavailable ? 'DB_UNAVAILABLE' : (err?.code || 'SERVER_ERROR'),
      ...(requestId ? { requestId } : {}),
      error: safeMessage,
      message: safeMessage
    });
  };

  app.use(jsonApiErrorHandler);

  const currentDirPath = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
  const isProduction = process.env.NODE_ENV === 'production' || currentDirPath.includes('dist');

  // Vite middleware for development vs static & SPA fallback for production
  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(httpServer ? { hmr: { server: httpServer } } : {}),
        ...(process.env.DISABLE_HMR === 'true' ? { watch: null } : {})
      },
      appType: 'custom'
    });
    app.use(vite.middlewares);

    // Development SPA history fallback for all frontend routes (e.g. /customers, /projects, /hrms)
    app.get('*', async (req, res, next) => {
      // Pass through internal Vite/asset URLs
      if (req.originalUrl.startsWith('/@') || req.originalUrl.startsWith('/node_modules')) {
        return next();
      }

      // If the request targets a missing asset with an extension, return a clean 404 instead of index.html
      const ext = path.extname(req.path);
      if (ext && ext !== '.html') {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }

      try {
        const url = req.originalUrl;
        const indexHtmlPath = path.resolve(process.cwd(), 'index.html');
        let template = await fs.promises.readFile(indexHtmlPath, 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });

    // 404 for unhandled non-GET requests
    app.use((_req, res) => {
      res.status(404).type('text/plain').send('Not Found');
    });
  } else {
    // Determine the production dist path checking compiled dist directories first
    const candidates = [
      ...(currentDirPath.endsWith(`${path.sep}dist`) || currentDirPath.endsWith('/dist') ? [currentDirPath] : []),
      path.resolve(process.cwd(), 'dist'),
      path.resolve(process.cwd(), 'applet', 'dist'),
      path.resolve(currentDirPath, 'dist'),
      path.resolve(currentDirPath, '..', 'dist'),
      '/app/applet/dist'
    ];
    let distPath = path.resolve(process.cwd(), 'dist');
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, 'index.html'))) {
        distPath = c;
        break;
      }
    }
    console.log(`[Production Server] Serving dist from: ${distPath}`);

    // Block static access to server bundles, source maps, PHP scripts, SQL dumps, dotfiles, credential docs, or logs inside dist/
    app.use((req, res, next) => {
      const cleanReqPath = (req.path || '').toLowerCase();
      if (
        cleanReqPath.startsWith('/api/') ||
        cleanReqPath === '/api' ||
        cleanReqPath.startsWith('/server.') ||
        cleanReqPath === '/credentials.txt' ||
        cleanReqPath.endsWith('/credentials.txt') ||
        /\/\./.test(cleanReqPath) ||
        /\.(sql|php|cjs|map|ts|md|bak|log|env|ini|sh)$/i.test(cleanReqPath)
      ) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
      next();
    });

    // Serve static assets from dist/ with proper caching
    app.use(express.static(distPath, {
      maxAge: '1y',
      immutable: true,
      index: false
    }));

    // Explicit mount for /assets to prevent any route collision
    const assetsDir = path.join(distPath, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, {
        maxAge: '1y',
        immutable: true
      }));
    }

    // Production SPA history fallback for all frontend routes on direct navigation & refresh
    app.get('*', (req, res) => {
      // If the request has a static asset extension (e.g. .css, .js, .png, .map), return clean 404
      const ext = path.extname(req.path);
      if (ext && ext !== '.html') {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }

      const indexHtmlFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtmlFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexHtmlFile);
      } else {
        res.status(404).type('text/plain').send('Production build not found. Please run npm run build.');
      }
    });

    // 404 for unhandled non-GET requests
    app.use((_req, res) => {
      res.status(404).type('text/plain').send('Not Found');
    });
  }

  // Final safety error handler so no unhandled error ever emits Express default HTML 500 on API/JSON requests
  app.use(jsonApiErrorHandler);

  // Automatic subscription expiry & grace-period notification scheduler (runs once shortly after boot, then every 6 hours)
  if (!expirySchedulerStarted) {
    expirySchedulerStarted = true;
    const runScanSafe = () => {
      saasService.runExpiryNotificationScan().catch((err) => {
        console.warn('[SaaS Expiry Scheduler] Scan notice:', err?.message || err);
      });
    };
    const bootTimer = setTimeout(runScanSafe, 15_000);
    if (typeof bootTimer.unref === 'function') bootTimer.unref();
    const intervalTimer = setInterval(runScanSafe, 6 * 60 * 60 * 1000);
    if (typeof intervalTimer.unref === 'function') intervalTimer.unref();
  }

  return app;
}

let processHandlersRegistered = false;
function registerProcessHandlers(httpServer?: http.Server) {
  if (processHandlersRegistered) return;
  processHandlersRegistered = true;

  process.on('unhandledRejection', (reason: any) => {
    console.error('[Process UnhandledRejection]', reason?.code || '', reason?.message || reason);
  });

  process.on('uncaughtException', (err: any) => {
    console.error('[Process UncaughtException]', err?.code || '', err?.message || err);
  });

  const gracefulShutdown = async (signal: string) => {
    console.log(`[Server] Received ${signal}, shutting down cleanly...`);
    try {
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } catch {}
    await dbManager.close().catch(() => {});
    process.exit(0);
  };

  process.once('SIGTERM', () => { void gracefulShutdown('SIGTERM'); });
  process.once('SIGINT', () => { void gracefulShutdown('SIGINT'); });
}

async function startServer() {
  const httpServer = http.createServer();
  registerProcessHandlers(httpServer);
  const app = await createServerApp(httpServer);
  httpServer.on('request', app);
  const parsedPort = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (NODE_ENV=${process.env.NODE_ENV || 'development'})`);
  });
  return httpServer;
}

export { createServerApp, startServer };

// If executed directly as a standalone script (e.g., node dist/server.cjs)
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  startServer();
}
