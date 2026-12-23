import type { SQLDialect } from '@grandlinex/core';
import resolveDBType from './resolveDBType.js';

/** `pg` returns BIGINT and NUMERIC as text, because a number may not be exact */
function toNumber(value: unknown, whole: boolean): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const number = Number(value);
  if (whole && !Number.isSafeInteger(number)) {
    throw new Error(`${value} is too large for a number`);
  }
  return number;
}

const postgresDialect: SQLDialect = {
  name: 'postgres',

  crossSchema: true,

  forwardReferences: false,

  placeholder: (index) => `$${index}`,

  type: resolveDBType,

  toDb: (meta, value) =>
    meta.dataType === 'json' && value !== null ? JSON.stringify(value) : value,

  fromDb: (meta, value) => {
    switch (meta.dataType) {
      case 'int':
      case 'long':
      case 'serial':
        return toNumber(value, true);
      case 'float':
      case 'double':
        return toNumber(value, false);
      default:
        return value;
    }
  },

  toParam: (value) => value,

  nextSerial: () => undefined,

  oneOf: (column, values, add) => `${column} = ANY(${add(values)})`,

  sortBy: (column, order) => `${column} ${order}`,

  range: (limit, offset) =>
    [
      limit !== undefined ? `LIMIT ${limit}` : '',
      offset !== undefined ? `OFFSET ${offset}` : '',
    ]
      .filter(Boolean)
      .join(' '),

  createIndex: (schema, table, name, columns) =>
    `CREATE INDEX ${name} ON ${schema}.${table} (${columns.join(', ')});`,

  dropIndex: (schema, _, name) => `DROP INDEX ${schema}.${name};`,
};

export default postgresDialect;
