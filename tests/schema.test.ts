import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  Column,
  CoreDBUpdate,
  CoreEntity,
  CoreKernelModule,
  Entity,
  type ICoreKernel,
} from '@grandlinex/core';
import { TestKernel } from '@grandlinex/core/dev';
import { PGCon, PGUpdate } from '../src/index.js';

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, null, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

@Entity('Meeting')
class Meeting extends CoreEntity {
  @Column({ dataType: 'date' })
  startsAt: Date;

  @Column({ dataType: 'date', canBeNull: true })
  endsAt: Date | null;

  @Column({ dataType: 'date', canBeNull: true, dbType: 'TIMESTAMPTZ' })
  zoned: Date | null;

  @Column({ dataType: 'string', canBeNull: true })
  note: string | null;

  constructor() {
    super();
    this.startsAt = new Date();
    this.endsAt = null;
    this.zoned = null;
    this.note = null;
  }
}

const kernel = new TestKernel('TestKernel', 'tkernel', import.meta.dirname);
const name = `dates_${process.pid}_${Date.now()}`;
kernel.getConfigStore().set('DB_SCHEMA', name);

function create(version: string) {
  const db = new PGCon(new Mod(name, kernel), version);
  db.registerEntity(new Meeting());
  return db;
}

describe('convertDatesToUTC', () => {
  beforeAll(async () => {
    const db = create('0');
    await db.start();
    const insert = db.getSchema();
    const table = insert.tableName('Meeting');
    // Summer, winter, and a value that is null
    await insert.sql`INSERT INTO ${table} (e_id, startsAt, endsAt, zoned) VALUES
      ('summer', '2024-07-01 14:00', '2024-07-01 15:00', '2024-07-01 12:00+00'),
      ('winter', '2024-01-01 13:00', NULL, NULL);`;
    await db.disconnect();
  });

  test('uses the offset of each date and skips fields', async () => {
    class Convert extends CoreDBUpdate<any> {
      constructor(db: PGCon) {
        super('0', '1', db);
      }

      async perform(): Promise<boolean> {
        await this.convertDatesToUTC('Europe/Berlin', { Meeting: ['endsAt'] });
        return true;
      }
    }
    const db = create('1');
    db.setUpdateChain(new Convert(db));
    await db.start();
    const meetings = db.getEntityWrapper<Meeting>('Meeting');
    expect(await meetings.getObjById('summer')).toMatchObject({
      startsAt: new Date('2024-07-01T12:00:00.000Z'),
      endsAt: new Date('2024-07-01T15:00:00.000Z'),
      zoned: new Date('2024-07-01T12:00:00.000Z'),
    });
    expect(await meetings.getObjById('winter')).toMatchObject({
      startsAt: new Date('2024-01-01T12:00:00.000Z'),
      endsAt: null,
    });
    await db.disconnect();
  });

  test('an unknown zone or entity changes nothing', async () => {
    const db = create('1');
    await db.start();
    await expect(
      db.getSchema().convertDatesToUTC('Europe/Nowhere'),
    ).rejects.toThrow('Europe/Nowhere');
    await expect(
      db.getSchema().convertDatesToUTC('UTC', { Meting: ['startsAt'] }),
    ).rejects.toThrow('Unknown entity: Meting');
    await db.disconnect();
  });
});

test('PGUpdate still works, also if the table exists', async () => {
  class Old extends PGUpdate {
    constructor(db: PGCon) {
      super('1', '2', db);
    }

    async perform(): Promise<boolean> {
      expect(await this.initNewTable('Meeting')).toBe(true);
      return true;
    }
  }
  const db = create('2');
  db.setUpdateChain(new Old(db));
  await db.start();
  expect(await db.getEntityWrapper('Meeting').getObjList()).toHaveLength(2);
  await db.disconnect();
});

afterAll(async () => {
  const db = create('2');
  await db.start();
  await db.runScripts({
    exec: `DROP SCHEMA ${name} CASCADE;`,
    param: [],
  });
  await db.disconnect();
});
