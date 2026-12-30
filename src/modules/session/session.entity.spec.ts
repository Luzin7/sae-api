import { describe, expect, it } from 'vitest';
import {
  decodeLogCursor,
  encodeLogCursor,
  parseSessionEventPayload,
} from './session.entity.js';

const LEGACY_ROW = {
  active: true,
  turnIndex: 0,
  round: 1,
  entries: [
    {
      combatantId: 'c-1',
      kind: 'monster',
      refId: 'mon-1',
      name: 'Goblin',
      initiativeValue: 7,
      hasRolled: true,
    },
  ],
};

const FRESH_ROW = {
  active: true,
  turnIndex: 0,
  round: 1,
  entries: [
    {
      combatantId: 'c-1',
      kind: 'monster',
      refId: 'mon-1',
      name: 'Goblin',
      initiativeValue: 7,
      hasRolled: true,
      currentHp: 15,
      maxHp: 20,
      currentEffort: 8,
      maxEffort: 10,
      afflictions: ['fobia'],
      cognition: 2,
      psyche: -2,
      instinct: 0,
      constitution: 3,
      motricity: 1,
      perception: 0,
    },
  ],
};

describe('combat_state parse of stored rows', () => {
  it('parses a row written before the instance snapshot fields existed', () => {
    const parsed = parseSessionEventPayload('combat_state', LEGACY_ROW);

    expect(parsed).toEqual({
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [
        {
          combatantId: 'c-1',
          kind: 'monster',
          refId: 'mon-1',
          name: 'Goblin',
          initiativeValue: 7,
          hasRolled: true,
          currentHp: null,
          maxHp: null,
          currentEffort: null,
          maxEffort: null,
          afflictions: [],
          cognition: null,
          psyche: null,
          instinct: null,
          constitution: null,
          motricity: null,
          perception: null,
        },
      ],
    });
  });

  it('round-trips a row written with real instance values', () => {
    expect(parseSessionEventPayload('combat_state', FRESH_ROW)).toEqual(
      FRESH_ROW,
    );
  });
});

describe('dice_roll parse of stored rows', () => {
  it('parses a legacy dice_roll row without kept-die and bonus fields', () => {
    const legacy = {
      expression: 'perception',
      results: [12, 18],
      total: 22,
      testId: 'test-1',
      cd: 15,
      success: true,
      characterId: 'char-1',
      skillId: 'skill-1',
    };

    expect(parseSessionEventPayload('dice_roll', legacy)).toEqual(legacy);
  });

  it('round-trips an enriched dice_roll row', () => {
    const enriched = {
      expression: 'perception',
      results: [12, 18],
      result: 18,
      kind: 'best' as const,
      skillBonus: 2,
      bExp: 2,
      total: 22,
      testId: 'test-1',
      cd: 15,
      success: true,
      characterId: 'char-1',
      skillId: 'skill-1',
      declaredSkillId: 'skill-1',
      grade: 3,
    };

    expect(parseSessionEventPayload('dice_roll', enriched)).toEqual(enriched);
  });
});

describe('test_declared parse of stored rows', () => {
  it('parses a legacy test_declared row without eligibleCharacterIds', () => {
    const legacy = {
      testId: 'test-1',
      skillId: 'skill-1',
      grade: 3,
      cd: 15,
      mode: 'open' as const,
      targetCharacterId: null,
      targetName: null,
    };

    expect(parseSessionEventPayload('test_declared', legacy)).toEqual(legacy);
  });

  it('round-trips a test_declared row with eligibleCharacterIds', () => {
    const current = {
      testId: 'test-1',
      skillId: 'skill-1',
      grade: 3,
      cd: 15,
      mode: 'open' as const,
      targetCharacterId: null,
      targetName: null,
      eligibleCharacterIds: ['char-1', 'char-2'],
    };

    expect(parseSessionEventPayload('test_declared', current)).toEqual(current);
  });
});

describe('session log cursor codec', () => {
  const ID = '11111111-1111-1111-1111-111111111111';

  it('round-trips a microsecond timestamp cursor losslessly', () => {
    const cursor = {
      createdAt: '2026-12-29T20:15:00.123456Z',
      id: ID,
    };

    const encoded = encodeLogCursor(cursor);

    expect(decodeLogCursor(encoded)).toEqual(cursor);
  });

  it('returns null for malformed or invalid cursors', () => {
    expect(decodeLogCursor('not-valid-base64!')).toBeNull();
    expect(
      decodeLogCursor(
        Buffer.from('{"createdAt":"bad","id":"nope"}').toString('base64url'),
      ),
    ).toBeNull();
    expect(
      decodeLogCursor(
        Buffer.from(
          JSON.stringify({ createdAt: '2026-12-29T20:15:00Z', id: 'not-uuid' }),
        ).toString('base64url'),
      ),
    ).toBeNull();
    expect(
      decodeLogCursor(
        Buffer.from(
          JSON.stringify({
            createdAt: '0000-01-01T00:00:00.000000Z',
            id: ID,
          }),
        ).toString('base64url'),
      ),
    ).toBeNull();
  });
});
