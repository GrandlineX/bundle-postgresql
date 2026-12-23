# Migration

Existing tables stay as they are.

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

The changes since 2.0.1 matter if you use the driver directly:

- `getRawDBObject()` returns a `Pool` instead of a `Client`. For a transaction, get
  a client with `pool.connect()` and release it afterwards.
- Columns of the type `timestamp` are returned as `Date` instead of text.
