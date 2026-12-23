import {
  CoreSQLCon,
  type CoreTransactions,
  type ICoreCache,
  type ICoreClient,
  type ICoreKernel,
  type ICoreKernelModule,
  type ICorePresenter,
  type IDataBase,
  type RawQuery,
  type RawQueryResult,
  type SQLOptions,
} from '@grandlinex/core';
import moment from 'moment';
import pg, {
  type Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultBase,
} from 'pg';
import { postgresDialect } from '../util/index.js';
import PGMove from './PGMove.js';
import PGSchema from './PGSchema.js';
import { openPool, releasePool, transactionsOf } from './PGPool.js';

type PGDBType = Pool;

/**
 * PGCon is a PostgreSQL database connection implementation that extends {@link CoreSQLCon} and implements {@link IDataBase}.
 *
 * All connections of a kernel share one pool and one schema. It has the name of the
 * `appCode`, or of the setting `DB_SCHEMA`.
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

  readonly dialect = postgresDialect;

  readonly schemaDriver = new PGSchema(this);

  /**
   * @param options settings, or `true` to log every query
   */
  constructor(
    module: ICoreKernelModule<any, any, any, any, any>,
    dbversion: string,
    options: boolean | SQLOptions = {},
  ) {
    const settings =
      typeof options === 'boolean' ? { printLog: options } : options;
    super(dbversion, module, settings);

    this.db = null;
    this.printLog = settings.printLog ?? false;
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

  async connect(): Promise<boolean> {
    const store = this.getConfigStore();
    const host = store.get('POSTGRES_HOST');
    const port = store.get('POSTGRES_PORT');
    const password = store.get('POSTGRES_PASSWORD');
    const user = store.get('POSTGRES_USER');
    const database = store.get('POSTGRES_DATABASE');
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
      database,
    });
    try {
      await this.createSchema();
      await this.prepareTables();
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
    await super.createStructure();
  }

  protected async findOldTables(): Promise<string | null> {
    return new PGMove(this).find();
  }

  protected async moveOldTables(): Promise<void> {
    await new PGMove(this).move();
  }

  private async createSchema(): Promise<void> {
    const exists = async () => {
      const { rows } = await this.queryScript({
        exec: 'SELECT 1 FROM pg_namespace WHERE nspname = $1;',
        param: [this.schemaName],
      });
      return rows.length > 0;
    };
    if (await exists()) {
      return;
    }
    // Modules start at the same time, and only one of them can create it
    await this.transaction(async () => {
      await this.queryScript({
        exec: 'SELECT pg_advisory_xact_lock(hashtext($1));',
        param: [`grandlinex:${this.schemaName}`],
      });
      if (!(await exists())) {
        await this.runScripts({
          exec: `CREATE SCHEMA ${this.schemaName};`,
          param: [],
        });
      }
    });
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
    this.unregister();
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
