import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { controlDb } from '../db/controlPool';
import {
  clearSaasSessionCookies,
  createSaasSession,
  destroySaasSession,
  requireSaasAuth,
  requireSaasPermission,
  SaasAdminPrincipal,
  setSaasSessionCookies
} from '../middleware/auth';
import { rateLimit, writeAuditLog } from '../middleware/security';
import { generateId } from '../utils/crypto';

export const authAndAdminRouter = Router();

authAndAdminRouter.get('/auth/bootstrap-status', async (_req: Request, res: Response) => {
  const dbConnected = controlDb.isConnected();
  if (!dbConnected) {
    return res.json({
      success: true,
      dbConnected: false,
      dbStatus: controlDb.getStatus(),
      needsBootstrap: false
    });
  }
  const rows = await controlDb.query<any>('SELECT COUNT(*) AS cnt FROM `saas_admins`');
  const count = Number(rows?.[0]?.cnt || 0);
  return res.json({
    success: true,
    dbConnected: true,
    dbStatus: controlDb.getStatus(),
    needsBootstrap: count === 0
  });
});

authAndAdminRouter.post(
  '/auth/bootstrap',
  rateLimit('auth-bootstrap', 10, 60_000),
  async (req: Request, res: Response) => {
    try {
      const cntRows = await controlDb.query<any>('SELECT COUNT(*) AS cnt FROM `saas_admins`');
      if (Number(cntRows?.[0]?.cnt || 0) > 0) {
        return res.status(409).json({
          success: false,
          code: 'BOOTSTRAP_LOCKED',
          message: 'Super Admin already exists. Please sign in.'
        });
      }

      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!name || !email || !email.includes('@')) {
        return res.status(400).json({ success: false, message: 'Valid full name and email address are required.' });
      }
      if (password.length < 8) {
        return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long.' });
      }

      const adminId = generateId('adm');
      const passwordHash = await bcrypt.hash(password, 12);

      await controlDb.query(
        `INSERT INTO \`saas_admins\` (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`role_id\`, \`status\`)
         VALUES (?, ?, ?, ?, 'role-super-admin', 'ACTIVE')`,
        [adminId, name, email, passwordHash]
      );

      const { sessionId, csrfToken } = await createSaasSession({
        adminId,
        email,
        roleId: 'role-super-admin',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']
      });
      setSaasSessionCookies(res, req, sessionId);

      await writeAuditLog({
        actorAdminId: adminId,
        actorEmail: email,
        actorRole: 'Super Admin',
        action: 'SAAS_SUPER_ADMIN_BOOTSTRAPPED',
        targetType: 'SAAS_ADMIN',
        targetId: adminId,
        ipAddress: req.ip,
        summary: `Initial Platform Super Admin ${email} initialized`
      });

      return res.status(201).json({
        success: true,
        csrfToken,
        admin: {
          id: adminId,
          name,
          email,
          roleId: 'role-super-admin',
          roleName: 'Super Admin',
          permissions: ['*'],
          status: 'ACTIVE'
        }
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        success: false,
        message: err?.message || 'Bootstrap failed'
      });
    }
  }
);

authAndAdminRouter.post(
  '/auth/login',
  rateLimit('auth-login', 20, 5 * 60_000),
  async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!email || !password) {
        return res.status(400).json({ success: false, message: 'Email and password are required.' });
      }

      const rows = await controlDb.query<any>(
        `SELECT a.*, r.name AS role_name, r.permissions_json
         FROM \`saas_admins\` a
         INNER JOIN \`saas_roles\` r ON r.id = a.role_id
         WHERE LOWER(a.email) = ? LIMIT 1`,
        [email]
      );

      if (rows.length === 0) {
        return res.status(401).json({ success: false, message: 'Invalid email or password.' });
      }

      const admin = rows[0];
      if (admin.status === 'LOCKED') {
        return res.status(423).json({
          success: false,
          message: 'Account locked due to multiple failed sign-in attempts. Contact another Super Admin.'
        });
      }
      if (admin.status !== 'ACTIVE') {
        return res.status(403).json({
          success: false,
          message: `Administrator account is ${String(admin.status).toLowerCase()}.`
        });
      }

      const valid = await bcrypt.compare(password, admin.password_hash);
      if (!valid) {
        const nextFailed = Number(admin.failed_attempts || 0) + 1;
        const nextStatus = nextFailed >= 5 ? 'LOCKED' : admin.status;
        await controlDb.query(
          'UPDATE `saas_admins` SET `failed_attempts` = ?, `status` = ? WHERE `id` = ?',
          [nextFailed, nextStatus, admin.id]
        );
        return res.status(401).json({
          success: false,
          message: nextStatus === 'LOCKED'
            ? 'Account locked after 5 failed attempts.'
            : 'Invalid email or password.'
        });
      }

      await controlDb.query(
        'UPDATE `saas_admins` SET `failed_attempts` = 0, `last_login_at` = NOW(), `last_login_ip` = ? WHERE `id` = ?',
        [req.ip || null, admin.id]
      );

      const { sessionId, csrfToken } = await createSaasSession({
        adminId: admin.id,
        email: admin.email,
        roleId: admin.role_id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']
      });
      setSaasSessionCookies(res, req, sessionId);

      let permissions: string[] = [];
      try {
        permissions = JSON.parse(admin.permissions_json || '[]');
      } catch {}

      await writeAuditLog({
        actorAdminId: admin.id,
        actorEmail: admin.email,
        actorRole: admin.role_name,
        action: 'SAAS_ADMIN_LOGIN',
        targetType: 'SAAS_ADMIN',
        targetId: admin.id,
        ipAddress: req.ip,
        summary: `SaaS administrator ${admin.email} signed in`
      });

      return res.json({
        success: true,
        csrfToken,
        admin: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
          roleId: admin.role_id,
          roleName: admin.role_name,
          permissions,
          status: admin.status
        }
      });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        success: false,
        message: err?.message || 'Sign in failed'
      });
    }
  }
);

authAndAdminRouter.get('/auth/me', requireSaasAuth, (req: Request, res: Response) => {
  const admin = (req as any).saasAdmin as SaasAdminPrincipal;
  const session = (req as any).saasSession;
  return res.json({
    success: true,
    admin,
    csrfToken: session?.csrfToken || ''
  });
});

authAndAdminRouter.post('/auth/logout', async (req: Request, res: Response) => {
  const session = (req as any).saasSession;
  const admin = (req as any).saasAdmin as SaasAdminPrincipal | undefined;
  if (session?.id) {
    await destroySaasSession(session.id);
  }
  clearSaasSessionCookies(res, req);
  if (admin) {
    await writeAuditLog({
      actorAdminId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.roleName,
      action: 'SAAS_ADMIN_LOGOUT',
      targetType: 'SAAS_ADMIN',
      targetId: admin.id,
      ipAddress: req.ip,
      summary: `SaaS administrator ${admin.email} signed out`
    });
  }
  return res.json({ success: true });
});

// ==================== SAAS ADMINS & RBAC ====================
authAndAdminRouter.get('/admins', requireSaasPermission('admins.view'), async (_req: Request, res: Response) => {
  const rows = await controlDb.query<any>(
    `SELECT a.id, a.name, a.email, a.role_id, a.phone, a.status, a.failed_attempts, a.last_login_at, a.last_login_ip, a.created_at,
            r.name AS role_name
     FROM \`saas_admins\` a
     INNER JOIN \`saas_roles\` r ON r.id = a.role_id
     ORDER BY a.created_at ASC`
  );
  return res.json({ success: true, admins: rows });
});

authAndAdminRouter.post('/admins', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const roleId = String(req.body?.roleId || '').trim();
    const phone = String(req.body?.phone || '').trim();

    if (!name || !email || !email.includes('@') || !roleId) {
      return res.status(400).json({ success: false, message: 'Name, valid email, and role are required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    }

    const dup = await controlDb.query<any>('SELECT `id` FROM `saas_admins` WHERE LOWER(`email`) = ? LIMIT 1', [email]);
    if (dup.length > 0) {
      return res.status(409).json({ success: false, message: 'An administrator with this email already exists.' });
    }

    const id = generateId('adm');
    const hash = await bcrypt.hash(password, 12);
    await controlDb.query(
      `INSERT INTO \`saas_admins\` (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`role_id\`, \`phone\`, \`status\`)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [id, name, email, hash, roleId, phone]
    );

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'SAAS_ADMIN_CREATED',
      targetType: 'SAAS_ADMIN',
      targetId: id,
      ipAddress: req.ip,
      summary: `Created SaaS administrator ${email} (${roleId})`
    });

    return res.status(201).json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create admin' });
  }
});

authAndAdminRouter.put('/admins/:id', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const targetId = req.params.id;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_admins` WHERE `id` = ? LIMIT 1', [targetId]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Administrator not found.' });

    const current = rows[0];
    const name = String(req.body?.name ?? current.name).trim();
    const roleId = String(req.body?.roleId ?? current.role_id).trim();
    const phone = String(req.body?.phone ?? current.phone ?? '').trim();
    const status = String(req.body?.status ?? current.status).trim();
    const newPassword = String(req.body?.password || '');

    if (targetId === actor.id && status !== 'ACTIVE') {
      return res.status(400).json({ success: false, message: 'You cannot disable or lock your own active session.' });
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        return res.status(400).json({ success: false, message: 'New password must be at least 8 characters.' });
      }
      const hash = await bcrypt.hash(newPassword, 12);
      await controlDb.query(
        'UPDATE `saas_admins` SET `name` = ?, `role_id` = ?, `phone` = ?, `status` = ?, `failed_attempts` = 0, `password_hash` = ? WHERE `id` = ?',
        [name, roleId, phone, status, hash, targetId]
      );
    } else {
      await controlDb.query(
        'UPDATE `saas_admins` SET `name` = ?, `role_id` = ?, `phone` = ?, `status` = ?, `failed_attempts` = IF(? = "ACTIVE", 0, `failed_attempts`) WHERE `id` = ?',
        [name, roleId, phone, status, status, targetId]
      );
    }

    if (status !== 'ACTIVE') {
      await controlDb.query('DELETE FROM `saas_sessions` WHERE `admin_id` = ?', [targetId]);
    }

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'SAAS_ADMIN_UPDATED',
      targetType: 'SAAS_ADMIN',
      targetId,
      ipAddress: req.ip,
      summary: `Updated SaaS admin ${current.email} (status=${status}, role=${roleId})`
    });

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update admin' });
  }
});

authAndAdminRouter.delete('/admins/:id', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const targetId = req.params.id;
    if (targetId === actor.id) {
      return res.status(400).json({ success: false, message: 'Cannot delete your own administrator account.' });
    }
    const totalRows = await controlDb.query<any>("SELECT COUNT(*) AS cnt FROM `saas_admins` WHERE `status` = 'ACTIVE'");
    if (Number(totalRows?.[0]?.cnt || 0) <= 1) {
      return res.status(400).json({ success: false, message: 'Cannot remove the last active platform administrator.' });
    }
    await controlDb.query('DELETE FROM `saas_admins` WHERE `id` = ?', [targetId]);
    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'SAAS_ADMIN_DELETED',
      targetType: 'SAAS_ADMIN',
      targetId,
      ipAddress: req.ip,
      summary: `Deleted SaaS admin ${targetId}`
    });
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to delete admin' });
  }
});

authAndAdminRouter.get('/roles', requireSaasPermission('admins.view'), async (_req: Request, res: Response) => {
  const rows = await controlDb.query<any>('SELECT * FROM `saas_roles` ORDER BY `is_system` DESC, `name` ASC');
  const roles = rows.map(r => {
    let permissions: string[] = [];
    try {
      permissions = JSON.parse(r.permissions_json || '[]');
    } catch {}
    return { ...r, permissions };
  });
  return res.json({ success: true, roles });
});

authAndAdminRouter.post('/roles', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const permissions = Array.isArray(req.body?.permissions) ? req.body.permissions.map(String) : [];

    if (!name) return res.status(400).json({ success: false, message: 'Role name is required.' });
    const id = generateId('role');
    await controlDb.query(
      'INSERT INTO `saas_roles` (`id`, `name`, `description`, `permissions_json`, `is_system`) VALUES (?, ?, ?, ?, 0)',
      [id, name, description, JSON.stringify(permissions)]
    );

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'SAAS_ROLE_CREATED',
      targetType: 'SAAS_ROLE',
      targetId: id,
      ipAddress: req.ip,
      summary: `Created RBAC role ${name}`
    });

    return res.status(201).json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to create role' });
  }
});

authAndAdminRouter.put('/roles/:id', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).saasAdmin as SaasAdminPrincipal;
    const id = req.params.id;
    const rows = await controlDb.query<any>('SELECT * FROM `saas_roles` WHERE `id` = ? LIMIT 1', [id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Role not found.' });

    const role = rows[0];
    const name = String(req.body?.name ?? role.name).trim();
    const description = String(req.body?.description ?? role.description ?? '').trim();
    const permissions = Array.isArray(req.body?.permissions)
      ? req.body.permissions.map(String)
      : JSON.parse(role.permissions_json || '[]');

    await controlDb.query(
      'UPDATE `saas_roles` SET `name` = ?, `description` = ?, `permissions_json` = ? WHERE `id` = ?',
      [role.is_system ? role.name : name, description, JSON.stringify(role.id === 'role-super-admin' ? ['*'] : permissions), id]
    );

    await writeAuditLog({
      actorAdminId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.roleName,
      action: 'SAAS_ROLE_UPDATED',
      targetType: 'SAAS_ROLE',
      targetId: id,
      ipAddress: req.ip,
      summary: `Updated RBAC role permissions for ${role.name}`
    });

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Failed to update role' });
  }
});

authAndAdminRouter.delete('/roles/:id', requireSaasPermission('admins.manage'), async (req: Request, res: Response) => {
  const id = req.params.id;
  const rows = await controlDb.query<any>('SELECT * FROM `saas_roles` WHERE `id` = ? LIMIT 1', [id]);
  if (rows.length === 0) return res.status(404).json({ success: false, message: 'Role not found.' });
  if (rows[0].is_system) {
    return res.status(400).json({ success: false, message: 'Built-in system roles cannot be deleted.' });
  }
  const used = await controlDb.query<any>('SELECT COUNT(*) AS cnt FROM `saas_admins` WHERE `role_id` = ?', [id]);
  if (Number(used?.[0]?.cnt || 0) > 0) {
    return res.status(400).json({ success: false, message: 'Reassign administrators before deleting this role.' });
  }
  await controlDb.query('DELETE FROM `saas_roles` WHERE `id` = ?', [id]);
  return res.json({ success: true });
});
