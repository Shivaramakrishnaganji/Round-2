import type { AppConfig } from '../config.js';
import type { DataStore } from './types.js';

export * from './types.js';

export async function createDataStore(config: AppConfig): Promise<DataStore> {
  if (
    config.databaseUrl.startsWith('postgres://') ||
    config.databaseUrl.startsWith('postgresql://')
  ) {
    const { PostgresStore } = await import('./postgresStore.js');
    return new PostgresStore(config.databaseUrl);
  }
  const sqliteFile = config.databaseUrl.startsWith('sqlite:')
    ? config.databaseUrl.slice('sqlite:'.length)
    : config.sqlitePath;
  const { SqliteStore } = await import('./sqliteStore.js');
  return new SqliteStore(sqliteFile);
}
