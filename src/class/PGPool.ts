import {
  type CoreElement,
  CoreTransactions,
  type ILogChannel,
} from '@grandlinex/core';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

interface SharedPool {
  pool: Pool;
  users: Set<CoreElement>;
}

const pools = new WeakMap<object, SharedPool>();

const transactions = new WeakMap<Pool, CoreTransactions<PoolClient>>();

/**
 * Get the pool of the kernel. The first connection opens it with its config.
 */
export function openPool(user: CoreElement, config: PoolConfig): Pool {
  const kernel = user.getKernel();
  let shared = pools.get(kernel);
  if (!shared) {
    const pool = new Pool(config);
    // Without this, losing an idle connection ends the process. The pool opens a
    // new one with the next query.
    pool.on('error', (e) => user.error('Lost idle connection', e));
    shared = { pool, users: new Set() };
    pools.set(kernel, shared);
  }
  shared.users.add(user);
  return shared.pool;
}

/**
 * Give the pool back. The last connection closes it.
 * @returns false if the connection did not use the pool
 */
export async function releasePool(user: CoreElement): Promise<boolean> {
  const kernel = user.getKernel();
  const shared = pools.get(kernel);
  if (!shared?.users.delete(user)) {
    return false;
  }
  if (shared.users.size === 0) {
    pools.delete(kernel);
    await shared.pool.end();
  }
  return true;
}

/**
 * The transactions of a pool, all modules that use the pool share them
 */
export function transactionsOf(
  pool: Pool,
  log: ILogChannel,
): CoreTransactions<PoolClient> {
  const known = transactions.get(pool);
  if (known) {
    return known;
  }
  // A lost connection also rejects the running query. Without a listener the event
  // would end the process.
  const onLost = (e: Error) => log.error('Lost connection', e);

  const created = new CoreTransactions<PoolClient>({
    async begin() {
      const client = await pool.connect();
      client.on('error', onLost);
      try {
        await client.query('BEGIN');
      } catch (e) {
        client.off('error', onLost);
        client.release(true);
        throw e;
      }
      return client;
    },
    async commit(client) {
      // After a failed query PostgreSQL answers COMMIT with a rollback, not an error
      const { command } = await client.query('COMMIT');
      if (command !== 'COMMIT') {
        throw new Error(
          'The transaction was undone because one of its queries failed',
        );
      }
    },
    async rollback(client) {
      await client.query('ROLLBACK');
    },
    async execute(client, sql) {
      await client.query(sql);
    },
    async end(client, broken) {
      client.off('error', onLost);
      client.release(broken);
    },
    onError: (message, error) => log.error(message, error),
  });
  transactions.set(pool, created);
  return created;
}
