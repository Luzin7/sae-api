import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

const client = postgres(process.env.DATABASE_URL ?? '', {
  connection: { TimeZone: 'UTC' },
  types: {
    timestamp: {
      to: 1114,
      from: [1114],
      serialize: (value: unknown) =>
        (value instanceof Date
          ? value
          : new Date(value as string)
        ).toISOString(),
      parse: (value: string) => new Date(`${value.replace(' ', 'T')}Z`),
    },
  },
});
export const db = drizzle(client, { schema });

export type Database = typeof db;
