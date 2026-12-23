import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  Column,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  Entity,
  type ICoreKernel,
} from '@grandlinex/core';
import { TestKernel } from '@grandlinex/core/dev';
import { Pool } from 'pg';
import { PGCon, PGUpdate } from '../src/index.js';

// Has to be set before the first date is used
process.env.TZ = 'Europe/Berlin';

@Entity('Meeting')
class Meeting extends CoreEntity {
  @Column({ dataType: 'string' })
  name: string;

  @Column({ dataType: 'date', canBeNull: true })
  time: Date | null;

  constructor(name = '', time: Date | null = null) {
    super();
    this.name = name;
    this.time = time;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, null, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const kernel = new TestKernel('TestKernel', 'tkernel', import.meta.dirname);
// The schema has the name of the module, so every run uses its own
const schema = `fixes_${process.pid}_${Date.now()}`;

function createDb(version = '0') {
  const db = new PGCon(new Mod(schema, kernel), version);
  return { db, meetings: db.registerEntity(new Meeting()) };
}

const summer = new Date('2026-07-01T10:00:00.000Z');
const winter = new Date('2026-01-01T10:00:00.000Z');

let db: PGCon;
let meetings: CoreEntityWrapper<Meeting>;

beforeAll(async () => {
  ({ db, meetings } = createDb());
  await db.start();
  await meetings.createObject(new Meeting('summer', summer));
  await meetings.createObject(new Meeting('winter', winter));
  await meetings.createObject(new Meeting('open'));
});

afterAll(async () => {
  await db.runScripts({ exec: `DROP SCHEMA ${schema} CASCADE;`, param: [] });
  await db.disconnect();
});

const names = async (search: any) =>
  (await meetings.getObjList({ search })).map((el) => el.name).sort();

describe('dates outside of UTC', () => {
  test('the process does not run in UTC', () => {
    expect(summer.getHours()).toBe(12);
    expect(winter.getHours()).toBe(11);
  });

  test.each([
    ['summer', summer, '2026-07-01 10:00:00'],
    ['winter', winter, '2026-01-01 10:00:00'],
  ])('%s is stored in UTC, read and found', async (name, time, stored) => {
    const { rows } = await db.queryScript<{ time: string }>({
      exec: `SELECT time::text AS time FROM ${schema}.meeting WHERE name = $1;`,
      param: [name],
    });
    expect(rows[0]?.time).toBe(stored);
    expect((await meetings.findObj({ name }))?.time).toEqual(time);
    expect(await names({ time })).toEqual([name]);
    expect(await names({ time: { mode: 'in', value: [time] } })).toEqual([
      name,
    ]);
    const second = 1000;
    expect(
      await names({
        time: {
          mode: 'between',
          value: [
            new Date(time.getTime() - second),
            new Date(time.getTime() + second),
          ],
        },
      }),
    ).toEqual([name]);
  });
});

test('old dates can be converted as described in MIGRATION.md', async () => {
  await db.runScripts(
    { exec: `CREATE TABLE ${schema}.old (time TIMESTAMP);`, param: [] },
    {
      exec: `INSERT INTO ${schema}.old VALUES ('2026-07-01 12:00:00'), ('2026-01-01 11:00:00'), (NULL);`,
      param: [],
    },
    {
      exec: `UPDATE ${schema}.old SET time = time AT TIME ZONE 'Europe/Berlin' AT TIME ZONE 'UTC';`,
      param: [],
    },
  );
  const { rows } = await db.queryScript<{ time: Date | null }>({
    exec: `SELECT time FROM ${schema}.old ORDER BY time DESC NULLS LAST;`,
    param: [],
  });
  expect(rows.map((el) => el.time)).toEqual([summer, winter, null]);
});

describe('search with an empty list', () => {
  test('in finds nothing', async () => {
    expect(await names({ name: { mode: 'in', value: [] } })).toEqual([]);
    expect(await meetings.count({ name: { mode: 'in', value: [] } })).toBe(0);
  });

  test('notIn finds everything', async () => {
    const all = { mode: 'notIn', value: [] };
    expect(await names({ name: all })).toEqual(['open', 'summer', 'winter']);
    // NULL as well
    expect(await names({ time: all })).toEqual(['open', 'summer', 'winter']);
    // The numbers of the other parameters stay right
    expect(await names({ time: all, name: 'open' })).toEqual(['open']);
  });
});

describe('errors', () => {
  test('runScripts throws and does not run the rest', async () => {
    await expect(
      db.runScripts(
        { exec: `SELECT * FROM ${schema}.missing;`, param: [] },
        { exec: `DELETE FROM ${schema}.meeting;`, param: [] },
      ),
    ).rejects.toThrow('missing');
    expect(await meetings.count()).toBe(3);
  });

  test('entities throw if the table is missing', async () => {
    const other = new PGCon(new Mod(`${schema}_none`, kernel), '0');
    other.db = db.getRawDBObject();
    const none = other.registerEntity(new Meeting());
    await expect(none.getObjById('1')).rejects.toThrow();
    await expect(none.getObjList({})).rejects.toThrow();
    await expect(none.count()).rejects.toThrow();
    await expect(none.delete('1')).rejects.toThrow();
  });

  test('a failed update keeps the old version', async () => {
    class Wrong extends PGUpdate {
      constructor(next: PGCon) {
        super('0', '1', next);
      }

      async perform() {
        return this.alterTableAddColumn('Missing', 'note', 'TEXT', false);
      }
    }
    class WrongDelete extends PGUpdate {
      constructor(next: PGCon) {
        super('0', '1', next);
      }

      async perform() {
        return this.alterTableDeleteColumn('Meeting', 'missing');
      }
    }
    for (const Update of [Wrong, WrongDelete]) {
      const { db: next } = createDb('1');
      next.setUpdateChain(new Update(next));
      await expect(next.start()).rejects.toThrow('missing');
      await next.disconnect();
      expect(await db.getCurrenDBVersion()).toBe('0');
    }
  });

  test('a lost idle connection does not end the process', async () => {
    const { db: idle } = createDb();
    await idle.start();
    const { rows } = await idle.queryScript<{ pid: number }>({
      exec: 'SELECT pg_backend_pid() AS pid;',
      param: [],
    });
    const pool = idle.getRawDBObject() as Pool;
    const error = vi.fn();
    pool.once('error', error);
    expect(pool.listenerCount('error')).toBeGreaterThan(1);
    await db.runScripts({
      exec: 'SELECT pg_terminate_backend($1);',
      param: [rows[0]?.pid],
    });
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(await idle.getCurrenDBVersion()).toBe('0');
    await idle.disconnect();
  });
});
