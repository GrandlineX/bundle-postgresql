import { describe, expect, test, vi } from 'vitest';
import { CoreKernelModule, type ICoreKernel } from '@grandlinex/core';
import { TestKernel, TestLib } from '@grandlinex/core/dev';
import { PGCon } from '../src/index.js';

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, null, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const createKernel = () =>
  new TestKernel('TestKernel', 'tkernel', import.meta.dirname);
// Other tests use the same schema at the same time
const drop = async (db: any) => {
  const { rows } = await db.queryScript({
    exec: `SELECT relname::text AS name FROM pg_class
           WHERE relnamespace = $1::regnamespace AND relkind = 'r' AND starts_with(relname, $2);`,
    param: [db.schemaName, `${db.prefix}_`],
  });
  for (const { name } of rows) {
    await db.runScripts({
      exec: `DROP TABLE ${db.schemaName}.${name} CASCADE;`,
      param: [],
    });
  }
};

const options: Parameters<typeof TestLib.testTransaction>[0] = {
  kernel: createKernel(),
  create: (mod, version) => new PGCon(mod, version),
  cleanUp: drop,
};
TestLib.testTransaction(options);
TestLib.testSQL(options);
TestLib.testQuery(options);
TestLib.testQueue(options);
TestLib.testSchema(options);

const run = `pool_${Date.now().toString(36)}`;

async function createTwo(name: string, setup?: (kernel: TestKernel) => void) {
  const kernel = createKernel();
  setup?.(kernel);
  const a = new PGCon(new Mod(`${run}_${name}_a`, kernel), '0');
  const b = new PGCon(new Mod(`${run}_${name}_b`, kernel), '0');
  // At the same time, as the kernel does it
  await Promise.all([a.start(), b.start()]);
  return { a, b, pool: a.getRawDBObject()! };
}

describe('shared pool', () => {
  test('is used by all modules and closed by the last one', async () => {
    const { a, b, pool } = await createTwo('shared');
    expect(b.getRawDBObject()).toBe(pool);
    await drop(a);
    expect(await a.disconnect()).toBe(true);
    expect(await a.disconnect()).toBe(false);
    expect(pool.ended).toBe(false);
    await expect(a.getConfig('dbversion')).rejects.toThrow('Not connected');
    expect(await b.getCurrenDBVersion()).toBe('0');
    await drop(b);
    expect(await b.disconnect()).toBe(true);
    expect(pool.ended).toBe(true);
    // And opened again
    await b.start();
    expect(b.getRawDBObject()).not.toBe(pool);
    await drop(b);
    await b.disconnect();
  });

  test('every kernel has its own one', async () => {
    const one = await createTwo('one');
    const two = await createTwo('two');
    expect(one.pool).not.toBe(two.pool);
    for (const db of [one.a, one.b, two.a, two.b]) {
      await drop(db);
      await db.disconnect();
    }
  });

  test('POSTGRES_MAX_CON applies to all modules together', async () => {
    const { a, b, pool } = await createTwo('max', (kernel) =>
      kernel.getConfigStore().set('POSTGRES_MAX_CON', '1'),
    );
    expect(pool.options.max).toBe(1);
    // A single connection is enough for a transaction over two modules
    await a.transaction(async () => {
      await a.setConfig('x', '1');
      await b.setConfig('x', '1');
    });
    expect(pool.totalCount).toBe(1);
    await drop(a);
    await drop(b);
    await a.disconnect();
    await b.disconnect();
  });

  test('POSTGRES_DATABASE selects the database', async () => {
    const current = async (db: PGCon) =>
      (await db.getRawDBObject()!.query('SELECT current_database() AS name;'))
        .rows[0].name;
    // This database exists on every server
    const other = await createTwo('other', (kernel) =>
      kernel.getConfigStore().set('POSTGRES_DATABASE', 'postgres'),
    );
    expect(await current(other.a)).toBe('postgres');
    await drop(other.a);
    await drop(other.b);
    await other.a.disconnect();
    await other.b.disconnect();
  });

  test('a transaction covers all modules', async () => {
    const { a, b, pool } = await createTwo('both');
    await expect(
      a.transaction(async () => {
        await a.setConfig('x', '1');
        await b.setConfig('x', '1');
        expect(b.isInTransaction()).toBe(true);
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await a.configExist('x')).toBe(false);
    expect(await b.configExist('x')).toBe(false);
    // All connections are back in the pool
    expect(pool.idleCount).toBe(pool.totalCount);
    await drop(a);
    await drop(b);
    await a.disconnect();
    await b.disconnect();
  });
});

describe('PostgreSQL', () => {
  test('a caught error does not lose changes without notice', async () => {
    const { a, b } = await createTwo('caught');
    await expect(
      a.transaction(async () => {
        await a.setConfig('x', '1');
        await a
          .runScripts({ exec: 'SELECT * FROM missing;', param: [] })
          .catch(() => {});
      }),
    ).rejects.toThrow('was undone');
    expect(await a.configExist('x')).toBe(false);
    await drop(a);
    await drop(b);
    await a.disconnect();
    await b.disconnect();
  });

  test('losing the connection fails the transaction, not the process', async () => {
    const { a, b, pool } = await createTwo('lost');
    const after = vi.fn(async () => {});
    await expect(
      a.transaction(async () => {
        await a.afterTransaction(after);
        const { rows } = await a.queryScript<{ pid: number }>({
          exec: 'SELECT pg_backend_pid() AS pid;',
          param: [],
        });
        // Not part of the transaction
        await pool.query('SELECT pg_terminate_backend($1);', [rows[0]?.pid]);
        await new Promise((resolve) => {
          setTimeout(resolve, 50);
        });
        await a.setConfig('x', '1');
      }),
    ).rejects.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    // The broken connection is not used again
    await a.transaction(() => a.setConfig('x', '2'));
    expect((await a.getConfig('x'))?.c_value).toBe('2');
    await drop(a);
    await drop(b);
    await a.disconnect();
    await b.disconnect();
  });
});
