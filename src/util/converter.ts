import {
  type ColumnProps,
  CoreEntity,
  type EntityConfig,
  entityToRow,
  type EUpDateProperties,
  rowToEntity,
} from '@grandlinex/core';
import postgresDialect from './dialect.js';

export function convertSpecialFields(
  meta: ColumnProps,
  value: any,
  params: any[],
) {
  params.push(postgresDialect.toDb(meta, value));
}

export function objToTable<E extends CoreEntity>(
  config: EntityConfig<E>,
  entity: E | EUpDateProperties<E>,
  update?: boolean,
): [(keyof E)[], string[], unknown[]] {
  return entityToRow(postgresDialect, config, entity, update);
}

export function rowToObj<E extends CoreEntity>(
  config: EntityConfig<E>,
  row: any,
): E {
  return rowToEntity(postgresDialect, config, row);
}

export function tableToObj<E extends CoreEntity>(
  config: EntityConfig<E>,
  table: any[],
): E[] {
  return table.map((row) => rowToObj(config, row));
}
