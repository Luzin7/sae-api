import { describe, expect, it, vi } from 'vitest';
import type { SetConditionsOutcome } from '../character-access.contract.js';
import {
  ChatCharacterNotFoundError,
  ChatConditionsVersionConflictError,
  ChatForbiddenError,
  ChatSessionNotFoundError,
  MasterOnlyError,
  SetConditionsTimeoutError,
} from '../chat.errors.js';
import { makeCharacterAccess } from '../chat.testkit.js';
import { SetConditionsService } from './set-conditions.service.js';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const MASTER_ID = '77777777-7777-4777-8777-777777777777';
const PLAYER_ID = '55555555-5555-4555-8555-555555555555';
const CHARACTER_ID = '44444444-4444-4444-8444-444444444444';

function setup() {
  const characters = makeCharacterAccess();
  vi.mocked(characters.setConditions).mockResolvedValue({
    status: 'ok',
    changed: true,
    characterId: CHARACTER_ID,
    conditions: ['paralisado', 'envenenado'],
    version: 4,
  });

  const service = new SetConditionsService(characters);
  const command = {
    playerId: MASTER_ID,
    sessionId: SESSION_ID,
    characterId: CHARACTER_ID,
    expectedVersion: 3,
    conditions: ['envenenado', 'paralisado'] as ('envenenado' | 'paralisado')[],
  };

  return { service, command, characters };
}

describe('SetConditionsService', () => {
  it('normalizes conditions and writes once through characterAccess without pre-reads', async () => {
    const { service, command, characters } = setup();

    const result = await service.execute(command);

    expect(result).toEqual({
      changed: true,
      characterId: CHARACTER_ID,
      conditions: ['paralisado', 'envenenado'],
      version: 4,
    });
    expect(characters.findById).not.toHaveBeenCalled();
    expect(characters.setConditions).toHaveBeenCalledWith(
      {
        sessionId: SESSION_ID,
        playerId: MASTER_ID,
        characterId: CHARACTER_ID,
        expectedVersion: 3,
        conditions: ['paralisado', 'envenenado'],
      },
      expect.any(Function),
    );
  });

  it('returns changed: false without failing when already matching', async () => {
    const { service, command, characters } = setup();
    vi.mocked(characters.setConditions).mockResolvedValue({
      status: 'ok',
      changed: false,
      characterId: CHARACTER_ID,
      conditions: ['paralisado', 'envenenado'],
      version: 7,
    });

    const result = await service.execute({ ...command, expectedVersion: 2 });

    expect(result).toEqual({
      changed: false,
      characterId: CHARACTER_ID,
      conditions: ['paralisado', 'envenenado'],
      version: 7,
    });
  });

  it.each<[SetConditionsOutcome, new () => Error]>([
    [{ status: 'session-not-found' }, ChatSessionNotFoundError],
    [{ status: 'game-not-found' }, ChatForbiddenError],
    [{ status: 'not-master' }, MasterOnlyError],
    [{ status: 'character-not-found' }, ChatCharacterNotFoundError],
    [{ status: 'conflict' }, ChatConditionsVersionConflictError],
  ])('maps %j to domain error', async (outcome, ErrorClass) => {
    const { service, command, characters } = setup();
    vi.mocked(characters.setConditions).mockResolvedValue(outcome);

    await expect(
      service.execute({ ...command, playerId: PLAYER_ID }),
    ).rejects.toBeInstanceOf(ErrorClass);
  });

  it('times out at six seconds and reports a late changed: true commit', async () => {
    const { service, command, characters } = setup();
    const pending = Promise.withResolvers<SetConditionsOutcome>();
    const started = Promise.withResolvers<void>();
    const onLateCommit = vi.fn();
    vi.mocked(characters.setConditions).mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const result = service.execute(command, { onLateCommit });
      const caught = result.catch((error: unknown) => error);
      await started.promise;
      await vi.advanceTimersByTimeAsync(6000);
      expect(await caught).toBeInstanceOf(SetConditionsTimeoutError);
      expect(onLateCommit).not.toHaveBeenCalled();

      pending.resolve({
        status: 'ok',
        changed: true,
        characterId: CHARACTER_ID,
        conditions: ['paralisado', 'envenenado'],
        version: 4,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(onLateCommit).toHaveBeenCalledExactlyOnceWith({
        changed: true,
        characterId: CHARACTER_ID,
        conditions: ['paralisado', 'envenenado'],
        version: 4,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<SetConditionsOutcome>([
    {
      status: 'ok',
      changed: false,
      characterId: CHARACTER_ID,
      conditions: ['paralisado'],
      version: 3,
    },
    { status: 'conflict' },
  ])('does not invoke onLateCommit for late %j', async (lateOutcome) => {
    const { service, command, characters } = setup();
    const pending = Promise.withResolvers<SetConditionsOutcome>();
    const started = Promise.withResolvers<void>();
    const onLateCommit = vi.fn();
    vi.mocked(characters.setConditions).mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const result = service.execute(command, { onLateCommit });
      const caught = result.catch((error: unknown) => error);
      await started.promise;
      await vi.advanceTimersByTimeAsync(6000);
      expect(await caught).toBeInstanceOf(SetConditionsTimeoutError);

      pending.resolve(lateOutcome);
      await vi.advanceTimersByTimeAsync(0);
      expect(onLateCommit).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
