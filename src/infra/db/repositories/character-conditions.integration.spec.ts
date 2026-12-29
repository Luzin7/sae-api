import { eq, sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';
import { integrationEnabled } from '@test/integration-env.js';
import { createSeed, type SeededTable } from '@test/integration-db.js';
import { db } from '@infra/db/index.js';
import { character } from '@infra/db/schema.js';
import { characterAccessRepository } from './character-access.repository.js';
import { characterRepository } from './character.repository.js';

const {
  cleanupSeed,
  seedCharacter,
  seedInactiveSession,
  seedMonster,
  seedTable,
} = createSeed('conditions');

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

  describe('characterAccess.setConditions', () => {
    const access = characterAccessRepository();

    it('normalizes order, updates only conditions/version/updatedAt, and clears with []', async () => {
      const row = await seedCharacter(table, {
        afflictions: ['fobia'],
        currentHp: 13,
        currentEffort: 4,
      });

      const applied = await access.setConditions({
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: row.version,
        conditions: ['envenenado', 'paralisado'],
      });
      expect(applied).toEqual({
        status: 'ok',
        changed: true,
        characterId: row.id,
        conditions: ['paralisado', 'envenenado'],
        version: row.version + 1,
      });

      expect(await characters.findById(row.id)).toMatchObject({
        conditions: ['paralisado', 'envenenado'],
        afflictions: ['fobia'],
        currentHp: 13,
        currentEffort: 4,
        version: row.version + 1,
      });

      const cleared = await access.setConditions({
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: row.version + 1,
        conditions: [],
      });
      expect(cleared).toEqual({
        status: 'ok',
        changed: true,
        characterId: row.id,
        conditions: [],
        version: row.version + 2,
      });
    });

    it('returns changed: false without modifying updatedAt or version even with stale expectedVersion', async () => {
      const row = await seedCharacter(table, {
        conditions: ['paralisado', 'envenenado'],
        version: 5,
      });
      const before = await characters.findById(row.id);

      const result = await access.setConditions({
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: 1,
        conditions: ['envenenado', 'paralisado'],
      });
      const after = await characters.findById(row.id);

      expect(result).toEqual({
        status: 'ok',
        changed: false,
        characterId: row.id,
        conditions: ['paralisado', 'envenenado'],
        version: 5,
      });
      expect(after?.version).toBe(5);
      expect(after?.updatedAt.getTime()).toBe(before?.updatedAt.getTime());
    });

    it('commits one winner and one changed: false on parallel identical writes', async () => {
      const row = await seedCharacter(table);
      const input = {
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: row.version,
        conditions: ['caído', 'envenenado'] as ('caído' | 'envenenado')[],
      };

      const results = await Promise.all([
        access.setConditions(input),
        access.setConditions(input),
      ]);

      expect(
        results.filter((item) => item.status === 'ok' && item.changed),
      ).toHaveLength(1);
      expect(
        results.filter((item) => item.status === 'ok' && !item.changed),
      ).toHaveLength(1);
      expect(
        results.every(
          (item) => item.status === 'ok' && item.version === row.version + 1,
        ),
      ).toBe(true);
      expect(await characters.findById(row.id)).toMatchObject({
        conditions: ['caído', 'envenenado'],
        version: row.version + 1,
      });
    });

    it('commits one winner and one conflict on parallel divergent writes', async () => {
      const row = await seedCharacter(table);
      const base = {
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: row.version,
      };

      const results = await Promise.all([
        access.setConditions({ ...base, conditions: ['paralisado'] }),
        access.setConditions({ ...base, conditions: ['envenenado'] }),
      ]);

      expect(
        results.filter((item) => item.status === 'ok' && item.changed),
      ).toHaveLength(1);
      expect(results.filter((item) => item.status === 'conflict')).toHaveLength(
        1,
      );
    });

    it('preserves interleaved effort changes', async () => {
      const row = await seedCharacter(table, {
        currentEffort: 2,
        maxEffort: 20,
      });

      await access.changeEffort(row.id, 3, {
        sessionId: table.sessionId,
        playerId: table.master.id,
      });
      expect(
        await access.setConditions({
          sessionId: table.sessionId,
          playerId: table.master.id,
          characterId: row.id,
          expectedVersion: row.version,
          conditions: ['imobilizado'],
        }),
      ).toEqual({ status: 'conflict' });

      const retried = await access.setConditions({
        sessionId: table.sessionId,
        playerId: table.master.id,
        characterId: row.id,
        expectedVersion: row.version + 1,
        conditions: ['imobilizado'],
      });
      expect(retried).toMatchObject({
        status: 'ok',
        changed: true,
        version: row.version + 2,
      });
      expect(await characters.findById(row.id)).toMatchObject({
        currentEffort: 5,
        conditions: ['imobilizado'],
      });
    });

    it('aborts cleanly before UPDATE when the remaining deadline is exhausted', async () => {
      const row = await seedCharacter(table);
      let calls = 0;
      const timeLeft = () => {
        calls += 1;
        if (calls >= 2) throw new Error('deadline exceeded');
        return 5000;
      };

      await expect(
        access.setConditions(
          {
            sessionId: table.sessionId,
            playerId: table.master.id,
            characterId: row.id,
            expectedVersion: row.version,
            conditions: ['paralisado'],
          },
          timeLeft,
        ),
      ).rejects.toThrow('deadline exceeded');

      expect(await characters.findById(row.id)).toMatchObject({
        conditions: [],
        version: row.version,
      });
    });

    it('enforces master role, active session, and character belonging to game', async () => {
      const row = await seedCharacter(table);
      const inactiveSessionId = await seedInactiveSession(table.gameId);
      const monsterRow = await seedMonster(table.master.id);
      const otherTable = await seedTable();

      expect(
        await access.setConditions({
          sessionId: table.sessionId,
          playerId: table.member.id,
          characterId: row.id,
          expectedVersion: row.version,
          conditions: ['caído'],
        }),
      ).toEqual({ status: 'not-master' });

      expect(
        await access.setConditions({
          sessionId: inactiveSessionId,
          playerId: table.master.id,
          characterId: row.id,
          expectedVersion: row.version,
          conditions: ['caído'],
        }),
      ).toEqual({ status: 'session-not-found' });

      expect(
        await access.setConditions({
          sessionId: table.sessionId,
          playerId: table.master.id,
          characterId: monsterRow.id,
          expectedVersion: 0,
          conditions: ['caído'],
        }),
      ).toEqual({ status: 'character-not-found' });

      expect(
        await access.setConditions({
          sessionId: table.sessionId,
          playerId: table.master.id,
          characterId: (await seedCharacter(otherTable)).id,
          expectedVersion: 0,
          conditions: ['caído'],
        }),
      ).toEqual({ status: 'character-not-found' });
    });
  });
});
