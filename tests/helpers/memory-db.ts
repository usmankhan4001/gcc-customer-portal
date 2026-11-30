/**
 * A tiny in-memory stand-in for the drizzle client, so tests can prove what rows exist after a flow. It evaluates the
 * simple WHERE clauses the code under test uses (=, <>, <, >, is null, in, and, or, not, lower(), ->>'key') and throws
 * on anything else. It does not enforce constraints.
 */
import { randomUUID } from 'node:crypto';
import { getTableName, is, SQL, type Table } from 'drizzle-orm';
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';

type Row = Record<string, unknown>;
const dialect = new PgDialect();

function matcher(where: unknown): (row: Row) => boolean {
  if (!where) return () => true;
  const { sql, params } = dialect.sqlToQuery(where as SQL);
  const tokens = sql.match(/"[^"]+"\."[^"]+"|->>|'[^']*'|\$\d+|<>|<=|>=|[()=<>,]|[a-z_]+/gi) ?? [];

  return (row) => {
    let i = 0;
    const peek = () => tokens[i]?.toLowerCase();
    const take = (expected?: string) => {
      if (expected && peek() !== expected) throw new Error(`memory-db cannot evaluate: ${sql}`);
      return tokens[i++];
    };
    const operand = (): unknown => {
      const t = take();
      if (t.startsWith('$')) return params[Number(t.slice(1)) - 1];
      if (t.startsWith("'")) return t.slice(1, -1);
      if (t.toLowerCase() === 'lower') {
        take('(');
        const v = operand();
        take(')');
        return typeof v === 'string' ? v.toLowerCase() : v;
      }
      if (!t.startsWith('"')) throw new Error(`memory-db cannot evaluate: ${sql}`);
      let value = row[t.split('"')[3]];
      if (peek() === '->>') {
        take();
        const k = operand() as string;
        value = (value as Row | null)?.[k];
      }
      return value ?? null;
    };
    const comparison = (): boolean => {
      if (peek() === 'false') return (take(), false);
      const left = operand();
      const op = take().toLowerCase();
      if (op === 'is') {
        const not = peek() === 'not' && !!take();
        take('null');
        return (left === null) !== not;
      }
      if (op === 'in' || op === 'not') {
        if (op === 'not') take('in');
        take('(');
        const list = [operand()];
        while (peek() === ',') (take(), list.push(operand()));
        take(')');
        return (left !== null && list.includes(left)) !== (op === 'not');
      }
      let right = operand();
      if (left === null || right === null) return false;
      let l = left as number | string | boolean;
      if ((left as object) instanceof Date || (right as object) instanceof Date) {
        l = new Date(left as never).getTime();
        right = new Date(right as never).getTime();
      }
      const r = right as typeof l;
      const ops: Record<string, boolean> = { '=': l === r, '<>': l !== r, '<': l < r, '>': l > r, '<=': l <= r, '>=': l >= r };
      if (!(op in ops)) throw new Error(`memory-db cannot evaluate: ${sql}`);
      return ops[op];
    };
    const unary = (): boolean => {
      if (peek() === 'not') return (take(), !unary());
      if (peek() !== '(') return comparison();
      take();
      const v = or();
      take(')');
      return v;
    };
    const and = (): boolean => {
      let v = unary();
      while (peek() === 'and') (take(), (v = unary() && v));
      return v;
    };
    const or = (): boolean => {
      let v = and();
      while (peek() === 'or') (take(), (v = and() || v));
      return v;
    };
    const result = or();
    if (i !== tokens.length) throw new Error(`memory-db cannot evaluate: ${sql}`);
    return result;
  };
}

export function memoryDb() {
  const store = new Map<string, Row[]>();
  const rows = (t: Table) => {
    const name = getTableName(t);
    if (!store.has(name)) store.set(name, []);
    return store.get(name)!;
  };
  const withDefaults = (table: Table, values: Row): Row => {
    const row: Row = {};
    for (const c of getTableConfig(table as PgTable).columns) {
      let v = values[c.name];
      if (v === undefined && c.hasDefault) {
        if (c.default !== undefined && !is(c.default, SQL)) v = c.default;
        else v = c.dataType === 'date' ? new Date() : randomUUID();
      }
      row[c.name] = v ?? null;
    }
    return row;
  };
  const pick = (row: Row, fields?: Record<string, { name: string }>) =>
    fields ? Object.fromEntries(Object.entries(fields).map(([k, c]) => [k, row[c.name]])) : { ...row };

  function query(kind: 'select' | 'insert' | 'update' | 'delete', table?: Table, fields?: never) {
    let where: unknown;
    let values: Row | Row[] = {};
    let returning: never | undefined;
    let limit = Infinity;
    let conflict: { target: { name: string }; set?: Row } | undefined;
    const run = () => {
      const all = rows(table!);
      const found = all.filter(matcher(where));
      if (kind === 'select') return found.slice(0, limit).map((r) => pick(r, fields));
      if (kind === 'delete') {
        store.set(getTableName(table!), all.filter((r) => !found.includes(r)));
        return found.map((r) => pick(r, returning));
      }
      if (kind === 'update') {
        for (const r of found) for (const [k, v] of Object.entries(values)) if (v !== undefined && !is(v, SQL)) r[k] = v;
        return found.map((r) => pick(r, returning));
      }
      const added: Row[] = [];
      for (const v of [values].flat()) {
        const existing = conflict && all.find((r) => r[conflict!.target.name] === v[conflict!.target.name]);
        if (existing) {
          if (conflict!.set) added.push(Object.assign(existing, conflict!.set));
          continue;
        }
        const row = withDefaults(table!, v);
        all.push(row);
        added.push(row);
      }
      return added.map((r) => pick(r, returning));
    };
    const q: Record<string, unknown> = {
      from: (t: Table) => ((table = t), q),
      where: (w: unknown) => ((where = w), q),
      values: (v: Row | Row[]) => ((values = v), q),
      set: (v: Row) => ((values = v), q),
      returning: (f?: never) => ((returning = f), q),
      limit: (n: number) => ((limit = n), q),
      orderBy: () => q,
      for: () => q,
      onConflictDoUpdate: (c: never) => ((conflict = c), q),
      onConflictDoNothing: (c?: { target: { name: string } }) => ((conflict = c && { target: [c.target].flat()[0] }), q),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        new Promise((done) => done(run())).then(resolve, reject),
    };
    return q;
  }

  const db = {
    select: (fields?: never) => query('select', undefined, fields),
    insert: (t: Table) => query('insert', t),
    update: (t: Table) => query('update', t),
    delete: (t: Table) => query('delete', t),
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const before = new Map([...store].map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
      try {
        return await fn(db);
      } catch (e) {
        store.clear();
        for (const [k, v] of before) store.set(k, v);
        throw e;
      }
    },
  };

  return {
    db,
    rows: (t: Table) => rows(t) as Row[],
    add: (t: Table, values: Row) => {
      const row = withDefaults(t, values);
      rows(t).push(row);
      return row as Row & { id: string };
    },
    reset: () => store.clear(),
  };
}
