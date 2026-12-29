import { afterEach, describe, expect, it, vi } from 'vitest';

const end = vi.fn().mockResolvedValue(undefined);
const postgresMock = vi.fn(() => ({ end }));
const drizzleMock = vi.fn(() => ({}));
const migrateMock = vi.fn().mockResolvedValue(undefined);

vi.mock('dotenv/config', () => ({}));
vi.mock('postgres', () => ({ default: postgresMock }));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: drizzleMock }));
vi.mock('drizzle-orm/postgres-js/migrator', () => ({ migrate: migrateMock }));

describe('migrate', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('configures connect, lock, and statement timeouts on the client', async () => {
    const previousUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://example.test/sae';
    vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      await import('./migrate.js');
    } finally {
      if (previousUrl === undefined) delete process.env.DATABASE_URL;
      if (previousUrl !== undefined) process.env.DATABASE_URL = previousUrl;
    }

    expect(postgresMock).toHaveBeenCalledWith('postgres://example.test/sae', {
      max: 1,
      connect_timeout: 5,
      connection: {
        lock_timeout: 5000,
        statement_timeout: 60000,
      },
    });
    expect(migrateMock).toHaveBeenCalledWith(
      {},
      { migrationsFolder: 'src/infra/db/migrations' },
    );
    expect(end).toHaveBeenCalledOnce();
  });
});
