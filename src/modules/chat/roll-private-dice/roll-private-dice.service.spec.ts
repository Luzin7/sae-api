import { describe, expect, it, vi } from 'vitest';
import {
  ChatCharacterNotFoundError,
  ChatForbiddenError,
  ChatSessionNotFoundError,
  ChatSkillNotFoundError,
} from '../chat.errors.js';
import {
  makePrivateReader,
  makePrivateSnapshot,
  sequenceRng,
} from '../chat.testkit.js';
import { RollPrivateDiceService } from './roll-private-dice.service.js';

const input = {
  sessionId: 'session',
  playerId: 'p1',
  characterId: 'hero',
  skillId: 'skill',
};
const snapshot = makePrivateSnapshot();
const character = snapshot.character!;

function setup() {
  const reader = makePrivateReader(snapshot);
  const rng = vi.fn(sequenceRng([19, 2]));
  const service = new RollPrivateDiceService(reader, rng);
  return { reader, service, rng };
}

describe('RollPrivateDiceService', () => {
  it('keeps the worst die without proficiency or test metadata', async () => {
    const { service, reader } = setup();
    expect(await service.execute(input)).toEqual({
      playerId: 'p1',
      playerName: 'Ana',
      characterId: 'hero',
      skillId: 'skill',
      attribute: 'perception',
      kind: 'worst',
      rolls: [19, 2],
      result: 2,
      bExp: 3,
      skillBonus: 0,
      total: 5,
    });
    expect(reader.read).toHaveBeenCalledExactlyOnceWith(
      input,
      expect.any(Function),
    );
  });

  it.each([
    ['master', { masterId: 'p1' }, ChatForbiddenError],
    ['non-member', { memberId: null }, ChatForbiddenError],
    [
      'foreign character',
      { character: { ...character, gameId: 'other' } },
      ChatCharacterNotFoundError,
    ],
    ['missing character', { character: null }, ChatCharacterNotFoundError],
    [
      'another owner',
      { character: { ...character, playerId: 'other' }, attribute: null },
      ChatForbiddenError,
    ],
    ['missing skill', { attribute: null }, ChatSkillNotFoundError],
    ['missing player', { playerName: null }, ChatForbiddenError],
  ] as const)('denies %s', async (_, override, error) => {
    const { reader, service, rng } = setup();
    reader.read.mockResolvedValueOnce(makePrivateSnapshot(override));
    await expect(service.execute(input)).rejects.toBeInstanceOf(error);
    expect(rng).not.toHaveBeenCalled();
  });

  it.each([
    [
      'lost membership',
      makePrivateSnapshot({ memberId: null }),
      ChatForbiddenError,
    ],
    [
      'changed ownership',
      makePrivateSnapshot({ character: { ...character, playerId: 'other' } }),
      ChatForbiddenError,
    ],
    [
      'replaced session',
      makePrivateSnapshot({ sessionId: 'other' }),
      ChatSessionNotFoundError,
    ],
    ['missing or closed session', null, ChatSessionNotFoundError],
  ] as const)('rejects %s during resolution', async (_, current, error) => {
    const { service, reader, rng } = setup();
    const pending = Promise.withResolvers<typeof snapshot | null>();
    reader.read.mockReturnValueOnce(pending.promise);
    const roll = service.execute(input);
    expect(reader.read).toHaveBeenCalledOnce();
    pending.resolve(current);
    await expect(roll).rejects.toBeInstanceOf(error);
    expect(rng).not.toHaveBeenCalled();
  });
});
