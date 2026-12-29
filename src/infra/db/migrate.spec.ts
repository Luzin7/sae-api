import { afterEach, describe, expect, it, vi } from 'vitest';

const end = vi.fn().mockResolvedValue(undefined);
const postgresMock = vi.fn<
  (url: string, options: Record<string, unknown>) => { end: typeof end }
>(() => ({ end }));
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

  it('configures single connection and connect timeout without startup params', async () => {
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
    });
    expect(postgresMock.mock.calls[0]?.[1]).not.toHaveProperty('connection');
    expect(migrateMock).toHaveBeenCalledWith(
      {},
      { migrationsFolder: 'src/infra/db/migrations' },
    );
    expect(end).toHaveBeenCalledOnce();
  });
});
