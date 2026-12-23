# Changelog
All notable changes to this project will be documented in this file.

## [4.0.0-alpha.1] - Unreleased
### Changed
- Breaking: needs exactly `@grandlinex/core` 4.0.0-alpha.1

## [3.0.0] - 2026-08-22
Contains breaking changes, see [MIGRATION.md](MIGRATION.md).
### Added
- `queryScript`: runs a query and returns its rows
- `TableQueryBuilder`: builds the conditions of a query step by step
### Changed
- Breaking: no default export any more, use `import { PGCon }`
- Breaking: `execScripts(list)` is now `runScripts(...list)`
- Breaking: needs exactly `@grandlinex/core` 3.0.0
- Update pg to 8.23.0

## [2.0.1 - 2.0.2] - 2026-06-05
### Added
- Setting `POSTGRES_MAX_CON`: most connections at the same time
### Changed
- Breaking: uses a connection pool, `getRawDBObject` returns a `Pool`
- Breaking: fields with the `dataType` `date` contain a `Date` instead of text

## [2.0.0] - 2026-06-02
### Added
- `count` and the new search modes of core 2.0
### Changed
- Breaking: needs exactly `@grandlinex/core` 2.0.0
- `offset` also works without `limit`

## [1.3.0] - 2026-01-06
### Added
- The data type `long` as `BIGINT`
### Changed
- `@grandlinex/core` is a peer dependency, install it yourself

## Older versions
See the Git history.
