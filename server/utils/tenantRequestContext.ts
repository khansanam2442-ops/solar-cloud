import { AsyncLocalStorage } from 'async_hooks';

export const DEFAULT_TENANT_ID = 'tenant-default';
export const DEFAULT_TENANT_SUBDOMAIN = 'default';

export type PortalMode = 'SAAS_MAIN' | 'TENANT';

export interface TenantExecutionContext {
  tenantId: string;
  subdomain?: string;
  portalMode?: PortalMode;
  isSaasOwner?: boolean;
  saasOwnerId?: string;
  bypassTenantSqlScope?: boolean;
}

const tenantContextStorage = new AsyncLocalStorage<TenantExecutionContext>();

export function runWithTenantContext<T>(
  ctx: TenantExecutionContext,
  fn: () => T
): T {
  const normalized: TenantExecutionContext = {
    ...ctx,
    tenantId: String(ctx.tenantId || DEFAULT_TENANT_ID).trim() || DEFAULT_TENANT_ID
  };
  return tenantContextStorage.run(normalized, fn);
}

export function getTenantContext(): TenantExecutionContext | undefined {
  return tenantContextStorage.getStore();
}

export function getCurrentTenantId(): string {
  const store = tenantContextStorage.getStore();
  return store?.tenantId || DEFAULT_TENANT_ID;
}

export function isSqlTenantScopeBypassed(): boolean {
  const store = tenantContextStorage.getStore();
  return Boolean(store?.bypassTenantSqlScope);
}
