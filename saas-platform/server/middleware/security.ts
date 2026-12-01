import { Request, Response, NextFunction } from 'express';
import { controlDb } from '../db/controlPool';
import { generateId, timingSafeEqualStr } from '../utils/crypto';

// Sliding-window rate limiter per IP + bucket
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(bucket: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const existing = rateBuckets.get(key);

    if (!existing || now > existing.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retrySec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: `Too many requests. Please retry in ${retrySec} seconds.`
      });
    }
    return next();
  };
}

// Validate Origin / Referer matches Host on cross-origin browser mutations and validate session CSRF token
export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }

  // Exemptions verified via dedicated cryptographic signatures
  if (req.path.startsWith('/webhooks/') || req.path.startsWith('/internal/')) {
    return next();
  }

  // Pre-auth bootstrap & login endpoints verify Origin/Referer consistency if browser-originated
  const origin = req.headers.origin;
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const directHost = String(req.headers.host || '').trim();
  if (origin && (rawHost || directHost)) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const allowedHosts = new Set<string>(
        [rawHost.toLowerCase(), directHost.toLowerCase()].filter(Boolean)
      );
      if (process.env.SAAS_BASE_URL) {
        try {
          allowedHosts.add(new URL(process.env.SAAS_BASE_URL).host.toLowerCase());
        } catch {}
      }
      if (!allowedHosts.has(originHost) && process.env.ALLOW_CROSS_ORIGIN_SAAS !== 'true') {
        return res.status(403).json({
          success: false,
          code: 'CSRF_ORIGIN_MISMATCH',
          message: 'Request origin is not authorized for this control plane.'
        });
      }
    } catch {
      return res.status(403).json({ success: false, code: 'INVALID_ORIGIN', message: 'Invalid Origin header.' });
    }
  }

  const session = (req as any).saasSession;
  if (session && session.csrfToken) {
    const headerToken = String(req.headers['x-csrf-token'] || '');
    if (!headerToken || !timingSafeEqualStr(headerToken, session.csrfToken)) {
      return res.status(403).json({
        success: false,
        code: 'CSRF_TOKEN_INVALID',
        message: 'Invalid or missing CSRF token. Refresh the console session and try again.'
      });
    }
  }

  return next();
}

export async function writeAuditLog(params: {
  actorAdminId?: string | null;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  orgId?: string | null;
  ipAddress?: string;
  summary: string;
  details?: any;
}): Promise<void> {
  try {
    if (!controlDb.isConnected()) return;
    await controlDb.query(
      `INSERT INTO \`saas_audit_logs\` (
        \`id\`, \`actor_admin_id\`, \`actor_email\`, \`actor_role\`,
        \`action\`, \`target_type\`, \`target_id\`, \`org_id\`, \`ip_address\`, \`summary\`, \`details_json\`
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generateId('aud'),
        params.actorAdminId || null,
        params.actorEmail || 'system',
        params.actorRole || 'SYSTEM',
        params.action,
        params.targetType || '',
        params.targetId || '',
        params.orgId || null,
        params.ipAddress || null,
        params.summary,
        params.details ? JSON.stringify(params.details) : null
      ]
    );
  } catch (err: any) {
    console.warn('[SaaS Audit] Failed to write audit log:', err?.message || err);
  }
}

export function cleanSlug(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function safeSqlIdent(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 60);
}
