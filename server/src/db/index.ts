import type { AppConfig } from '../config.js';
import { PostgresStore } from './postgresStore.js';
import { SqliteStore } from './sqliteStore.js';
import type { DataStore } from './types.js';

export * from './types.js';
export { PostgresStore } from './postgresStore.js';
export { SqliteStore } from './sqliteStore.js';

export function createDataStore(config: AppConfig): DataStore {
  if (
    config.databaseUrl.startsWith('postgres://') ||
    config.databaseUrl.startsWith('postgresql://')
  ) {
    return new PostgresStore(config.databaseUrl);
  }
  const sqliteFile = config.databaseUrl.startsWith('sqlite:')
    ? config.databaseUrl.slice('sqlite:'.length)
    : config.sqlitePath;
  return new SqliteStore(sqliteFile);
}
