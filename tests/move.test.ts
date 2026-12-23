import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import {
  Column,
  CoreDBUpdate,
  CoreEntity,
  CoreKernelModule,
  Entity,
  type ICoreKernel,
} from '@grandlinex/core';
import { TestKernel } from '@grandlinex/core/dev';
import { PGCon } from '../src/index.js';

@Entity('Board')
class Board extends CoreEntity {
  @Column({ dataType: 'string', unique: true })
  name: string;

  @Column({ dataType: 'date' })
  created: Date;

  @Column({ dataType: 'boolean' })
  active: boolean;

  constructor(name = '') {
    super();
    this.name = name;
    this.created = new Date();
    this.active = false;
  }
}

@Entity('Card')
class Card extends CoreEntity {
  @Column({
    dataType: 'string',
    foreignKey: { key: 'e_id', relation: 'board' },
  })
  board: string;

  @Column({ dataType: 'long' })
  num: number;

  @Column({ dataType: 'json', canBeNull: true })
  note: any;

  constructor(board = '') {
    super();
    this.board = board;
    this.num = 1;
    this.note = null;
  }
}

@Entity('Member')
class Member extends CoreEntity {
  @Column({ dataType: 'string', unique: true })
  name: string;

  constructor(name = '') {
    super();
    this.name = name;
  }
}

class Mod extends CoreKernelModule<ICoreKernel<any>, any, null, null, null> {
  async initModule(): Promise<void> {
    this.debug('init');
  }
}

const file = path.join(import.meta.dirname, 'fixtures', 'version-3.sql');
const run = `mv${Date.now().toString(36)}`;
let count = 0;
let task: string;
/** Module and app have the same name */
let shop: string;

const createKernel = (move: boolean) => {
  const kernel = new TestKernel('TestKernel', shop, import.meta.dirname);
  if (move) {
    kernel.getConfigStore().set('DB_MOVE_TO_PREFIX', 'true');
  }
  return kernel;
};

const create = (kernel: TestKernel, version = '1') => {
  const tasks = new PGCon(new Mod(task, kernel), version);
  tasks.registerEntity(new Board());
  tasks.registerEntity(new Card());
  const members = new PGCon(new Mod(shop, kernel), version);
  members.registerEntity(new Member());
  return { tasks, members };
};

let admin: PGCon;
const query = async (exec: string, param: any[] = []) =>
  (await admin.queryScript<any>({ exec, param })).rows;

beforeAll(async () => {
  const kernel = new TestKernel('TestKernel', `${run}_admin`, '');
  admin = new PGCon(new Mod('admin', kernel), '0');
  await admin.start();
});

beforeEach(async () => {
  count += 1;
  task = `${run}_task${count}`;
  shop = `${run}_shop${count}`;
  await query(
    readFileSync(file, 'utf8')
      .replace(/\btask\b/g, task)
      .replace(/\bshop\b/g, shop),
  );
});

afterAll(async () => {
  const schemas = await query(
    'SELECT nspname::text AS name FROM pg_namespace WHERE starts_with(nspname, $1);',
    [run],
  );
  for (const { name } of schemas) {
    await query(`DROP SCHEMA ${name} CASCADE;`);
  }
  await admin.disconnect();
});

const relations = async (schema: string) =>
  (
    await query(
      'SELECT relname::text AS name FROM pg_class WHERE relnamespace = to_regnamespace($1) ORDER BY 1;',
      [schema],
    )
  ).map((el) => el.name);

test('without the setting the start fails and nothing changes', async () => {
  const before = [await relations(task), await relations(shop)];
  const { tasks, members } = create(createKernel(false));
  await expect(tasks.start()).rejects.toThrow('DB_MOVE_TO_PREFIX=true');
  await expect(members.start()).rejects.toThrow('DB_MOVE_TO_PREFIX=true');
  expect([await relations(task), await relations(shop)]).toEqual(before);
  // The pool is closed
  expect(await tasks.disconnect()).toBe(false);
});

test.each([
  ['at the same time', 'both'],
  ['the module with the name of the app first', 'shop'],
  ['the other module first', 'task'],
])('moves everything, %s', async (_, order) => {
  class AddColor extends CoreDBUpdate<any> {
    constructor(db: any) {
      super('1', '2', db);
    }

    async perform(): Promise<boolean> {
      await this.addColumn('Board', 'color', {
        column: { dataType: 'string', canBeNull: true },
      });
      return true;
    }
  }
  const kernel = createKernel(true);
  const { tasks } = create(kernel, '2');
  tasks.setUpdateChain(new AddColor(tasks));
  const { members } = create(kernel);
  if (order === 'both') {
    await Promise.all([tasks.start(), members.start()]);
  } else {
    const list = order === 'shop' ? [members, tasks] : [tasks, members];
    for (const el of list) {
      await el.start();
    }
  }

  expect(tasks.getNew()).toBe(false);
  expect(await tasks.getCurrenDBVersion()).toBe('2');
  expect((await tasks.getConfig('own'))?.c_value).toBe('yes');
  expect(await relations(task)).toEqual([]);
  expect(await query('SELECT to_regnamespace($1) AS s;', [task])).toEqual([
    { s: null },
  ]);
  // Also names of constraints and indexes
  expect(await relations(shop)).toEqual(
    [
      ...[
        'config',
        'config_pkey',
        'member',
        'member_name_key',
        'member_pkey',
      ].map((el) => `${shop}_${el}`),
      ...[
        'board',
        'board_name_key',
        'board_pkey',
        'by_num',
        'card',
        'card_pkey',
        'config',
        'config_pkey',
        'log',
        'log_id_seq',
        'log_pkey',
        'names',
        'upper_names',
      ].map((el) => `${task}_${el}`),
    ].sort(),
  );
  expect(await tasks.getSchema().compare()).toEqual([]);
  expect(await members.getSchema().compare()).toEqual([]);

  const boards = tasks.getEntityWrapper<Board>('Board');
  const cards = tasks.getEntityWrapper<Card>('Card');
  expect(await boards.getObjById('b1')).toMatchObject({
    name: 'first',
    active: true,
  });
  expect(await cards.getObjById('c1')).toMatchObject({ board: 'b1', num: 5 });
  await expect(boards.delete('b1')).rejects.toThrow();
  await expect(cards.createObject(new Card('missing'))).rejects.toThrow();
  expect(
    await members.getEntityWrapper<Member>('Member').getObjById('m1'),
  ).toMatchObject({ name: 'ann' });

  // Counter, default with a type of its own, trigger and view on a view
  const schema = tasks.getSchema();
  expect(
    await schema.sql`INSERT INTO ${schema.tableName('log')} (x) VALUES (${'c'}) RETURNING id, x, mood::text;`,
  ).toEqual([{ id: 3, x: 'c!', mood: 'good' }]);
  expect(
    await schema.sql`SELECT * FROM ${schema.tableName('upper_names')};`,
  ).toEqual([{ name: 'FIRST' }]);
  await tasks.disconnect();
  await members.disconnect();

  // And the next start does not need the setting
  const next = create(createKernel(false), '2');
  await next.tasks.start();
  expect(await next.tasks.getEntityWrapper('Board').count()).toBe(1);
  await next.tasks.disconnect();
});

test('an error in between undoes the move', async () => {
  // In the way of the new name
  await query(`CREATE TABLE ${shop}.${task}_log (id INT);`);
  const before = [await relations(task), await relations(shop)];
  const { tasks } = create(createKernel(true));
  await expect(tasks.start()).rejects.toThrow('already exists');
  await tasks.disconnect();
  expect([await relations(task), await relations(shop)]).toEqual(before);
});
