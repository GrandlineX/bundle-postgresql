# GrandLineX PostgreSQL Bundle

> PostgreSQL for the entities of GrandLineX

[![npm](https://img.shields.io/npm/v/@grandlinex/bundle-postgresql?logo=npm)](https://www.npmjs.com/package/@grandlinex/bundle-postgresql)
[![GitHub](https://img.shields.io/badge/GitHub-bundle--postgresql-181717?logo=github)](https://github.com/GrandlineX/bundle-postgresql)
[![License](https://img.shields.io/npm/l/@grandlinex/bundle-postgresql)](LICENSE)

[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_bundle-postgresql&metric=alert_status)](https://sonarcloud.io/summary/overall?id=GrandlineX_bundle-postgresql)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_bundle-postgresql&metric=coverage)](https://sonarcloud.io/summary/overall?id=GrandlineX_bundle-postgresql)
[![Reliability](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_bundle-postgresql&metric=reliability_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_bundle-postgresql)
[![Security](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_bundle-postgresql&metric=security_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_bundle-postgresql)
[![Maintainability](https://sonarcloud.io/api/project_badges/measure?project=GrandlineX_bundle-postgresql&metric=sqale_rating)](https://sonarcloud.io/summary/overall?id=GrandlineX_bundle-postgresql)

**[Documentation](https://www.grandlinex.com/docs/packages/bundle-postgresql/)** · [API reference](https://www.grandlinex.com/bundle-postgresql/) · [Changelog](CHANGELOG.md) · [Migration](MIGRATION.md)

Part of [GrandLineX](https://www.grandlinex.com/), a modular TypeScript framework for servers and desktop apps.

> **Version 4 is an alpha version.** Install it with the tag `alpha`, without it npm installs
> the latest stable version. All GrandLineX packages need the same major and minor version.

## Install

```sh
npm install @grandlinex/core@alpha @grandlinex/bundle-postgresql@alpha
```

## Usage

```ts
import { PGCon } from '@grandlinex/bundle-postgresql';
import { Visit, VisitModule } from './VisitModule';

const module = new VisitModule(kernel, (mod) => new PGCon(mod, '0'));
kernel.addModule(module);
await kernel.start();

const { visits } = module.getDb();
await visits.createObject(new Visit('Ada'));
console.log(await visits.count());
```

`VisitModule` creates its database with the connection it gets. Entities are classes:

```ts
import {
  Column,
  CoreDBPrefab,
  type CoreDBCon,
  CoreEntity,
  type CoreEntityWrapper,
  CoreKernelModule,
  Entity,
  type ICoreKernel,
} from '@grandlinex/core';

@Entity('Visit')
export class Visit extends CoreEntity {
  @Column({ dataType: 'text' })
  name: string;

  constructor(name = '') {
    super();
    this.name = name;
  }
}

class VisitDb extends CoreDBPrefab<CoreDBCon<any>> {
  visits: CoreEntityWrapper<Visit>;

  constructor(connection: CoreDBCon<any>) {
    super(connection);
    this.visits = this.registerEntity(new Visit());
  }

  async initPrefabDB() {}
}

export class VisitModule extends CoreKernelModule<any, VisitDb, null, null, null> {
  constructor(
    kernel: ICoreKernel<any>,
    connect: (module: VisitModule) => CoreDBCon<any>,
  ) {
    super('visits', kernel);
    this.setDb(new VisitDb(connect(this)));
  }

  async initModule() {}
}
```


| Setting | |
| --- | --- |
| `DBPATH` | Host of the server |
| `DBPORT` | Port of the server |
| `POSTGRES_USER` | User, also the name of the database |
| `POSTGRES_PASSWORD` | Password of the user |
| `POSTGRES_MAX_CON` | Most connections at the same time for the whole app, 10 by default |
| `DB_SCHEMA` | Name of the schema, by default the `appCode` |

## Dates

Dates are stored in UTC, whatever the time zone of your app is. If you used version 3
or older outside of UTC, convert the old data once, see
[MIGRATION.md](MIGRATION.md).


## Development

The tests need PostgreSQL, Docker starts one:

```sh
cp .env.example .env
cp .env.example tests/.env
docker compose up -d
npm test
```

## License

[BSD-3-Clause](LICENSE)
