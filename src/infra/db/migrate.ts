import 'dotenv/config';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const client = postgres(process.env.DATABASE_URL ?? '', {
  max: 1,
  connect_timeout: 5,
  connection: {
    lock_timeout: 5000,
    statement_timeout: 60000,
  },
});
const db = drizzle(client);

console.log('Running sae-api migrations...');
await migrate(db, { migrationsFolder: 'src/infra/db/migrations' });
console.log('Migrations complete.');

await client.end();
