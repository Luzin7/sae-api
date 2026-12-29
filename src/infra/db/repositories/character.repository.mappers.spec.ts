import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { character } from '../schema.js';
import { toCharacter } from './character.repository.mappers.js';

type CharacterRow = typeof character.$inferSelect;

function makeCharacterRow(overrides: Partial<CharacterRow> = {}): CharacterRow {
  return {
    id: 'char-1',
    playerId: 'player-1',
    gameId: 'game-1',
    nickname: 'Hero',
    epithet: null,
    np: 1,
    cognition: -5,
    psyche: -5,
    instinct: -5,
    constitution: -5,
    motricity: -5,
    perception: -5,
    cognitionProficiency: 'imperito',
    psycheProficiency: 'imperito',
    instinctProficiency: 'imperito',
    constitutionProficiency: 'imperito',
    motricityProficiency: 'imperito',
    perceptionProficiency: 'imperito',
    maxHp: 26,
    maxEffort: 20,
    bExp: 0,
    currentHp: 26,
    currentEffort: 0,
    hairColor: null,
    heightCm: null,
    weightKg: null,
    size: null,
    background: null,
    profession: null,
    motivation: null,
    afflictions: [],
    conditions: [],
    socialClass: 'plebeu',
    vaalaques: 0,
    bonds: [],
    personality: null,
    posture: null,
    version: 0,
    clientRequestId: null,
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('toCharacter conditions', () => {
  it('returns conditions in canonical order', () => {
    const result = toCharacter(
      makeCharacterRow({
        conditions: ['envenenado', 'caído', 'paralisado'],
      }),
    );

    expect(result.conditions).toEqual(['paralisado', 'caído', 'envenenado']);
  });

  it('returns an empty list for empty conditions', () => {
    expect(
      toCharacter(makeCharacterRow({ conditions: [] })).conditions,
    ).toEqual([]);
  });

  it.each([
    { label: 'duplicates', conditions: ['caído', 'caído'] },
    { label: 'unknown value', conditions: ['desconhecido'] },
    { label: 'unaccented caido', conditions: ['caido'] },
    { label: 'null column', conditions: null as unknown as string[] },
    { label: 'null element', conditions: [null as unknown as string] },
  ])('rejects $label', ({ conditions }) => {
    expect(() => toCharacter(makeCharacterRow({ conditions }))).toThrow(
      ZodError,
    );
  });
});
