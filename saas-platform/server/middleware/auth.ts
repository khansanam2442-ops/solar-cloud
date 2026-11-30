import { Request, Response, NextFunction } from 'express';
import { controlDb } from '../db/controlPool';
import { generateSecureToken } from '../utils/crypto';

export const SAAS_COOKIE_NAME = 'solar_saas_session';
export const SAAS_COOKIE_LAX = 'solar_saas_session_lax';

export interface SaasAdminPrincipal {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  permissions: string[];
  status: string;
}

export interface SaasSessionContext {
  id: string;
  adminId: string;
  csrfToken: string;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure || req.protocol === 'https') return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (proto.includes('https')) return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  return false;
}

export function setSaasSessionCookies(res: Response, req: Request, sessionId: string): void {
  const isHttps = isHttpsRequest(req);
  const maxAge = 7 * 24 * 60 * 60 * 1000;

  if (isHttps) {
    res.cookie(SAAS_COOKIE_NAME, sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge,
      partitioned: true
    } as any);
    res.cookie(SAAS_COOKIE_LAX, sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge
    });
  } else {
    res.cookie(SAAS_COOKIE_NAME, sessionId, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge
    });
  }
}

export function clearSaasSessionCookies(res: Response, req: Request): void {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(SAAS_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
    ...(isHttps ? { partitioned: true } : {})
  } as any);
  res.clearCookie(SAAS_COOKIE_LAX, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/'
  });
}

export function extractSaasSessionToken(req: Request): string | null {
  if (req.cookies?.[SAAS_COOKIE_NAME]) return String(req.cookies[SAAS_COOKIE_NAME]).trim();
  if (req.cookies?.[SAAS_COOKIE_LAX]) return String(req.cookies[SAAS_COOKIE_LAX]).trim();
  if (req.headers.cookie) {
    const m = req.headers.cookie.match(/(?:^|;\s*)solar_saas_session(?:_lax)?=([^;]+)/);
    if (m?.[1]) return decodeURIComponent(m[1].trim());
  }
  return null;
}

export async function createSaasSession(params: {
  adminId: string;
  email: string;
  roleId: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<{ sessionId: string; csrfToken: string }> {
  const sessionId = generateSecureToken(32);
  const csrfToken = generateSecureToken(24);
  const pool = controlDb.getPool();
  await pool.query(
    `INSERT INTO \`saas_sessions\` (\`id\`, \`admin_id\`, \`email\`, \`role_id\`, \`csrf_token\`, \`ip_address\`, \`user_agent\`, \`expires_at\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))`,
    [sessionId, params.adminId, params.email, params.roleId, csrfToken, params.ipAddress || null, params.userAgent || null]
  );
  return { sessionId, csrfToken };
}

export async function destroySaasSession(sessionId: string): Promise<void> {
  if (!sessionId || !controlDb.isConnected()) return;
  await controlDb.query('DELETE FROM `saas_sessions` WHERE `id` = ?', [sessionId]).catch(() => {});
}

export async function resolveSaasSessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = extractSaasSessionToken(req);
    if (!token || !controlDb.isConnected()) {
      return next();
    }
    const rows = await controlDb.query<any>(
      `SELECT s.id AS sess_id, s.admin_id, s.csrf_token,
              UNIX_TIMESTAMP(s.expires_at) AS expires_unix, UNIX_TIMESTAMP(NOW()) AS now_unix,
              a.name, a.email, a.role_id, a.status,
              r.name AS role_name, r.permissions_json
       FROM \`saas_sessions\` s
       INNER JOIN \`saas_admins\` a ON a.id = s.admin_id
       INNER JOIN \`saas_roles\` r ON r.id = a.role_id
       WHERE s.id = ? LIMIT 1`,
      [token]
    );
    if (rows.length === 0) return next();

    const row = rows[0];
    if (Number(row.now_unix) > Number(row.expires_unix)) {
      await destroySaasSession(token);
      return next();
    }
    if (row.status !== 'ACTIVE') return next();

    let permissions: string[] = [];
    try {
      permissions = JSON.parse(row.permissions_json || '[]');
    } catch {}

    await controlDb.query('UPDATE `saas_sessions` SET `last_active_at` = NOW() WHERE `id` = ?', [token]).catch(() => {});

    (req as any).saasAdmin = {
      id: row.admin_id,
      name: row.name,
      email: row.email,
      roleId: row.role_id,
      roleName: row.role_name,
      permissions,
      status: row.status
    } satisfies SaasAdminPrincipal;

    (req as any).saasSession = {
      id: row.sess_id,
      adminId: row.admin_id,
      csrfToken: row.csrf_token
    } satisfies SaasSessionContext;
  } catch (err: any) {
    console.warn('[SaaS Auth Middleware]', err?.message || err);
  }
  return next();
}

export function requireSaasAuth(req: Request, res: Response, next: NextFunction) {
  const admin = (req as any).saasAdmin as SaasAdminPrincipal | undefined;
  if (!admin) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Super Admin authentication required.'
    });
  }
  return next();
}

export function hasSaasPermission(admin: SaasAdminPrincipal | undefined, perm: string): boolean {
  if (!admin) return false;
  if (admin.permissions.includes('*') || admin.roleName === 'Super Admin') return true;
  if (admin.permissions.includes(perm)) return true;
  const domain = perm.split('.')[0];
  return admin.permissions.includes(`${domain}.*`);
}

export function requireSaasPermission(perm: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const admin = (req as any).saasAdmin as SaasAdminPrincipal | undefined;
    if (!admin) {
      return res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Authentication required.' });
    }
    if (!hasSaasPermission(admin, perm)) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: `Access denied: Missing required permission "${perm}".`
      });
    }
    return next();
  };
}
