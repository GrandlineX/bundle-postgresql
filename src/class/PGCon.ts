import {
  CoreEntity,
  CoreSQLCon,
  type CoreTransactions,
  getColumnMeta,
  type ICoreCache,
  type ICoreClient,
  type ICoreKernel,
  type ICoreKernelModule,
  type ICorePresenter,
  type IDataBase,
  type RawQuery,
  type RawQueryResult,
} from '@grandlinex/core';
import moment from 'moment';
import pg, {
  type Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultBase,
} from 'pg';
import { mappingWithDataType, postgresDialect } from '../util/index.js';
import { openPool, releasePool, transactionsOf } from './PGPool.js';

type PGDBType = Pool;

/**
 * PGCon is a PostgreSQL database connection implementation that extends {@link CoreSQLCon} and implements {@link IDataBase}.
 *
 * All connections of a kernel share one pool.
 *
 * @template K - Core kernel type extending {@link ICoreKernel<any>}
 * @template T - Data base type extending {@link IDataBase<any, any>} or null
 * @template P - Core client type extending {@link ICoreClient} or null
 * @template C - Core cache type extending {@link ICoreCache} or null
 * @template X - Core presenter type extending {@link ICorePresenter<any>} or null
 * @extends CoreSQLCon<PGDBType, QueryResult | null, K, T, P, C, X>
 * @implements IDataBase<PGDBType, QueryResult | null, K, T, P, C, X>
 */
export default class PGCon<
    K extends ICoreKernel<any> = ICoreKernel<any>,
    T extends IDataBase<any, any> | null = any,
    P extends ICoreClient | null = any,
    C extends ICoreCache | null = any,
    X extends ICorePresenter<any> | null = any,
  >
  extends CoreSQLCon<PGDBType, QueryResult, QueryResultBase, K, T, P, C, X>
  implements IDataBase<PGDBType, QueryResult, QueryResultBase, K, T, P, C, X>
{
  /** The pool of the kernel, other modules use it as well */
  db: PGDBType | null;

  printLog: boolean;

  protected readonly dialect = postgresDialect;

  constructor(
    module: ICoreKernelModule<any, any, any, any, any>,
    dbversion: string,
    printLog = false,
  ) {
    super(dbversion, module.getName(), module);

    this.db = null;
    this.printLog = printLog;
    // Dates are written and read in UTC, whatever the time zone of the process is
    pg.types.setTypeParser(1114, (str) => moment.utc(str).toDate());
    pg.defaults.parseInputDatesAsUTC = true;
  }

  protected getTransactions(): CoreTransactions<PoolClient> {
    return transactionsOf(this.getPool(), this);
  }

  protected affectedRows(result: QueryResult): number {
    return result.rowCount ?? 0;
  }

  /** True even if there was nothing to delete */
  protected isDeleted(): boolean {
    return true;
  }

  transformEntityKeys<E extends CoreEntity>(entity: E): string {
    const keys: (keyof E)[] = Object.keys(entity) as (keyof E)[];
    const out: string[] = [];

    keys.forEach((key) => {
      const meta = getColumnMeta(entity, key);
      if (meta?.dataType) {
        mappingWithDataType(meta, out, key, this.schemaName);
      } else {
        const type = typeof entity[key];
        switch (type) {
          case 'bigint':
          case 'number':
            out.push(`${String(key)} INT`);
            break;
          case 'string':
            out.push(`${String(key)} TEXT`);
            break;
          default:
            break;
        }
      }
    });

    return out.join(',\n');
  }

  async connect(): Promise<boolean> {
    const store = this.getConfigStore();
    const host = store.get('DBPATH');
    const port = store.get('DBPORT');
    const password = store.get('POSTGRES_PASSWORD');
    const user = store.get('POSTGRES_USER');
    const maxCon = store.get('POSTGRES_MAX_CON');
    if (!host || !port || !password || !user) {
      this.error('NO PG CONFIG FOUND');
      return false;
    }
    this.db = openPool(this, {
      user,
      host,
      port: Number(port),
      password,
      max: maxCon ? parseInt(maxCon, 10) : undefined,
    });
    try {
      const { rows } = await this.queryScript<{ found: boolean }>({
        exec: 'SELECT to_regclass($1) IS NOT NULL AS found;',
        param: [this.tablePath('config')],
      });
      this.setNew(!rows[0]?.found);
    } catch (e) {
      await this.disconnect();
      throw e;
    }
    this.setConnected();
    this.log('DB Connected');
    return true;
  }

  protected async createStructure(): Promise<void> {
    this.log('CREATENEW');
    await this.runScripts({
      exec: `CREATE SCHEMA IF NOT EXISTS ${this.schemaName};`,
      param: [],
    });
    await super.createStructure();
  }

  /**
   * The pool of the kernel. Its queries do not belong to a transaction. Do not end
   * it, other modules use it as well.
   */
  getRawDBObject(): PGDBType | null {
    return this.db;
  }

  /**
   * Runs the queries one after another. If one fails, the error is logged and
   * thrown, and the queries after it do not run. Those before it stay, unless they
   * run in a {@link transaction}.
   */
  async runScripts(...list: RawQuery[]): Promise<QueryResult[]> {
    const output: QueryResult[] = [];
    for (const el of list) {
      output.push(await this.run(el));
    }
    return output;
  }

  async queryScript<E>(
    query: RawQuery,
  ): Promise<RawQueryResult<E, QueryResultBase>> {
    if (!query.exec) {
      this.warn('Emtpy Query');
      return {
        rows: [],
        meta: {
          command: '',
          rowCount: null,
          oid: 0,
          fields: [],
        },
      };
    }
    const { rows, ...meta } = await this.run(query);
    return {
      rows,
      meta,
    };
  }

  /**
   * The pool is closed as soon as no module of the kernel uses it any more
   */
  async disconnect(): Promise<boolean> {
    this.db = null;
    return releasePool(this);
  }

  private getPool(): Pool {
    if (!this.db) {
      throw this.lError('Not connected to the database');
    }
    return this.db;
  }

  private async run({ exec, param }: RawQuery): Promise<QueryResult> {
    if (this.printLog) {
      this.verbose(exec, param);
    }
    try {
      const pool = this.getPool();
      return await this.getTransactions().statement(
        (client) => client.query(exec, param),
        () => pool.query(exec, param),
      );
    } catch (e) {
      this.error(e);
      throw e;
    }
  }
}
