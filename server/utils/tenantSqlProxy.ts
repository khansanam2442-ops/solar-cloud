import mysql from 'mysql2/promise';
import { getCurrentTenantId, isSqlTenantScopeBypassed } from './tenantRequestContext';

const GLOBAL_UNSCOPED_SOLAR_TABLES = new Set([
  'solar_revoked_tokens'
]);

function isDdlOrUtilityQuery(sql: string): boolean {
  const trimmed = sql.trim().replace(/^\/\*[\s\S]*?\*\/\s*/g, '');
  return /^(?:CREATE|ALTER|DROP|TRUNCATE|RENAME|SHOW|DESCRIBE|DESC|EXPLAIN|SET|START\s+TRANSACTION|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|USE|LOCK|UNLOCK|KILL|CALL|FLUSH)\b/i.test(trimmed);
}

function shouldScopeTable(tableName: string): boolean {
  const clean = tableName.replace(/`/g, '').trim().toLowerCase();
  return clean.startsWith('solar_') && !GLOBAL_UNSCOPED_SOLAR_TABLES.has(clean);
}

/**
 * Find the index in `sql` where top-level SQL clause keywords appear (ignoring string literals and parens).
 */
function findTopLevelKeyword(sql: string, keywords: string[], startPos = 0): { index: number; keyword: string } | null {
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let depth = 0;
  const upper = sql.toUpperCase();

  for (let i = startPos; i < sql.length; i++) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : '';
    if (inSingle) {
      if (ch === "'" && prev !== '\\') {
        if (sql[i + 1] === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && prev !== '\\') {
        inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inBacktick = true;
      continue;
    }
    if (ch === '(') {
      depth++;
      continue;
    }
    if (ch === ')') {
      if (depth > 0) depth--;
      continue;
    }

    if (depth === 0) {
      for (const kw of keywords) {
        const len = kw.length;
        if (upper.startsWith(kw, i)) {
          const beforeOk = i === 0 || /[\s,);]/.test(sql[i - 1]);
          const afterOk = i + len >= sql.length || /[\s,(;]/.test(sql[i + len]);
          if (beforeOk && afterOk) {
            return { index: i, keyword: kw };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Count positional `?` placeholders in `sql` up to `endPos` (outside quoted strings/identifiers).
 */
function countPlaceholders(sql: string, startPos = 0, endPos = sql.length): number {
  let count = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  const limit = Math.min(endPos, sql.length);

  for (let i = startPos; i < limit; i++) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : '';
    if (inSingle) {
      if (ch === "'" && prev !== '\\') {
        if (sql[i + 1] === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && prev !== '\\') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inBacktick = true;
    else if (ch === '?') count++;
  }
  return count;
}

/**
 * Rewrite an INSERT [IGNORE] INTO `solar_*` (...) VALUES (...) query to inject `tenant_id`.
 */
function scopeInsertQuery(sql: string, params: any[], tenantId: string): { sql: string; params: any[] } {
  const insertMatch = sql.match(/^(\s*INSERT\s+(?:IGNORE\s+)?INTO\s+`?(solar_[a-zA-Z0-9_]+)`?\s*\()([^)]+)(\)\s*VALUES\s*)/i);
  if (!insertMatch) {
    return { sql, params };
  }
  const tableName = insertMatch[2];
  if (!shouldScopeTable(tableName)) {
    return { sql, params };
  }
  const colList = insertMatch[3];
  if (/\btenant_id\b/i.test(colList)) {
    return { sql, params };
  }

  const valuesStart = insertMatch[0].length;
  const onDupMatch = findTopLevelKeyword(sql, ['ON DUPLICATE KEY UPDATE'], valuesStart);
  const valuesEnd = onDupMatch ? onDupMatch.index : sql.length;
  const valuesPart = sql.slice(valuesStart, valuesEnd);
  const restPart = sql.slice(valuesEnd);

  // Scan valuesPart for each top-level tuple `(...)`
  const newParams = [...params];
  const paramOffset = countPlaceholders(sql, 0, valuesStart);
  const rewrittenChunks: string[] = [];
  let cursor = 0;
  let i = 0;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let origTupleOpen = -1;
  let insertedParams = 0;

  while (i < valuesPart.length) {
    const ch = valuesPart[i];
    const prev = i > 0 ? valuesPart[i - 1] : '';
    if (inSingle) {
      if (ch === "'" && prev !== '\\') {
        if (valuesPart[i + 1] === "'") {
          i += 2;
          continue;
        }
        inSingle = false;
      }
      i++;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && prev !== '\\') inDouble = false;
      i++;
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inBacktick = true;
    else if (ch === '(') {
      if (depth === 0) {
        origTupleOpen = i;
      }
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && origTupleOpen >= 0) {
        const tuplePos = paramOffset + countPlaceholders(valuesPart, 0, origTupleOpen) + insertedParams;
        rewrittenChunks.push(valuesPart.slice(cursor, origTupleOpen + 1));
        rewrittenChunks.push('?, ');
        cursor = origTupleOpen + 1;
        newParams.splice(tuplePos, 0, tenantId);
        insertedParams++;
        origTupleOpen = -1;
      }
    }
    i++;
  }
  rewrittenChunks.push(valuesPart.slice(cursor));

  const newSql = `${insertMatch[1]}\`tenant_id\`, ${colList}${insertMatch[4]}${rewrittenChunks.join('')}${restPart}`;
  return { sql: newSql, params: newParams };
}

/**
 * Extract table references in FROM / JOIN clauses at top-level.
 */
function extractTopLevelTableRefs(fromClause: string): Array<{ table: string; alias: string; isLeftJoin: boolean }> {
  const refs: Array<{ table: string; alias: string; isLeftJoin: boolean }> = [];
  const pattern = /(?:^|\bFROM\b|\b((?:INNER|LEFT|RIGHT|CROSS)?\s*JOIN)\b)\s+`?(solar_[a-zA-Z0-9_]+)`?(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?/gi;
  const sqlKeywords = new Set(['WHERE', 'ON', 'SET', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'CROSS', 'GROUP', 'ORDER', 'LIMIT', 'HAVING', 'UNION', 'FOR', 'USING', 'AS']);
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(fromClause)) !== null) {
    const joinType = String(m[1] || '').toUpperCase();
    const table = m[2];
    const maybeAlias = m[3] && !sqlKeywords.has(m[3].toUpperCase()) ? m[3] : '';
    refs.push({
      table,
      alias: maybeAlias || `\`${table}\``,
      isLeftJoin: joinType.includes('LEFT')
    });
  }
  return refs;
}

/**
 * Rewrite SELECT / UPDATE / DELETE queries targeting `solar_*` tables to enforce `tenant_id = ?`.
 */
export function scopeSqlWithTenantId(
  rawSql: string,
  rawParams: any[] = [],
  tenantId: string = getCurrentTenantId()
): { sql: string; params: any[] } {
  if (!rawSql || typeof rawSql !== 'string') {
    return { sql: rawSql, params: rawParams };
  }
  if (isSqlTenantScopeBypassed() || isDdlOrUtilityQuery(rawSql)) {
    return { sql: rawSql, params: rawParams };
  }
  if (!/\bsolar_[a-zA-Z0-9_]+/i.test(rawSql)) {
    return { sql: rawSql, params: rawParams };
  }

  const trimmed = rawSql.trim();
  const params = Array.isArray(rawParams) ? [...rawParams] : [];

  // 1. INSERT queries
  if (/^\s*INSERT\b/i.test(trimmed)) {
    return scopeInsertQuery(rawSql, params, tenantId);
  }

  // 2. UPDATE `solar_tbl` [alias] SET ... [WHERE ...] [ORDER BY / LIMIT]
  const updateMatch = rawSql.match(/^(\s*UPDATE\s+`?(solar_[a-zA-Z0-9_]+)`?(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?\s+SET\b)/i);
  if (updateMatch) {
    const table = updateMatch[2];
    if (!shouldScopeTable(table)) return { sql: rawSql, params };
    const aliasKw = updateMatch[3] && !['SET'].includes(updateMatch[3].toUpperCase()) ? updateMatch[3] : `\`${table}\``;
    const setEnd = findTopLevelKeyword(rawSql, ['WHERE', 'ORDER BY', 'LIMIT'], updateMatch[0].length);
    const whereMatch = setEnd?.keyword === 'WHERE' ? setEnd : null;
    const tailMatch = findTopLevelKeyword(rawSql, ['ORDER BY', 'LIMIT'], whereMatch ? whereMatch.index + 5 : updateMatch[0].length);
    const clauseEnd = tailMatch ? tailMatch.index : rawSql.length;

    const existingWhere = whereMatch ? rawSql.slice(whereMatch.index + 5, clauseEnd) : '';
    if (/\btenant_id\s*=/i.test(existingWhere)) {
      return { sql: rawSql, params };
    }

    const paramIndex = countPlaceholders(rawSql, 0, clauseEnd);
    const nextParams = [...params];
    nextParams.splice(paramIndex, 0, tenantId);

    if (whereMatch) {
      const prefix = rawSql.slice(0, whereMatch.index);
      const suffix = rawSql.slice(clauseEnd);
      return {
        sql: `${prefix}WHERE (${existingWhere.trim()}) AND ${aliasKw}.\`tenant_id\` = ?${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    } else {
      const prefix = rawSql.slice(0, clauseEnd);
      const suffix = rawSql.slice(clauseEnd);
      return {
        sql: `${prefix} WHERE ${aliasKw}.\`tenant_id\` = ?${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    }
  }

  // 3. DELETE FROM `solar_tbl` [WHERE ...] [ORDER BY / LIMIT]
  const deleteMatch = rawSql.match(/^(\s*DELETE\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\s+)?FROM\s+`?(solar_[a-zA-Z0-9_]+)`?(?:\s+(?:AS\s+)?([a-zA-Z_][a-zA-Z0-9_]*))?)/i);
  if (deleteMatch) {
    const table = deleteMatch[2];
    if (!shouldScopeTable(table)) return { sql: rawSql, params };
    const sqlKws = new Set(['WHERE', 'ORDER', 'LIMIT', 'USING']);
    const alias = deleteMatch[3] && !sqlKws.has(deleteMatch[3].toUpperCase()) ? deleteMatch[3] : `\`${table}\``;
    const whereMatch = findTopLevelKeyword(rawSql, ['WHERE'], deleteMatch[0].length);
    const tailMatch = findTopLevelKeyword(rawSql, ['ORDER BY', 'LIMIT'], whereMatch ? whereMatch.index + 5 : deleteMatch[0].length);
    const clauseEnd = tailMatch ? tailMatch.index : rawSql.length;

    const existingWhere = whereMatch ? rawSql.slice(whereMatch.index + 5, clauseEnd) : '';
    if (/\btenant_id\s*=/i.test(existingWhere)) {
      return { sql: rawSql, params };
    }

    const paramIndex = countPlaceholders(rawSql, 0, clauseEnd);
    const nextParams = [...params];
    nextParams.splice(paramIndex, 0, tenantId);

    if (whereMatch) {
      const prefix = rawSql.slice(0, whereMatch.index);
      const suffix = rawSql.slice(clauseEnd);
      return {
        sql: `${prefix}WHERE (${existingWhere.trim()}) AND ${alias}.\`tenant_id\` = ?${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    } else {
      const prefix = rawSql.slice(0, clauseEnd);
      const suffix = rawSql.slice(clauseEnd);
      return {
        sql: `${prefix} WHERE ${alias}.\`tenant_id\` = ?${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    }
  }

  // 4. SELECT queries (with optional WHERE, GROUP BY, HAVING, ORDER BY, LIMIT, FOR UPDATE)
  if (/^\s*(?:SELECT|WITH)\b/i.test(trimmed)) {
    // Handle UNION queries by splitting at top-level UNION [ALL]
    const unionMatch = findTopLevelKeyword(rawSql, ['UNION ALL', 'UNION'], 0);
    if (unionMatch) {
      const leftRaw = rawSql.slice(0, unionMatch.index);
      const rightRaw = rawSql.slice(unionMatch.index + unionMatch.keyword.length);
      const leftCount = countPlaceholders(leftRaw);
      const leftScoped = scopeSqlWithTenantId(leftRaw, params.slice(0, leftCount), tenantId);
      const rightScoped = scopeSqlWithTenantId(rightRaw, params.slice(leftCount), tenantId);
      return {
        sql: `${leftScoped.sql} ${unionMatch.keyword} ${rightScoped.sql}`,
        params: [...leftScoped.params, ...rightScoped.params]
      };
    }

    const fromMatch = findTopLevelKeyword(rawSql, ['FROM'], 0);
    if (!fromMatch) return { sql: rawSql, params };

    const whereOrTail = findTopLevelKeyword(rawSql, ['WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'FOR UPDATE'], fromMatch.index + 4);
    const fromClauseEnd = whereOrTail ? whereOrTail.index : rawSql.length;
    const fromClause = rawSql.slice(fromMatch.index, fromClauseEnd);
    const refs = extractTopLevelTableRefs(fromClause).filter(r => shouldScopeTable(r.table));
    if (refs.length === 0) return { sql: rawSql, params };

    const whereMatch = whereOrTail?.keyword === 'WHERE' ? whereOrTail : null;
    const tailMatch = findTopLevelKeyword(
      rawSql,
      ['GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'FOR UPDATE'],
      whereMatch ? whereMatch.index + 5 : fromClauseEnd
    );
    const whereEnd = tailMatch ? tailMatch.index : rawSql.length;
    const existingWhere = whereMatch ? rawSql.slice(whereMatch.index + 5, whereEnd) : '';

    const missingRefs = refs.filter((r) => {
      const escapedAlias = r.alias.replace(/[`]/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const hasAliasCheck = new RegExp(`(?:\\b${escapedAlias}\\.|\\b)tenant_id\\s*=`, 'i').test(existingWhere);
      return !hasAliasCheck;
    });

    if (missingRefs.length === 0) {
      return { sql: rawSql, params };
    }

    const conditions = missingRefs.map((r) =>
      r.isLeftJoin
        ? `(${r.alias}.\`tenant_id\` = ? OR ${r.alias}.\`tenant_id\` IS NULL)`
        : `${r.alias}.\`tenant_id\` = ?`
    );
    const paramIndex = countPlaceholders(rawSql, 0, whereEnd);
    const nextParams = [...params];
    nextParams.splice(paramIndex, 0, ...missingRefs.map(() => tenantId));

    if (whereMatch) {
      const prefix = rawSql.slice(0, whereMatch.index);
      const suffix = rawSql.slice(whereEnd);
      return {
        sql: `${prefix}WHERE (${existingWhere.trim()}) AND ${conditions.join(' AND ')}${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    } else {
      const prefix = rawSql.slice(0, whereEnd);
      const suffix = rawSql.slice(whereEnd);
      return {
        sql: `${prefix} WHERE ${conditions.join(' AND ')}${suffix ? ' ' + suffix.trimStart() : ''}`,
        params: nextParams
      };
    }
  }

  return { sql: rawSql, params };
}

function wrapConnection(conn: mysql.PoolConnection): mysql.PoolConnection {
  return new Proxy(conn, {
    get(target, prop, receiver) {
      if (prop === 'query' || prop === 'execute') {
        return (sqlOrOpts: any, values?: any) => {
          if (typeof sqlOrOpts === 'string') {
            const scoped = scopeSqlWithTenantId(sqlOrOpts, Array.isArray(values) ? values : values !== undefined ? [values] : []);
            return (target[prop] as any)(scoped.sql, values === undefined && scoped.params.length === 0 ? undefined : scoped.params);
          }
          if (sqlOrOpts && typeof sqlOrOpts === 'object' && typeof sqlOrOpts.sql === 'string') {
            const scoped = scopeSqlWithTenantId(sqlOrOpts.sql, Array.isArray(sqlOrOpts.values) ? sqlOrOpts.values : Array.isArray(values) ? values : []);
            return (target[prop] as any)({ ...sqlOrOpts, sql: scoped.sql }, scoped.params);
          }
          return (target[prop] as any)(sqlOrOpts, values);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
}

export function wrapPoolWithTenantIsolation(pool: mysql.Pool): mysql.Pool {
  return new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query' || prop === 'execute') {
        return (sqlOrOpts: any, values?: any) => {
          if (typeof sqlOrOpts === 'string') {
            const scoped = scopeSqlWithTenantId(sqlOrOpts, Array.isArray(values) ? values : values !== undefined ? [values] : []);
            return (target[prop] as any)(scoped.sql, values === undefined && scoped.params.length === 0 ? undefined : scoped.params);
          }
          if (sqlOrOpts && typeof sqlOrOpts === 'object' && typeof sqlOrOpts.sql === 'string') {
            const scoped = scopeSqlWithTenantId(sqlOrOpts.sql, Array.isArray(sqlOrOpts.values) ? sqlOrOpts.values : Array.isArray(values) ? values : []);
            return (target[prop] as any)({ ...sqlOrOpts, sql: scoped.sql }, scoped.params);
          }
          return (target[prop] as any)(sqlOrOpts, values);
        };
      }
      if (prop === 'getConnection') {
        return async () => {
          const conn = await target.getConnection();
          return wrapConnection(conn);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
}
