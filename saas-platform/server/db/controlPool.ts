import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { getSaasConfig } from '../config';
import { buildDefaultFeaturesForPackage, DEFAULT_PACKAGE_MODULES } from '../moduleCatalog';
import { generateId } from '../utils/crypto';

export class DbUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'SAAS_DB_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'DbUnavailableError';
  }
}

class ControlDbManager {
  private pool: mysql.Pool | null = null;
  private connected = false;
  private schemaVerified = false;
  private lastError: string | null = null;

  public async init(): Promise<{ connected: boolean; error?: string }> {
    const cfg = getSaasConfig();
    if (!cfg.db.user) {
      this.connected = false;
      this.lastError = 'SAAS_DB_USER is not configured in environment variables.';
      console.warn(`[SaaS Control DB] ${this.lastError}`);
      return { connected: false, error: this.lastError };
    }

    try {
      // Ensure Control database exists
      const setupConn = await mysql.createConnection({
        host: cfg.db.host,
        port: cfg.db.port,
        user: cfg.db.user,
        password: cfg.db.password,
        charset: 'utf8mb4_unicode_ci',
        connectTimeout: 5000,
        ...(cfg.db.ssl ? { ssl: { rejectUnauthorized: false } } : {})
      });
      await setupConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${cfg.db.name.replace(/[^a-zA-Z0-9_]/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      await setupConn.end();

      if (this.pool) {
        await this.pool.end().catch(() => {});
      }

      this.pool = mysql.createPool({
        host: cfg.db.host,
        port: cfg.db.port,
        user: cfg.db.user,
        password: cfg.db.password,
        database: cfg.db.name,
        charset: 'utf8mb4_unicode_ci',
        waitForConnections: true,
        connectionLimit: 20,
        queueLimit: 0,
        multipleStatements: true,
        connectTimeout: 5000,
        ...(cfg.db.ssl ? { ssl: { rejectUnauthorized: false } } : {})
      });

      const conn = await this.pool.getConnection();
      await conn.ping();
      conn.release();

      this.connected = true;
      this.lastError = null;
      await this.ensureControlSchema();
      console.log(`[SaaS Control DB] Connected to MySQL "${cfg.db.name}" at ${cfg.db.host}:${cfg.db.port}`);
      return { connected: true };
    } catch (err: any) {
      this.connected = false;
      this.lastError = err?.message || 'Unable to connect to MySQL Control DB';
      console.warn(`[SaaS Control DB] Unavailable (${cfg.db.host}:${cfg.db.port}): ${this.lastError}`);
      return { connected: false, error: this.lastError || undefined };
    }
  }

  public getPool(): mysql.Pool {
    if (!this.pool || !this.connected) {
      throw new DbUnavailableError(
        this.lastError || 'SaaS Control MySQL 8 database is not connected. Verify SAAS_DB_* configuration.'
      );
    }
    return this.pool;
  }

  public isConnected(): boolean {
    return this.connected && Boolean(this.pool);
  }

  public getStatus() {
    const cfg = getSaasConfig();
    return {
      connected: this.connected,
      host: cfg.db.host,
      port: cfg.db.port,
      database: cfg.db.name,
      schemaVerified: this.schemaVerified,
      lastError: this.lastError
    };
  }

  public async ensureControlSchema(): Promise<void> {
    if (!this.pool) return;
    const baseDir = typeof __dirname !== 'undefined' ? __dirname : path.resolve(process.cwd(), 'server/db');
    const candidates = [
      path.resolve(process.cwd(), 'sql/saas_control_schema.sql'),
      path.resolve(baseDir, '../../sql/saas_control_schema.sql'),
      path.resolve(baseDir, '../sql/saas_control_schema.sql')
    ];
    const schemaPath = candidates.find(p => fs.existsSync(p));
    if (!schemaPath) {
      throw new Error('sql/saas_control_schema.sql not found.');
    }

    const sql = fs.readFileSync(schemaPath, 'utf8');
    await this.pool.query(sql);

    // Seed default package features if missing
    for (const [pkgId, modKeys] of Object.entries(DEFAULT_PACKAGE_MODULES)) {
      const features = buildDefaultFeaturesForPackage(pkgId, modKeys);
      for (const f of features) {
        await this.pool.query(
          `INSERT IGNORE INTO \`saas_package_features\` (\`id\`, \`package_id\`, \`module_key\`, \`feature_key\`, \`is_enabled\`)
           VALUES (?, ?, ?, ?, ?)`,
          [f.id, f.package_id, f.module_key, f.feature_key, f.is_enabled]
        );
      }
    }

    // Bootstrap initial Super Admin from env ONLY if zero admins exist and env vars are explicitly set
    const cfg = getSaasConfig();
    if (cfg.bootstrapAdmin.email && cfg.bootstrapAdmin.password) {
      const [rows]: any = await this.pool.query('SELECT COUNT(*) AS cnt FROM `saas_admins`');
      if (Number(rows?.[0]?.cnt || 0) === 0) {
        const hash = await bcrypt.hash(cfg.bootstrapAdmin.password, 12);
        await this.pool.query(
          `INSERT IGNORE INTO \`saas_admins\` (\`id\`, \`name\`, \`email\`, \`password_hash\`, \`role_id\`, \`status\`)
           VALUES (?, ?, ?, ?, 'role-super-admin', 'ACTIVE')`,
          [generateId('adm'), cfg.bootstrapAdmin.name, cfg.bootstrapAdmin.email, hash]
        );
      }
    }

    this.schemaVerified = true;
  }

  public async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const pool = this.getPool();
    const [rows] = await pool.query(sql, params);
    return rows as T[];
  }
}

export const controlDb = new ControlDbManager();
