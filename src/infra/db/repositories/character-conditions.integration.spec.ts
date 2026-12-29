import { eq, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import { integrationEnabled } from '@test/integration-env.js';
import { createSeed, type SeededTable } from '@test/integration-db.js';
import { db } from '@infra/db/index.js';
import { character } from '@infra/db/schema.js';
import { characterRepository } from './character.repository.js';

const { cleanupSeed, seedCharacter, seedTable } = createSeed('conditions');

describe.skipIf(!integrationEnabled)('character conditions (real DB)', () => {
  const characters = characterRepository();
  let table: SeededTable;

  beforeAll(async () => {
    table = await seedTable();
  });

  afterAll(cleanupSeed);

  it('has a non-null text array with an empty default', async () => {
    const columns = await db.execute(sql`
      SELECT udt_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'character'
        AND column_name = 'conditions'
    `);

    expect(columns).toEqual([
      { udt_name: '_text', is_nullable: 'NO', column_default: "'{}'::text[]" },
    ]);
  });

  it('has one validated check and one matching migration entry', async () => {
    const checks = await db.execute(sql`
      SELECT convalidated FROM pg_constraint
      WHERE conrelid = 'public.character'::regclass AND contype = 'c'
        AND conname = 'character_conditions_check'
    `);
    expect(checks).toEqual([{ convalidated: true }]);

    const migration = readMigrationFiles({
      migrationsFolder: 'src/infra/db/migrations',
    }).find(({ sql }) =>
      sql.some((statement) =>
        statement.includes('ADD CONSTRAINT "character_conditions_check"'),
      ),
    );
    assert.isDefined(migration);
    const entries = await db.execute(sql`
      SELECT hash FROM drizzle.__drizzle_migrations
      WHERE created_at = ${migration.folderMillis}
    `);
    expect(entries).toEqual([{ hash: migration.hash }]);
  });

  it('defaults new characters to no conditions', async () => {
    const row = await seedCharacter(table);
    expect(row.conditions).toEqual([]);
    expect(await characters.findById(row.id)).toMatchObject({ conditions: [] });
  });

  it.each(
    [
      [],
      ['paralisado'],
      ['caído'],
      ['imobilizado'],
      ['envenenado'],
      ['paralisado', 'caído'],
      ['paralisado', 'imobilizado'],
      ['paralisado', 'envenenado'],
      ['caído', 'imobilizado'],
      ['caído', 'envenenado'],
      ['imobilizado', 'envenenado'],
      ['paralisado', 'caído', 'imobilizado'],
      ['paralisado', 'caído', 'envenenado'],
      ['paralisado', 'imobilizado', 'envenenado'],
      ['caído', 'imobilizado', 'envenenado'],
      ['paralisado', 'caído', 'imobilizado', 'envenenado'],
    ].map((conditions) => ({ conditions })),
  )(
    'reads $conditions independently of afflictions and vitals',
    async ({ conditions }) => {
      const row = await seedCharacter(table, {
        afflictions: ['fobia'],
        currentHp: 13,
        currentEffort: 4,
      });
      await db
        .update(character)
        .set({ conditions })
        .where(eq(character.id, row.id));

      expect(await characters.findById(row.id)).toMatchObject({
        conditions,
        afflictions: ['fobia'],
        currentHp: 13,
        currentEffort: 4,
        version: row.version,
      });
    },
  );

  it.each([
    '{caído,caído}',
    '{desconhecido}',
    '{caido}',
    '{NULL}',
    '{caído,paralisado}',
    '{paralisado,caído,imobilizado,envenenado,caído}',
    '{{caído}}',
  ])('rejects %s at the check constraint', async (value) => {
    const row = await seedCharacter(table);
    await expect(
      db
        .update(character)
        .set({ conditions: sql`${value}::text[]` })
        .where(eq(character.id, row.id)),
    ).rejects.toMatchObject({
      cause: { code: '23514', constraint_name: 'character_conditions_check' },
    });
  });

  it('rejects a null column', async () => {
    const row = await seedCharacter(table);
    await expect(
      db
        .update(character)
        .set({ conditions: sql`NULL` })
        .where(eq(character.id, row.id)),
    ).rejects.toMatchObject({
      cause: { code: '23502', column_name: 'conditions' },
    });
  });
});
