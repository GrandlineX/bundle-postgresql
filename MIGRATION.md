# Migration

## From 3.0 to 4.0

Update `@grandlinex/core` to 4.0 as well. The changes of `core` apply as well, see its
[MIGRATION.md](https://github.com/GrandlineX/core/blob/HEAD/MIGRATION.md).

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

```sql
UPDATE visits.visit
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
