import mysql from 'mysql2/promise';
import { decryptCredential } from '../utils/crypto';
import { controlDb } from './controlPool';

export interface TenantDbConfigRow {
  id: string;
  org_id: string;
  db_host: string;
  db_port: number;
  db_name: string;
  db_user: string;
  encrypted_db_password: string;
  password_iv: string;
  password_auth_tag: string;
  ssl_enabled: number;
  pool_limit: number;
  connection_status: string;
  storage_used_mb: number;
  tables_count: number;
  schema_version: string;
}

class TenantPoolManager {
  private pools = new Map<string, { pool: mysql.Pool; fingerprint: string; lastUsed: number }>();

  public async getTenantDbConfig(orgId: string): Promise<TenantDbConfigRow | null> {
    const rows = await controlDb.query<TenantDbConfigRow>(
      'SELECT * FROM `saas_tenant_db_configs` WHERE `org_id` = ? LIMIT 1',
      [orgId]
    );
    return rows.length > 0 ? rows[0] : null;
  }

  public async getTenantPool(orgId: string): Promise<{ pool: mysql.Pool; config: TenantDbConfigRow; decryptedPassword: string }> {
    const cfg = await this.getTenantDbConfig(orgId);
    if (!cfg) {
      throw new Error(`Tenant database configuration not found for organization ${orgId}.`);
    }
    const decryptedPassword = decryptCredential(
      cfg.encrypted_db_password,
      cfg.password_iv,
      cfg.password_auth_tag
    );

    const fingerprint = `${cfg.db_host}:${cfg.db_port}:${cfg.db_name}:${cfg.db_user}:${cfg.ssl_enabled}`;
    const cached = this.pools.get(orgId);
    if (cached && cached.fingerprint === fingerprint) {
      cached.lastUsed = Date.now();
      return { pool: cached.pool, config: cfg, decryptedPassword };
    }

    if (cached) {
      await cached.pool.end().catch(() => {});
    }

    const pool = mysql.createPool({
      host: cfg.db_host,
      port: cfg.db_port,
      user: cfg.db_user,
      password: decryptedPassword,
      database: cfg.db_name,
      charset: 'utf8mb4_unicode_ci',
      waitForConnections: true,
      connectionLimit: Math.min(Math.max(Number(cfg.pool_limit) || 10, 2), 30),
      queueLimit: 0,
      multipleStatements: true,
      connectTimeout: 6000,
      ...(cfg.ssl_enabled ? { ssl: { rejectUnauthorized: false } } : {})
    });

    this.pools.set(orgId, { pool, fingerprint, lastUsed: Date.now() });
    return { pool, config: cfg, decryptedPassword };
  }

  public async evictPool(orgId: string): Promise<void> {
    const cached = this.pools.get(orgId);
    if (cached) {
      this.pools.delete(orgId);
      await cached.pool.end().catch(() => {});
    }
  }

  public async testTenantConnection(orgId: string): Promise<{
    success: boolean;
    message: string;
    latencyMs: number;
    version?: string;
    tablesCount: number;
    storageMb: number;
    usersCount: number;
  }> {
    const started = Date.now();
    try {
      const { pool, config } = await this.getTenantPool(orgId);
      const [verRows]: any = await pool.query('SELECT VERSION() AS version');
      const [tblRows]: any = await pool.query('SHOW TABLES');
      const [sizeRows]: any = await pool.query(
        'SELECT COALESCE(ROUND(SUM(data_length + index_length) / 1024 / 1024, 2), 0) AS size_mb FROM information_schema.TABLES WHERE table_schema = ?',
        [config.db_name]
      );
      let usersCount = 0;
      try {
        const [uRows]: any = await pool.query("SELECT COUNT(*) AS cnt FROM `solar_users` WHERE `status` = 'ACTIVE'");
        usersCount = Number(uRows?.[0]?.cnt || 0);
      } catch {}

      const latencyMs = Date.now() - started;
      const tablesCount = Array.isArray(tblRows) ? tblRows.length : 0;
      const storageMb = Number(sizeRows?.[0]?.size_mb || 0);
      const version = String(verRows?.[0]?.version || 'MySQL 8');

      await controlDb.query(
        `UPDATE \`saas_tenant_db_configs\`
         SET \`connection_status\` = 'HEALTHY', \`last_tested_at\` = NOW(), \`last_error\` = NULL,
             \`tables_count\` = ?, \`storage_used_mb\` = ?
         WHERE \`org_id\` = ?`,
        [tablesCount, storageMb, orgId]
      );

      return {
        success: true,
        message: `Connected to ${config.db_name} on ${config.db_host}:${config.db_port} (${version})`,
        latencyMs,
        version,
        tablesCount,
        storageMb,
        usersCount
      };
    } catch (err: any) {
      const latencyMs = Date.now() - started;
      const errMsg = err?.message || 'Connection failed';
      await controlDb.query(
        `UPDATE \`saas_tenant_db_configs\`
         SET \`connection_status\` = 'ERROR', \`last_tested_at\` = NOW(), \`last_error\` = ?
         WHERE \`org_id\` = ?`,
        [errMsg.slice(0, 1000), orgId]
      ).catch(() => {});

      return {
        success: false,
        message: errMsg,
        latencyMs,
        tablesCount: 0,
        storageMb: 0,
        usersCount: 0
      };
    }
  }
}

export const tenantPoolManager = new TenantPoolManager();
