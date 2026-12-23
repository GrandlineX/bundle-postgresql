import { constraintName, MAX_NAME } from '@grandlinex/core';
import type PGCon from './PGCon.js';

/** An object in the schema of a module */
interface Item {
  name: string;
  /** Table of a constraint */
  owner: string | null;
  kind: string;
  /** Moves together with its table */
  follows: boolean;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

const kinds: Record<string, string> = {
  r: 'TABLE',
  p: 'TABLE',
  f: 'FOREIGN TABLE',
  v: 'VIEW',
  m: 'MATERIALIZED VIEW',
  S: 'SEQUENCE',
  type: 'TYPE',
  routine: 'ROUTINE',
};

/** Not those that belong to an extension */
const notExtension = (catalog: string, oid: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = '${catalog}'::regclass AND e.objid = ${oid} AND e.deptype = 'e')`;

/**
 * Moves the tables of a module from version 3, with a schema for each module, to the
 * schema of the app. Everything is renamed, nothing is copied.
 */
export default class PGMove {
  private readonly db: PGCon<any, any, any, any, any>;

  /** In version 3 the schema had the name of the module */
  private readonly from: string;

  constructor(db: PGCon<any, any, any, any, any>) {
    this.db = db;
    this.from = db.getModule().getName().toLowerCase();
  }

  async find(): Promise<string | null> {
    const rows = await this.query(
      `SELECT 1 FROM pg_attribute a
       JOIN pg_class t ON t.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = $1 AND t.relname = 'config' AND t.relkind = 'r' AND a.attname = 'c_key';`,
      [this.from],
    );
    return rows.length > 0 ? `the schema ${this.from}` : null;
  }

  async move(): Promise<void> {
    await this.db.transaction(async () => {
      // Another process may do the same
      await this.query(`SELECT pg_advisory_xact_lock(hashtext($1));`, [
        `grandlinex:${this.db.schemaName}`,
      ]);
      if (!(await this.find())) {
        return;
      }
      await this.moveAll();
      if (this.from !== this.db.schemaName) {
        await this.dropSchema();
      }
    });
  }

  private async moveAll(): Promise<void> {
    const { schemaName, prefix } = this.db;
    const stay = await this.getOthers();
    const isMine = (name: string) =>
      !stay.some((other) => name.startsWith(`${other}_`));
    const lost = this.db
      .getEntityWrappers()
      .map((el) => el.getTableName())
      .filter((name) => !isMine(name));
    if (lost.length > 0) {
      throw new Error(
        `Cannot tell if ${lost.join(', ')} belongs to the module ${prefix} or to another one. Rename the table before you move it`,
      );
    }
    const from = quote(this.from);

    // Every module has a "config_pkey", so rename before moving. Renaming a constraint
    // also renames its index.
    for (const { name, owner } of await this.getConstraints()) {
      if (isMine(owner!)) {
        await this.run(
          `ALTER TABLE ${from}.${quote(owner!)} RENAME CONSTRAINT ${quote(name)} TO ${quote(this.newName(name))};`,
        );
      }
    }
    for (const { name, owner } of await this.getIndexes()) {
      if (isMine(owner!)) {
        await this.run(
          `ALTER INDEX ${from}.${quote(name)} RENAME TO ${quote(this.newName(name))};`,
        );
      }
    }

    const items = (await this.getItems()).filter((el) => isMine(el.name));
    for (const { name, kind, owner, follows } of items) {
      const type = kinds[kind]!;
      const target = `${prefix}_${name}`;
      if (target.length > MAX_NAME) {
        throw new Error(
          `The name ${target} is longer than ${MAX_NAME} characters. Set a shorter prefix`,
        );
      }
      // Functions can have the same name with other arguments
      const args = kind === 'routine' ? `(${owner ?? ''})` : '';
      await this.run(
        `ALTER ${type} ${from}.${quote(name)}${args} RENAME TO ${quote(target)};`,
      );
      if (!follows && this.from !== schemaName) {
        await this.run(
          `ALTER ${type} ${from}.${quote(target)}${args} SET SCHEMA ${schemaName};`,
        );
      }
      this.db.log(
        `Moved ${type.toLowerCase()} ${this.from}.${name} to ${schemaName}.${target}`,
      );
      if (kind === 'routine') {
        this.db.warn(
          `Check the function ${schemaName}.${target}, its code may still use old names`,
        );
      }
    }
  }

  /**
   * If a module has the name of the app, its old schema is also the new one. Then
   * tables of other modules can be there already. Returns their prefixes.
   */
  private async getOthers(): Promise<string[]> {
    if (this.from !== this.db.schemaName) {
      return [];
    }
    const rows = await this.query(
      `SELECT left(t.relname::text, -7) AS name FROM pg_class t
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attname = 'c_key'
       WHERE n.nspname = $1 AND t.relkind = 'r' AND t.relname::text LIKE '%\\_config';`,
      [this.from],
    );
    return rows.map((el) => el.name);
  }

  private async getConstraints(): Promise<Item[]> {
    return this.query(
      `SELECT c.conname::text AS name, t.relname::text AS owner FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = $1 AND c.contype IN ('p', 'u', 'f', 'c', 'x') AND c.coninhcount = 0
         AND ${notExtension('pg_class', 't.oid')}
       ORDER BY t.relname, c.conname;`,
      [this.from],
    );
  }

  private async getIndexes(): Promise<Item[]> {
    return this.query(
      `SELECT x.relname::text AS name, t.relname::text AS owner FROM pg_index i
       JOIN pg_class x ON x.oid = i.indexrelid
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = $1 AND t.relkind IN ('r', 'p', 'm')
         AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.oid AND c.contype IN ('p', 'u', 'x'))
         AND ${notExtension('pg_class', 't.oid')}
       ORDER BY t.relname, x.relname;`,
      [this.from],
    );
  }

  private async getItems(): Promise<Item[]> {
    return this.query(
      `SELECT * FROM (
         SELECT t.relname::text AS name, NULL::text AS owner, t.relkind::text AS kind,
           EXISTS (SELECT 1 FROM pg_depend d WHERE t.relkind = 'S' AND d.classid = 'pg_class'::regclass
             AND d.objid = t.oid AND d.deptype IN ('a', 'i') AND d.refclassid = 'pg_class'::regclass) AS follows
         FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = $1 AND t.relkind IN ('r', 'p', 'f', 'v', 'm', 'S') AND ${notExtension('pg_class', 't.oid')}
         UNION ALL
         SELECT y.typname::text, NULL, 'type', false
         FROM pg_type y JOIN pg_namespace n ON n.oid = y.typnamespace
         LEFT JOIN pg_class t ON t.oid = y.typrelid
         WHERE n.nspname = $1 AND (y.typtype IN ('e', 'd', 'r') OR t.relkind = 'c') AND ${notExtension('pg_type', 'y.oid')}
         UNION ALL
         SELECT p.proname::text, pg_get_function_identity_arguments(p.oid), 'routine', false
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = $1 AND ${notExtension('pg_proc', 'p.oid')}
           AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'i')
       ) items ORDER BY kind <> 'S', name;`,
      [this.from],
    );
  }

  private async dropSchema(): Promise<void> {
    const rows = await this.query(
      `SELECT 1 FROM pg_depend d
       WHERE d.refclassid = 'pg_namespace'::regclass AND d.deptype = 'n'
         AND d.refobjid = (SELECT oid FROM pg_namespace WHERE nspname = $1) LIMIT 1;`,
      [this.from],
    );
    if (rows.length > 0) {
      this.db.warn(`The schema ${this.from} is not empty and stays`);
      return;
    }
    await this.run(`DROP SCHEMA ${quote(this.from)};`);
  }

  /** Same names as in a new database, those that are too long are cut */
  private newName(name: string): string {
    const target = `${this.db.prefix}_${name}`;
    return target.length > MAX_NAME
      ? constraintName(target, [], 'key')
      : target;
  }

  private async query(exec: string, param: unknown[]): Promise<any[]> {
    return (await this.db.queryScript<any>({ exec, param })).rows;
  }

  private async run(exec: string): Promise<void> {
    await this.db.runScripts({ exec, param: [] });
  }
}
