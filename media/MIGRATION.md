# Migration

## From 3.0 to 4.0

Update `@grandlinex/core` to 4.0 as well. The changes of `core` apply as well, see its
[MIGRATION.md](https://github.com/GrandlineX/core/blob/HEAD/MIGRATION.md).

### New names for host and port

| Before | Now |
| --- | --- |
| `DBPATH` | `POSTGRES_HOST` |
| `DBPORT` | `POSTGRES_PORT` |

Rename them everywhere you set them: `.env` files, Dockerfiles, compose files, pipelines. The
old names are ignored. Without the new ones the database does not connect and the log contains
`NO PG CONFIG FOUND`.

In Kubernetes, a service with the name `postgres` sets `POSTGRES_PORT` to an address such as
`tcp://10.0.0.1:5432`. Set `POSTGRES_PORT` in the container yourself, or turn that off with
`enableServiceLinks: false`.

The new setting `POSTGRES_DATABASE` is optional. Without it, the database still has the name of
the user. If your environment already contains a variable with this name, the app now uses it.

### One schema for all modules

In version 3 every module had a schema of its own, in SQLite a file. Now all modules of
an app share one, and the names of their tables start with the name of the module:
`shop.task_card` instead of `task.card`. Follow the steps in the
[MIGRATION.md of core](https://github.com/GrandlineX/core/blob/HEAD/MIGRATION.md) and
start the app once with `DB_MOVE_TO_PREFIX=true`.

- Everything is renamed, nothing is copied. Foreign keys, counters and views stay as
  they are, and an error undoes the move of the module.
- The user has to own the old schemas and needs the right to create a schema in the
  database.
- The old schema is dropped if nothing is left in it. Extensions stay, the log then
  contains a warning.
- The code of functions is not changed. If one names a table, change it yourself. The log
  contains a warning for every function.
- Rights that you gave to other users stay on the tables. Those on the old schema do not
  apply to the new one, so repeat `GRANT USAGE ON SCHEMA`.
- Tools and scripts that read the database need the new names.

### Dates are written in UTC

Fields with the `dataType` `date` were read in UTC but written in the time zone of
the process. Now both use UTC.

**If your app always ran in UTC**, as most containers do, there is nothing to do.

**If it ran in another time zone**, the dates in your database are in local time.
Without a conversion they stay shifted, next to new dates that are right. Convert
them once, in the same release that brings version 4:

1. Stop the app and back up the database.
2. Convert every column with the `dataType` `date` in a `CoreDBUpdate`, so that it
   runs exactly once. The packages have no such columns of their own, so only your
   entities matter.

```ts
class DatesToUTC extends CoreDBUpdate<VisitDb> {
  constructor(db: VisitDb) {
    super('1', '2', db);
  }

  async perform(): Promise<boolean> {
    // The second value names fields that are in UTC already
    await this.convertDatesToUTC('Europe/Berlin', { Visit: ['created'] });
    return true;
  }
}
```

It converts all columns of the type `TIMESTAMP` that belong to a field with the
`dataType` `date`. For other columns, use SQL:

```sql
UPDATE shop.visits_visit
SET visited = visited AT TIME ZONE 'Europe/Berlin' AT TIME ZONE 'UTC';
```

Use the time zone your app ran in. Leave out dates that the database wrote itself,
for example with `now()`, if the database runs in UTC. In the hour that occurs twice
when daylight saving time ends, the original time cannot be told apart.

If you worked around the shift in your own code, remove that code. Setting
`pg.defaults.parseInputDatesAsUTC = true` yourself does no harm.

In a column of the type `DATE` that you created yourself, a `Date` at midnight local
time is now stored as the day before if your time zone is ahead of UTC. Pass the day
as text instead, such as `'2026-07-01'`.

### `long` and `double` are numbers

Fields with the `dataType` `long` and `double` were text, although the class says
`number`. Now they are numbers. Remove conversions that only work with text, such as
`value.replace(...)`. `Number(value)` does no harm.

A `long` above `Number.MAX_SAFE_INTEGER` (2^53 - 1) throws an error when it is read,
because the number would not be exact. Store such values as `string`. A `double` is
rounded to the precision of a JavaScript number.

### Upper case letters in fields

PostgreSQL stores the name of a column in lower case. So a field `startsAt` was
missing in objects from the database, and the value was in `startsat`. Now it is in
`startsAt`. If you read `startsat` as a workaround, change it.

### `PGUpdate` is deprecated

It still works. `CoreDBUpdate` from `core` can do more and works with every SQL
database: `createTable`, `addColumn` and `dropColumn` replace `initNewTable`,
`alterTableAddColumn` and `alterTableDeleteColumn`.

### One pool for all modules

All modules of a kernel share one pool. Before, every module had its own.

- `POSTGRES_MAX_CON` applies to the whole app. If you set it, multiply it by the
  number of modules with a database to keep the old limit. Without it, the limit is
  10, before it was 10 for each module.
- `getRawDBObject()` returns the shared pool. Never call `end()` on it.
- The pool closes when the last module disconnects. After `disconnect()` a query
  throws an error.

### Updates run in a transaction

Database updates and the creation of a new database run in a transaction. Updates
that use `getRawDBObject()`, catch errors or need statements such as
`CREATE INDEX CONCURRENTLY` have to be changed, see the
[MIGRATION.md of core](https://github.com/GrandlineX/core/blob/HEAD/MIGRATION.md).

### Failed queries throw an error

`runScripts` logged an error and returned an empty list. So `getObjById` returned
`null`, `getObjList` an empty list and `delete` even `true`. Now the error is logged
and thrown.

Check the places that expected an empty result after an error. If a query may fail,
catch the error:

```ts
try {
  await db.runScripts({ exec: 'DROP TABLE visits.old', param: [] });
} catch (e) {
  db.warn('Table is already gone', e);
}
```

An update of the database that fails now stops the start, and the version stays as it
was. Before, some updates counted as done although a column was missing. If the start
fails after the update to version 4, look for such a column first.

## From 2.0 to 3.0

Update `@grandlinex/core` to 3.0.0 as well. The changes of `core` apply as well, see its
[MIGRATION.md](https://github.com/GrandlineX/core/blob/HEAD/MIGRATION.md).

### Named imports only

```ts
// Before
import PGCon from '@grandlinex/bundle-postgresql';

// After
import { PGCon } from '@grandlinex/bundle-postgresql';
```

### `execScripts` is now `runScripts`

`runScripts` takes the queries one by one instead of as a list.

```ts
// Before
await db.execScripts([{ exec: 'DELETE FROM visits.visit', param: [] }]);

// After
await db.runScripts({ exec: 'DELETE FROM visits.visit', param: [] });
```

To read rows, use the new `queryScript`. It throws an error if the query fails,
while `runScripts` logs it and returns an empty list.

## From 1.3 to 2.0

Since 2.0.1:

- Fields with the `dataType` `date` contain a `Date`. Before, they contained text.
- `getRawDBObject()` returns a `Pool` instead of a `Client`. For a transaction, get
  a client with `pool.connect()` and release it afterwards.
