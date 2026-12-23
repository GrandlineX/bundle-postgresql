import {
  checkSQL,
  type ForeignKeyState,
  foreignKeySQL,
  type OnDelete,
  type SQLSchemaDriver,
  type TableState,
  uniqueSQL,
} from '@grandlinex/core';
import type PGCon from './PGCon.js';

/** Names that PostgreSQL does not know as a type */
const serials: Record<string, string> = {
  serial: 'integer',
  bigserial: 'bigint',
  smallserial: 'smallint',
};

const deleteRules: Record<string, OnDelete> = {
  c: 'cascade',
  r: 'restrict',
  n: 'set null',
};

/** Those of the first list that are not in the second one */
const without = <E extends { name: string }>(a: E[], b: E[]) =>
  a.filter((el) => !b.some((other) => other.name === el.name));

/** Reads and changes tables in PostgreSQL */
export default class PGSchema implements SQLSchemaDriver {
  private readonly db: PGCon<any, any, any, any, any>;

  constructor(db: PGCon<any, any, any, any, any>) {
    this.db = db;
  }

  async inspect(tables: string[]): Promise<Map<string, TableState>> {
    // Names without quotes are stored in lower case
    const names = new Map(tables.map((el) => [el.toLowerCase(), el]));
    const schema = this.db.schemaName.toLowerCase();
    const param = [schema, [...names.keys()]];
    const out = new Map<string, TableState>();
    const table = (name: string) => out.get(names.get(name)!)!;

    const columns = await this.db.queryScript<any>({
      exec: `SELECT t.relname::text AS table_name, a.attname::text AS name,
               format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
               pg_get_expr(d.adbin, d.adrelid) AS default_value
             FROM pg_class t
             JOIN pg_namespace n ON n.oid = t.relnamespace
             JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
             LEFT JOIN pg_attrdef d ON d.adrelid = t.oid AND d.adnum = a.attnum
             WHERE n.nspname = $1 AND t.relname::text = ANY($2) AND t.relkind IN ('r', 'p')
             ORDER BY t.relname, a.attnum;`,
      param,
    });
    columns.rows.forEach((row) => {
      const name = names.get(row.table_name)!;
      if (!out.has(name)) {
        out.set(name, {
          name,
          columns: [],
          primaryKey: [],
          unique: [],
          indexes: [],
          foreignKeys: [],
          checks: [],
        });
      }
      table(row.table_name).columns.push({
        name: row.name,
        type: row.type,
        nullable: row.nullable,
        default: row.default_value ?? undefined,
      });
    });

    const namesOf = (tableOid: string, list: string) =>
      `(SELECT array_agg(a.attname::text ORDER BY k.i)
        FROM unnest(${list}) WITH ORDINALITY k (n, i)
        LEFT JOIN pg_attribute a ON a.attrelid = ${tableOid} AND a.attnum = k.n AND k.n > 0)`;
    const constraints = await this.db.queryScript<any>({
      exec: `SELECT t.relname::text AS table_name, c.conname::text AS name, c.contype::text AS kind,
               pg_get_expr(c.conbin, c.conrelid) AS expression, c.confdeltype::text AS on_delete,
               ft.relname::text AS target, fn.nspname::text AS target_schema,
               ${namesOf('c.conrelid', 'c.conkey')} AS columns,
               ${namesOf('c.confrelid', 'c.confkey')} AS target_columns
             FROM pg_constraint c
             JOIN pg_class t ON t.oid = c.conrelid
             JOIN pg_namespace n ON n.oid = t.relnamespace
             LEFT JOIN pg_class ft ON ft.oid = c.confrelid
             LEFT JOIN pg_namespace fn ON fn.oid = ft.relnamespace
             WHERE n.nspname = $1 AND t.relname::text = ANY($2) AND c.contype IN ('p', 'u', 'f', 'c')
             ORDER BY c.conname;`,
      param,
    });
    constraints.rows.forEach((row) => {
      const state = table(row.table_name);
      const { name } = row;
      switch (row.kind) {
        case 'p':
          state.primaryKey = row.columns;
          break;
        case 'u':
          state.unique.push({ name, columns: row.columns });
          break;
        case 'c':
          state.checks.push({ name, expression: row.expression });
          break;
        default:
          state.foreignKeys.push({
            name,
            columns: row.columns,
            table: row.target,
            schema:
              row.target_schema === schema ? undefined : row.target_schema,
            references: row.target_columns,
            onDelete: deleteRules[row.on_delete],
          });
      }
    });

    const indexes = await this.db.queryScript<any>({
      exec: `SELECT t.relname::text AS table_name, x.relname::text AS name, i.indisunique AS is_unique,
               (i.indpred IS NOT NULL OR i.indexprs IS NOT NULL) AS special,
               ${namesOf('i.indrelid', 'i.indkey::int2[]')} AS columns
             FROM pg_index i
             JOIN pg_class t ON t.oid = i.indrelid
             JOIN pg_class x ON x.oid = i.indexrelid
             JOIN pg_namespace n ON n.oid = t.relnamespace
             WHERE n.nspname = $1 AND t.relname::text = ANY($2) AND NOT i.indisprimary
               AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid AND c.contype IN ('u', 'x'))
             ORDER BY x.relname;`,
      param,
    });
    indexes.rows.forEach((row) => {
      table(row.table_name).indexes.push({
        name: row.name,
        columns: row.columns.map((el: string | null) => el ?? ''),
        unique: row.is_unique,
        special: row.special,
      });
    });
    return out;
  }

  async change(before: TableState, after: TableState): Promise<void> {
    const actions: string[] = [
      ...without<{ name: string }>(before.foreignKeys, after.foreignKeys),
      ...without<{ name: string }>(before.unique, after.unique),
      ...without<{ name: string }>(before.checks, after.checks),
      ...PGSchema.changedKeys(before, after),
    ].map(({ name }) => `DROP CONSTRAINT ${name}`);

    after.columns.forEach((column) => {
      const old = before.columns.find((el) => el.name === column.name);
      if (!old) {
        return;
      }
      const alter = `ALTER COLUMN ${column.name}`;
      if (old.type !== column.type) {
        // The old default may not fit to the new type
        if (old.default !== undefined) {
          actions.push(`${alter} DROP DEFAULT`);
        }
        actions.push(
          `${alter} TYPE ${column.type} USING ${column.name}::${column.type}`,
        );
      }
      if (column.default !== undefined) {
        actions.push(`${alter} SET DEFAULT ${column.default}`);
      } else if (old.default !== undefined) {
        actions.push(`${alter} DROP DEFAULT`);
      }
      if (old.nullable !== column.nullable) {
        actions.push(`${alter} ${column.nullable ? 'DROP' : 'SET'} NOT NULL`);
      }
    });

    actions.push(
      ...without(after.unique, before.unique).map(
        (el) => `ADD ${uniqueSQL(this.db.dialect, el)}`,
      ),
      ...without(after.checks, before.checks).map(
        (el) => `ADD ${checkSQL(el)}`,
      ),
      ...[
        ...without(after.foreignKeys, before.foreignKeys),
        ...PGSchema.changedKeys(before, after),
      ].map(
        (el) => `ADD ${foreignKeySQL(this.db.dialect, this.db.schemaName, el)}`,
      ),
    );
    await this.run(
      actions.map(
        (el) => `ALTER TABLE ${this.db.schemaName}.${after.name} ${el};`,
      ),
    );
  }

  async rename(table: TableState, name: string): Promise<void> {
    const { schemaName } = this.db;
    const { rows } = await this.db.queryScript<{ name: string }>({
      exec: `SELECT conname::text AS name FROM pg_constraint
             WHERE conrelid = to_regclass($1) AND contype IN ('p', 'u', 'f', 'c');`,
      param: [`${schemaName}.${table.name}`],
    });
    // Otherwise they would be in the way of a new table with the old name
    const start = `${table.name}_`;
    const rename = (old: string) => `${name}_${old.substring(start.length)}`;
    const own = (el: { name: string }) =>
      el.name.startsWith(start) && rename(el.name).length <= 63;
    await this.run([
      `ALTER TABLE ${schemaName}.${table.name} RENAME TO ${name};`,
      ...rows
        .filter(own)
        .map(
          (el) =>
            `ALTER TABLE ${schemaName}.${name} RENAME CONSTRAINT ${el.name} TO ${rename(el.name)};`,
        ),
      ...table.indexes
        .filter(own)
        .map(
          (el) =>
            `ALTER INDEX ${schemaName}.${el.name} RENAME TO ${rename(el.name)};`,
        ),
    ]);
  }

  async normalizeTypes(types: string[]): Promise<string[]> {
    const parts = types.map((type) => {
      const size = /\(([^)]*)\)/.exec(type)?.[1]?.replace(/\s/g, '') ?? '';
      const name = type.trim().toLowerCase();
      return { name: serials[name] ?? name, size };
    });
    const { rows } = await this.db.queryScript<{ type: string | null }>({
      exec: `SELECT format_type(to_regtype(name)::oid, NULL) AS type
             FROM unnest($1::text[]) WITH ORDINALITY t (name, i) ORDER BY i;`,
      param: [parts.map((el) => el.name)],
    });
    return parts.map(({ name, size }, i) => {
      const type = rows[i]?.type;
      if (!type || type === '-') {
        return name;
      }
      return size ? `${type}(${size.replace(/,0$/, '')})` : type;
    });
  }

  async fillSerial(table: string, column: string): Promise<void> {
    await this.run([
      `ALTER TABLE ${this.db.schemaName}.${table} ADD COLUMN ${column} SERIAL;`,
    ]);
  }

  async convertToUTC(
    table: TableState,
    columns: string[],
    zone: string,
  ): Promise<void> {
    // Other types either know their time zone or have no time
    const local = columns.filter((column) =>
      table.columns.some(
        (el) =>
          el.name === column.toLowerCase() &&
          /^timestamp.*without time zone$/.test(el.type),
      ),
    );
    if (local.length > 0) {
      await this.db.runScripts({
        exec: `UPDATE ${this.db.schemaName}.${table.name}
               SET ${local.map((el) => `${el} = ${el} AT TIME ZONE $1 AT TIME ZONE 'UTC'`).join(', ')};`,
        param: [zone],
      });
    }
  }

  /** Foreign keys with the same name and another target or rule */
  private static changedKeys(
    before: TableState,
    after: TableState,
  ): ForeignKeyState[] {
    const text = (el: ForeignKeyState) =>
      JSON.stringify([el.table, el.schema, el.references, el.onDelete]);
    return after.foreignKeys.filter((el) =>
      before.foreignKeys.some(
        (old) => old.name === el.name && text(old) !== text(el),
      ),
    );
  }

  private async run(list: string[]): Promise<void> {
    await this.db.runScripts(...list.map((exec) => ({ exec, param: [] })));
  }
}
