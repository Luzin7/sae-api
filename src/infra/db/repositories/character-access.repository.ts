import { and, eq, sql } from 'drizzle-orm';
import type { AttributeKey } from '@shared/rules/attributes.js';
import {
  normalizeConditions,
  type Condition,
} from '@shared/rules/conditions.js';
import type {
  CharacterAccess,
  CharacterSkillRef,
  CharacterSnapshot,
  VitalsChangeLog,
  EffortChangeResult,
  HpChangeResult,
  SetConditionsInput,
  SetConditionsOutcome,
  SkillRef,
} from '@modules/chat/character-access.contract.js';
import { ChatCharacterNotFoundError } from '@modules/chat/chat.errors.js';
import { db } from '../index.js';
import { character, characterSkill, game, session, skill } from '../schema.js';
import {
  changeLockedCharacterEffort,
  changeLockedCharacterHp,
} from './character-vitals.js';

const DEFAULT_CONDITIONS_BUDGET_MS = 6000;
const CONDITIONS_LOCK_TIMEOUT_MS = 2000;
const CONDITIONS_STATEMENT_TIMEOUT_MS = 4000;

function conditionsEqual(a: Condition[], b: Condition[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

type CharacterRow = typeof character.$inferSelect;

function toSnapshot(row: CharacterRow): CharacterSnapshot {
  const attributes: Record<AttributeKey, number> = {
    cognition: row.cognition,
    psyche: row.psyche,
    instinct: row.instinct,
    constitution: row.constitution,
    motricity: row.motricity,
    perception: row.perception,
  };

  return {
    id: row.id,
    gameId: row.gameId,
    playerId: row.playerId,
    name: row.nickname,
    currentHp: row.currentHp,
    maxHp: row.maxHp,
    currentEffort: row.currentEffort,
    maxEffort: row.maxEffort,
    bExp: row.bExp,
    attributes,
  };
}

export function characterAccessRepository(): CharacterAccess {
  return {
    async findById(characterId: string): Promise<CharacterSnapshot | null> {
      const [row] = await db
        .select()
        .from(character)
        .where(eq(character.id, characterId))
        .limit(1);

      return row ? toSnapshot(row) : null;
    },

    async findSkillById(skillId: string): Promise<SkillRef | null> {
      const [row] = await db
        .select({ id: skill.id, attribute: skill.attribute })
        .from(skill)
        .where(eq(skill.id, skillId))
        .limit(1);

      return row ?? null;
    },

    async findSkillForCharacter(
      characterId: string,
      skillId: string,
    ): Promise<CharacterSkillRef | null> {
      const [row] = await db
        .select({
          skillId: characterSkill.skillId,
          proficiencyBonus: characterSkill.proficiencyBonus,
        })
        .from(characterSkill)
        .where(
          and(
            eq(characterSkill.characterId, characterId),
            eq(characterSkill.skillId, skillId),
          ),
        )
        .limit(1);

      return row ?? null;
    },

    async changeEffort(
      characterId: string,
      delta: number,
      log: VitalsChangeLog,
    ): Promise<EffortChangeResult> {
      const change = await changeLockedCharacterEffort(
        db,
        characterId,
        delta,
        log,
      );
      if (!change) throw new ChatCharacterNotFoundError();

      return {
        oldEffort: change.oldEffort,
        newEffort: change.row.currentEffort,
        oldHp: change.oldHp,
        newHp: change.row.currentHp,
      };
    },

    async changeHp(
      characterId: string,
      delta: number,
      log: VitalsChangeLog,
    ): Promise<HpChangeResult> {
      const change = await changeLockedCharacterHp(db, characterId, delta, log);
      if (!change) throw new ChatCharacterNotFoundError();

      return { oldHp: change.oldHp, newHp: change.row.currentHp };
    },

    async setConditions(
      input: SetConditionsInput,
      timeLeft?: () => number,
    ): Promise<SetConditionsOutcome> {
      const nextConditions = normalizeConditions(input.conditions);

      return db.transaction(async (tx) => {
        const budget = timeLeft ? timeLeft() : DEFAULT_CONDITIONS_BUDGET_MS;
        const lockTimeoutMs = Math.max(
          1,
          Math.min(CONDITIONS_LOCK_TIMEOUT_MS, Math.floor(budget)),
        );
        const statementTimeoutMs = Math.max(
          1,
          Math.min(CONDITIONS_STATEMENT_TIMEOUT_MS, Math.floor(budget)),
        );
        await tx.execute(
          sql`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true), set_config('statement_timeout', ${`${statementTimeoutMs}ms`}, true)`,
        );

        const [activeSession] = await tx
          .select({
            id: session.id,
            gameId: session.gameId,
            isActive: session.isActive,
          })
          .from(session)
          .where(eq(session.id, input.sessionId))
          .for('share');
        if (!activeSession?.isActive) return { status: 'session-not-found' };

        const [table] = await tx
          .select({ id: game.id, masterId: game.masterId })
          .from(game)
          .where(eq(game.id, activeSession.gameId))
          .for('share');
        if (!table) return { status: 'game-not-found' };
        if (table.masterId !== input.playerId) return { status: 'not-master' };

        const [locked] = await tx
          .select({
            id: character.id,
            gameId: character.gameId,
            conditions: character.conditions,
            version: character.version,
          })
          .from(character)
          .where(
            and(
              eq(character.id, input.characterId),
              eq(character.gameId, activeSession.gameId),
            ),
          )
          .for('update');
        if (!locked) return { status: 'character-not-found' };

        const currentConditions = normalizeConditions(locked.conditions);
        if (conditionsEqual(currentConditions, nextConditions)) {
          return {
            status: 'ok',
            changed: false,
            characterId: locked.id,
            conditions: currentConditions,
            version: locked.version,
          };
        }

        if (locked.version !== input.expectedVersion) {
          return { status: 'conflict' };
        }

        const updateBudget = timeLeft
          ? timeLeft()
          : DEFAULT_CONDITIONS_BUDGET_MS;
        const updateStatementTimeoutMs = Math.max(
          1,
          Math.min(CONDITIONS_STATEMENT_TIMEOUT_MS, Math.floor(updateBudget)),
        );
        await tx.execute(
          sql`SELECT set_config('statement_timeout', ${`${updateStatementTimeoutMs}ms`}, true)`,
        );

        const [updated] = await tx
          .update(character)
          .set({
            conditions: nextConditions,
            version: sql`${character.version} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(character.id, input.characterId),
              eq(character.gameId, activeSession.gameId),
              eq(character.version, input.expectedVersion),
            ),
          )
          .returning({
            id: character.id,
            conditions: character.conditions,
            version: character.version,
          });
        if (!updated) return { status: 'conflict' };

        return {
          status: 'ok',
          changed: true,
          characterId: updated.id,
          conditions: normalizeConditions(updated.conditions),
          version: updated.version,
        };
      });
    },
  };
}
