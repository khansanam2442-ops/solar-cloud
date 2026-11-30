import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export interface SaasConfig {
  port: number;
  nodeEnv: string;
  saasBaseUrl: string;
  erpBaseDomain: string;
  erpPublicUrl: string;
  db: {
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
    ssl: boolean;
  };
  tenantProvisionDefaults: {
    host: string;
    port: number;
    adminUser: string;
    adminPass: string;
    dbPrefix: string;
    useSharedCred: boolean;
    erpSqlPath: string;
  };
  security: {
    encryptionKey: string;
    sessionSecret: string;
    bridgeSecret: string;
    sessionTtlDays: number;
  };
  razorpayEnv: {
    keyId: string;
    keySecret: string;
    webhookSecret: string;
  };
  bootstrapAdmin: {
    email: string;
    password: string;
    name: string;
  };
}

function resolveErpSqlPath(): string {
  const configured = process.env.ERP_DATABASE_SQL_PATH?.trim();
  const baseDir = typeof __dirname !== 'undefined' ? __dirname : path.resolve(process.cwd(), 'server');
  const candidates = [
    configured ? path.resolve(process.cwd(), configured) : '',
    path.resolve(process.cwd(), '../database.sql'),
    path.resolve(process.cwd(), 'sql/erp_tenant_schema.sql'),
    path.resolve(baseDir, '../sql/erp_tenant_schema.sql'),
    path.resolve(baseDir, '../../database.sql')
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0] || path.resolve(process.cwd(), '../database.sql');
}

export function getSaasConfig(): SaasConfig {
  const port = Number(process.env.PORT || process.env.SAAS_PORT || 3100);
  const dbHost = (process.env.SAAS_DB_HOST || process.env.DB_HOST || '127.0.0.1').trim();
  const dbPort = Number(process.env.SAAS_DB_PORT || process.env.DB_PORT || 3306);
  const dbName = (process.env.SAAS_DB_NAME || 'solar_saas_control').trim();
  const dbUser = (process.env.SAAS_DB_USER || process.env.DB_USER || '').trim();
  const dbPassword = process.env.SAAS_DB_PASS ?? process.env.SAAS_DB_PASSWORD ?? process.env.DB_PASS ?? '';

  const fallbackSecret = process.env.SAAS_SESSION_SECRET || process.env.SESSION_SECRET || '';
  const encKey = process.env.SAAS_ENCRYPTION_KEY || process.env.EMAIL_ENCRYPTION_KEY || fallbackSecret || 'rejoy-saas-control-dev-kms-2026';
  const sessionSecret = fallbackSecret || 'rejoy-saas-control-dev-session-2026';
  const bridgeSecret = process.env.SAAS_BRIDGE_SECRET || encKey;

  return {
    port: Number.isFinite(port) && port > 0 ? port : 3100,
    nodeEnv: process.env.NODE_ENV || 'development',
    saasBaseUrl: (process.env.SAAS_BASE_URL || `http://localhost:${port}`).trim().replace(/\/+$/, ''),
    erpBaseDomain: (process.env.ERP_BASE_DOMAIN || 'solarpulse.local').trim().toLowerCase(),
    erpPublicUrl: (process.env.ERP_PUBLIC_URL || 'http://localhost:3000').trim().replace(/\/+$/, ''),
    db: {
      host: dbHost,
      port: Number.isFinite(dbPort) ? dbPort : 3306,
      name: dbName,
      user: dbUser,
      password: dbPassword,
      ssl: String(process.env.SAAS_DB_SSL || '').toLowerCase() === 'true'
    },
    tenantProvisionDefaults: {
      host: (process.env.TENANT_DB_HOST || dbHost).trim(),
      port: Number(process.env.TENANT_DB_PORT || dbPort),
      adminUser: (process.env.TENANT_DB_ADMIN_USER || dbUser).trim(),
      adminPass: process.env.TENANT_DB_ADMIN_PASS ?? dbPassword,
      dbPrefix: (process.env.TENANT_DB_PREFIX || 'solar_org_').trim().replace(/[^a-zA-Z0-9_]/g, ''),
      useSharedCred: String(process.env.TENANT_DB_USE_SHARED_CRED || 'false').toLowerCase() === 'true',
      erpSqlPath: resolveErpSqlPath()
    },
    security: {
      encryptionKey: encKey,
      sessionSecret,
      bridgeSecret,
      sessionTtlDays: 7
    },
    razorpayEnv: {
      keyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
      keySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
      webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()
    },
    bootstrapAdmin: {
      email: (process.env.SAAS_BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase(),
      password: (process.env.SAAS_BOOTSTRAP_ADMIN_PASSWORD || '').trim(),
      name: (process.env.SAAS_BOOTSTRAP_ADMIN_NAME || 'Platform Super Admin').trim()
    }
  };
}
