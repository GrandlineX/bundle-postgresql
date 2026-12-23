import {
  type ConfigType,
  CoreDBCon,
  CoreEntity,
  type EntityConfig,
  type EProperties,
  type EUpDateProperties,
  getColumnMeta,
  type ICoreCache,
  type ICoreClient,
  type ICoreKernel,
  type ICoreKernelModule,
  type ICorePresenter,
  type IDataBase,
  type IEntity,
  type QInterfaceSearch,
  type QueryInterface,
  type RawQuery,
  type RawQueryResult,
} from '@grandlinex/core';
import moment from 'moment';
import pg, { Pool, type QueryResult, type QueryResultBase } from 'pg';
import {
  buildSearchQ,
  mappingWithDataType,
  objToTable,
  rowToObj,
  tableToObj,
} from '../util/index.js';

type PGDBType = Pool;

/**
 * PGCon is a PostgreSQL database connection implementation that extends {@link CoreDBCon} and implements {@link IDataBase}.
 *
 * @template K - Core kernel type extending {@link ICoreKernel<any>}
 * @template T - Data base type extending {@link IDataBase<any, any>} or null
 * @template P - Core client type extending {@link ICoreClient} or null
 * @template C - Core cache type extending {@link ICoreCache} or null
 * @template X - Core presenter type extending {@link ICorePresenter<any>} or null
 * @extends CoreDBCon<PGDBType, QueryResult | null, K, T, P, C, X>
 * @implements IDataBase<PGDBType, QueryResult | null, K, T, P, C, X>
 */
export default class PGCon<
    K extends ICoreKernel<any> = ICoreKernel<any>,
    T extends IDataBase<any, any> | null = any,
    P extends ICoreClient | null = any,
    C extends ICoreCache | null = any,
    X extends ICorePresenter<any> | null = any,
  >
  extends CoreDBCon<PGDBType, QueryResult, QueryResultBase, K, T, P, C, X>
  implements IDataBase<PGDBType, QueryResult, QueryResultBase, K, T, P, C, X>
{
  db: PGDBType | null;

  printLog: boolean;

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

  async createEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    entity: EProperties<E>,
  ): Promise<E> {
    const [keys, values, params] = objToTable(config, entity);

    const result = await this.runScripts({
      exec: `INSERT INTO ${this.schemaName}.${config.className}(${keys.join(
        ', ',
      )})
                       VALUES (${values.join(', ')})
                       returning e_id;`,
      param: params,
    });
    if (!result[0] || !result[0].rows[0]) {
      throw this.lError('Cant create entity');
    }

    return entity as E;
  }

  async updateEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    const [, values, params] = objToTable(config, entity, true);
    const idd = `$${values.length + 1}`;
    const result = await this.runScripts({
      exec: `UPDATE ${this.schemaName}.${config.className}
                           SET ${values.join(', ')}
                           WHERE e_id = ${idd};`,
      param: [...params, e_id],
    });

    return (result[0]?.rowCount ?? 0) > 0;
  }

  async updateBulkEntity<E extends IEntity>(
    config: EntityConfig<E>,
    e_id: string[],
    entity: EUpDateProperties<E>,
  ): Promise<boolean> {
    if (e_id.length === 0) {
      return false;
    }
    const [, values, params] = objToTable(config, entity, true);
    const idd = values.length + 1;
    const result = await this.runScripts({
      exec: `UPDATE ${this.schemaName}.${config.className}
                           SET ${values.join(', ')}
                           WHERE e_id = ANY($${idd});`,
      param: [...params, e_id],
    });
    return !!result[0];
  }

  async getEntityById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string,
  ): Promise<E | null> {
    const query = await this.runScripts({
      exec: `SELECT *
                       FROM ${this.schemaName}.${config.className}
                       WHERE e_id = $1;`,
      param: [e_id],
    });

    const res = query[0]?.rows[0];
    if (res) {
      return rowToObj<E>(config, res);
    }
    return null;
  }

  async getEntityBulkById<E extends CoreEntity>(
    config: EntityConfig<E>,
    e_id: string[],
  ): Promise<E[]> {
    if (e_id.length === 0) {
      return [];
    }
    const query = await this.runScripts({
      exec: `SELECT *
                       FROM ${this.schemaName}.${config.className}
                       WHERE e_id = ANY($1);`,
      param: [e_id],
    });

    const res = query[0]?.rows;
    if (res) {
      return tableToObj<E>(config, res);
    }
    return [];
  }

  async deleteEntityById(className: string, e_id: string): Promise<boolean> {
    const query = await this.runScripts({
      exec: `DELETE
                       FROM ${this.schemaName}.${className}
                       WHERE e_id = $1;`,
      param: [e_id],
    });
    return query[0] !== null;
  }

  async deleteEntityBulkById(
    className: string,
    e_id: string[],
  ): Promise<boolean> {
    if (e_id.length === 0) {
      return false;
    }
    const query = await this.runScripts({
      exec: `DELETE
                       FROM ${this.schemaName}.${className}
                       WHERE e_id = ANY($1);`,
      param: [e_id],
    });
    return query[0] !== null;
  }

  async findEntity<E extends CoreEntity>(
    config: EntityConfig<E>,
    search: QInterfaceSearch<E>,
  ): Promise<E | null> {
    let searchQ = '';
    const param: any[] = [];

    searchQ = buildSearchQ<E>(config, search, param, searchQ);

    const query = await this.runScripts({
      exec: `SELECT * FROM ${this.schemaName}.${config.className} ${searchQ};`,
      param,
    });

    const res = query[0]?.rows[0];
    if (res) {
      return rowToObj<E>(config, res);
    }
    return null;
  }

  async getEntityList<E extends CoreEntity>(
    q: QueryInterface<E>,
  ): Promise<E[]> {
    const { limit, config, search, offset, order } = q;
    if (limit === 0) {
      return [];
    }
    let searchQ = '';
    const orderBy: string[] = [];
    let orderByQ = '';
    const limitClause = limit ? ` LIMIT ${limit}` : '';
    const range = `${limitClause}${offset !== undefined ? ` OFFSET ${offset}` : ''}`;
    const param: any[] = [];
    if (search) {
      searchQ = buildSearchQ<E>(config, search, param, searchQ);
    }
    if (order && order.length > 0) {
      order.forEach((val) => {
        orderBy.push(`${String(val.key)} ${val.order}`);
      });
      orderByQ = `ORDER BY ${orderBy.join(',\n')}`;
    }
    const query = await this.runScripts({
      exec: `SELECT * FROM ${this.schemaName}.${config.className} 
                            ${searchQ}
                            ${orderByQ}
                            ${range};`,
      param,
    });

    const res = query[0]?.rows;
    if (res) {
      return tableToObj<E>(config, res);
    }
    return [];
  }

  async countEntity<E extends IEntity>(
    config: EntityConfig<E>,
    search?: QInterfaceSearch<E>,
  ): Promise<number> {
    let searchQ = '';
    const param: any[] = [];
    if (search) {
      searchQ = buildSearchQ(config, search, param, searchQ);
    }
    const query = await this.runScripts({
      exec: `SELECT COUNT(*) FROM ${this.schemaName}.${config.className} ${searchQ};`,
      param,
    });
    return parseInt(query[0]?.rows[0]?.count ?? '0', 10);
  }

  async initEntity<E extends CoreEntity>(
    className: string,
    entity: E,
  ): Promise<boolean> {
    await this.runScripts({
      exec: `CREATE TABLE ${this.schemaName}.${className}
                       (
                           ${this.transformEntityKeys<E>(entity)}
                       );`,
      param: [],
    });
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

  async removeConfig(key: string): Promise<void> {
    try {
      const query = await this.runScripts({
        exec: `DELETE
                           FROM ${this.schemaName}.config
                           WHERE c_key = $1;`,
        param: [key],
      });
      this.log(query);
      if (query.length !== 1) {
        this.error('invalid result');
      }
    } catch (e) {
      this.error(e);
    }
  }

  async initNewDB(): Promise<void> {
    this.debug('no init');
  }

  async connect(): Promise<boolean> {
    const store = this.getConfigStore();
    const path = store.get('DBPATH');
    const port = store.get('DBPORT');
    const pw = store.get('POSTGRES_PASSWORD');
    const user = store.get('POSTGRES_USER');
    const maxCon = store.get('POSTGRES_MAX_CON');
    if (!path || !port || !pw || !user) {
      this.error('NO PG CONFIG FOUND');
      return false;
    }
    let client;
    try {
      client = new Pool({
        user,
        host: path,
        port: Number(port),
        password: pw,
        max: maxCon ? parseInt(maxCon, 10) : undefined,
      });
      // Without this, losing an idle connection ends the process. The pool opens a
      // new one with the next query.
      client.on('error', (e) => this.error('Lost idle connection', e));
      this.db = client;
      this.setConnected();
    } catch (e) {
      this.error(e);
      process.exit(3);

      return false;
    }
    this.log('DB Connected');
    const query = await client.query(
      `SELECT count(schema_name)
             FROM information_schema.schemata
             where schema_name = '${this.schemaName}';`,
    );
    if (query.rows.length !== 1) {
      process.exit(3);
    }
    if (query.rows[0].count === '0') {
      this.log('CREATENEW');
      await this.runScripts(
        { exec: `CREATE SCHEMA ${this.schemaName};`, param: [] },
        {
          exec: `CREATE TABLE ${this.schemaName}.config
                           (
                               c_key   TEXT NOT NULL,
                               c_value TEXT,
                               PRIMARY KEY (c_key)
                           );`,
          param: [],
        },
        {
          exec: `INSERT INTO ${this.schemaName}.config (c_key, c_value)
                           VALUES ('dbversion', '${this.dbVersion}');`,
          param: [],
        },
      );
      this.setNew(true);
      return true;
    }
    return query.rows[0].count === '1';
  }

  getRawDBObject(): PGDBType | null {
    return this.db;
  }

  async configExist(key: string): Promise<boolean> {
    const query = await this.runScripts({
      exec: `SELECT *
                       FROM ${this.schemaName}.config
                       WHERE c_key = '${key}'`,
      param: [],
    });
    return query.length === 1 && query[0]?.rows.length === 1;
  }

  async setConfig(key: string, value: string): Promise<boolean> {
    const query = await this.runScripts({
      exec: `INSERT INTO ${this.schemaName}.config (c_key, c_value)
                       VALUES ('${key}', '${value}')
               ON CONFLICT (c_key) DO UPDATE
               SET c_value = excluded.c_value;`,
      param: [],
    });
    if (query[0] === null) {
      return false;
    }
    return true;
  }

  async getConfig(key: string): Promise<ConfigType | undefined> {
    const query = await this.queryScript<ConfigType>({
      exec: `SELECT *
                       FROM ${this.schemaName}.config
                       WHERE c_key = '${key}'`,
      param: [],
    });
    return query.rows.length === 1 && query.rows[0] !== null
      ? query.rows[0]
      : undefined;
  }

  /**
   * Runs the queries one after another. If one fails, the error is logged and
   * thrown, and the queries after it do not run. Those before it stay.
   */
  async runScripts(...list: RawQuery[]): Promise<QueryResult[]> {
    const output: QueryResult[] = [];
    try {
      for (const el of list) {
        if (this.printLog) {
          this.verbose(el.exec, el.param);
        }
        output.push(await this.db!.query(el.exec, el.param));
      }
      return output;
    } catch (e) {
      this.error(e);
      throw e;
    }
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
    const { rows, ...meta } = await this.db!.query(query.exec, query.param);
    return {
      rows,
      meta,
    };
  }

  async disconnect(): Promise<boolean> {
    if (this.db) {
      await this.db.end();
      return true;
    }
    return false;
  }
}
