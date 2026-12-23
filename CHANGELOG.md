# Changelog
All notable changes to this project will be documented in this file.

## [Unreleased]
### Changed
- The npm package no longer contains `CHANGELOG.md` and `MIGRATION.md`, both files are in the repository

## [4.0.0-alpha.2] - Unreleased
### Added
- Setting `POSTGRES_DATABASE`: name of the database. Without it, the database has the name of the user, as before

## [4.0.0-alpha.1] - Unreleased
Contains breaking changes, see [MIGRATION.md](MIGRATION.md).
### Added
- `transaction()`: all calls within belong to it, also those of the entities and of other modules. An error undoes everything
- Option `prefix`, and the settings `DB_SCHEMA` and `DB_MOVE_TO_PREFIX`
- `query()` with joins and groups, `db.sql`, and more functions of the entities, see the changelog of `core`
- Constraints, indexes, types of the database and functions for updates, see the changelog of `core`
### Changed
- Breaking: the settings `DBPATH` and `DBPORT` are now `POSTGRES_HOST` and `POSTGRES_PORT`
- Breaking: `long` and `double` are numbers, before they were text. A `long` that is not exact as a number throws an error
- `initNewTable` accepts a table that exists already
- Deprecated: `PGUpdate`, use `CoreDBUpdate`
- Breaking: needs exactly `@grandlinex/core` 4.0.0-alpha.1
- Breaking: all modules share one schema with the name of the `appCode`, the tables start with the name of their module. Databases of version 3 have to be moved once, see MIGRATION.md
- Breaking: all modules of a kernel share one pool, so `POSTGRES_MAX_CON` applies to the whole app
- Breaking: database updates and the creation of a new database run in a transaction
- `queryScript` logs a failed query like `runScripts`, and `printLog` includes its queries
- The start also works if the schema exists but is still empty
- Breaking: `runScripts`, and with it all functions of the entities, throws an error if a query fails instead of returning an empty result
- Breaking: dates are written in UTC, before in the time zone of the process. If your app did not run in UTC, convert the old data once
- The README describes installation, use and settings, and links to the new documentation
- The npm package no longer contains the settings of the build
### Fixed
- Fields with upper case letters in their name, such as `startsAt`, were missing in objects from the database
- `null` in a field with the `dataType` `json` is stored as `NULL`, so `isNull` finds it
- The `dataType` `serial` works, before the table could not be created
- Dates came back shifted if the process did not run in UTC
- `alterTableAddColumn` and `alterTableDeleteColumn` reported success after an error, so the update never ran again
- Losing an idle connection, for example when the database restarts, no longer ends the process
- A start that failed while creating the database no longer leaves an incomplete one behind that the next start takes for complete
- Security: `order`, `limit` and `offset` of a list are checked. Before, values from a request could inject SQL. Version 3 and older are affected as well
- `setConfig` and `getConfig` accept values with a quote
- A schema name with upper case letters no longer stops the second start
- `notIn` with an empty list finds everything, `in` with an empty list finds nothing
### Removed
- Breaking: `mappingWithDataType` and `transformEntityKeys`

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
