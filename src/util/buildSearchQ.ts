import {
  buildSearch,
  type CoreEntity,
  type EntityConfig,
  type QInterfaceSearch,
} from '@grandlinex/core';
import postgresDialect from './dialect.js';

export default function buildSearchQ<E extends CoreEntity>(
  config: EntityConfig<E>,
  search: QInterfaceSearch<E>,
  param: any[],
  searchQ: string,
) {
  return buildSearch(postgresDialect, config, search, param) || searchQ;
}
