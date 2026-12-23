import type { SQLDialect } from '@grandlinex/core';

const postgresDialect: SQLDialect = {
  name: 'postgres',

  placeholder: (index) => `$${index}`,

  toDb: (meta, value) =>
    meta.dataType === 'json' ? JSON.stringify(value) : value,

  fromDb: (_, value) => value,

  oneOf: (column, values, add) => `${column} = ANY(${add(values)})`,

  range: (limit, offset) =>
    [
      limit !== undefined ? `LIMIT ${limit}` : '',
      offset !== undefined ? `OFFSET ${offset}` : '',
    ]
      .filter(Boolean)
      .join(' '),
};

export default postgresDialect;
