import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryMessageBus } from '../chat.bus.js';
import type {
  CharacterSnapshot,
  CharacterSkillRef,
  SkillRef,
} from '../character-access.contract.js';
import type { DiceRolledEvent } from '../chat.entity.js';
import {
  ChatAlreadyRolledError,
  ChatCharacterNotFoundError,
  ChatForbiddenError,
  ChatSkillNotFoundError,
  ChatTestClosedError,
  ChatTestNotFoundError,
} from '../chat.errors.js';
import type { ChatMessageRepository } from '../chat.repository.js';
import {
  fixedRng,
  makeCharacterAccess,
  makeChatMessages,
  makeCombat,
  makeGameAccess,
  makePlayerDirectory,
} from '../chat.testkit.js';
import type {
  CombatantPayload,
  CombatStatePayload,
} from '@modules/session/session.entity.js';
import { RollDiceService } from './roll-dice.service.js';

function makeSnapshot(
  overrides: Partial<CharacterSnapshot> = {},
): CharacterSnapshot {
  return {
    id: 'char-1',
    gameId: 'game-1',
    playerId: 'p1',
    name: 'Hero',
    currentHp: 20,
    maxHp: 26,
    currentEffort: 0,
    maxEffort: 20,
    bExp: 2,
    attributes: {
      cognition: -5,
      psyche: -5,
      instinct: -5,
      constitution: 3,
      motricity: -5,
      perception: -5,
    },
    ...overrides,
  };
}

const SKILL: SkillRef = { id: 'skill-1', attribute: 'constitution' };
const ASSOCIATION: CharacterSkillRef = {
  skillId: 'skill-1',
  proficiencyBonus: 4,
};

function makeRollMessages(): ChatMessageRepository {
  const messages = makeChatMessages();
  vi.mocked(messages.hasRolledTest).mockResolvedValue(false);
  vi.mocked(messages.isTestClosed).mockResolvedValue(false);

  return messages;
}

function makeEntry(
  overrides: Partial<CombatantPayload> = {},
): CombatantPayload {
  return {
    combatantId: 'c-1',
    kind: 'character',
    refId: 'char-1',
    name: 'Hero',
    initiativeValue: 10,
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
    ...overrides,
  };
}

function makeCombatState(
  entries: CombatantPayload[],
  overrides: Partial<CombatStatePayload> = {},
): CombatStatePayload {
  return { active: true, turnIndex: 0, round: 1, entries, ...overrides };
}

function build() {
  const messages = makeRollMessages();
  const access = makeGameAccess();
  const characters = makeCharacterAccess();
  const players = makePlayerDirectory({ p1: 'Ana' });
  const combat = makeCombat();
  const bus = new InMemoryMessageBus();
  const service = new RollDiceService(
    messages,
    access,
    characters,
    players,
    bus,
    fixedRng(10),
    combat,
  );

  vi.mocked(messages.findSession).mockResolvedValue({
    id: 'session-1',
    gameId: 'game-1',
  });
  vi.mocked(access.findById).mockResolvedValue({
    id: 'game-1',
    masterId: 'master-1',
  });
  vi.mocked(access.isMember).mockResolvedValue(true);
  vi.mocked(characters.findById).mockResolvedValue(makeSnapshot());
  vi.mocked(characters.findSkillById).mockResolvedValue(SKILL);
  vi.mocked(characters.findSkillForCharacter).mockResolvedValue(ASSOCIATION);
  vi.mocked(combat.findState).mockResolvedValue(null);

  return { messages, access, characters, players, combat, bus, service };
}

describe('RollDiceService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('resolves attribute, bonus and BExp from persisted state, never the frame', async () => {
    const { combat, bus, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([makeEntry()]),
    );
    const publish = vi.spyOn(bus, 'publish');

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
    });

    const expected: DiceRolledEvent = {
      playerId: 'p1',
      playerName: 'Ana',
      characterId: 'char-1',
      skillId: 'skill-1',
      attribute: 'constitution',
      rolls: [10, 10, 10],
      result: 10,
      kind: 'best',
      skillBonus: 4,
      bExp: 2,
      total: 16,
    };
    expect(result).toEqual(expected);
    expect(publish).toHaveBeenCalledWith('session:session-1', {
      type: 'dice.rolled',
      roll: expected,
    });
  });

  it('persists the roll before broadcasting', async () => {
    const { messages, combat, bus, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([makeEntry()]),
    );
    const publish = vi.spyOn(bus, 'publish');

    await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
    });

    expect(messages.appendLog).toHaveBeenCalledWith({
      sessionId: 'session-1',
      playerId: 'p1',
      eventType: 'dice_roll',
      payload: {
        expression: 'constitution',
        characterId: 'char-1',
        skillId: 'skill-1',
        results: [10, 10, 10],
        result: 10,
        kind: 'best',
        skillBonus: 4,
        bExp: 2,
        total: 16,
      },
    });
    expect(
      vi.mocked(messages.appendLog).mock.invocationCallOrder[0],
    ).toBeLessThan(publish.mock.invocationCallOrder[0] ?? 0);
  });

  it('errors when the character is not in the session game', async () => {
    const { characters, service } = build();
    vi.mocked(characters.findById).mockResolvedValue(
      makeSnapshot({ gameId: 'other-game' }),
    );

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
      }),
    ).rejects.toBeInstanceOf(ChatCharacterNotFoundError);
  });

  it('errors when the skill does not exist', async () => {
    const { characters, service } = build();
    vi.mocked(characters.findSkillById).mockResolvedValue(null);

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'missing',
      }),
    ).rejects.toBeInstanceOf(ChatSkillNotFoundError);
  });

  it('forbids rolling a character owned by another player', async () => {
    const { characters, service } = build();
    vi.mocked(characters.findById).mockResolvedValue(
      makeSnapshot({ playerId: 'someone-else' }),
    );

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
      }),
    ).rejects.toBeInstanceOf(ChatForbiddenError);
  });

  it('allows the master to roll for another player', async () => {
    const { access, characters, service } = build();
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'p1',
    });
    vi.mocked(characters.findById).mockResolvedValue(
      makeSnapshot({ playerId: 'someone-else' }),
    );

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
    });

    expect(result.total).toBe(16);
  });

  it('errors when a declared test cannot be found', async () => {
    const { messages, service } = build();
    vi.mocked(messages.findTestById).mockResolvedValue(null);

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
        testId: 'missing',
      }),
    ).rejects.toBeInstanceOf(ChatTestNotFoundError);
  });

  it('persists the test outcome and broadcasts it when the test applies', async () => {
    const { messages, bus, service } = build();
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-1',
      skillId: 'skill-1',
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });
    const publish = vi.spyOn(bus, 'publish');

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
      testId: 'test-1',
    });

    expect(result.testId).toBe('test-1');
    expect(result.cd).toBe(15);
    expect(result.success).toBe(true);
    expect(messages.appendLog).toHaveBeenCalledWith({
      sessionId: 'session-1',
      playerId: 'p1',
      eventType: 'dice_roll',
      payload: {
        expression: 'constitution',
        characterId: 'char-1',
        skillId: 'skill-1',
        results: [10, 10, 10],
        result: 10,
        kind: 'best',
        skillBonus: 4,
        bExp: 2,
        total: 16,
        testId: 'test-1',
        cd: 15,
        success: true,
        declaredSkillId: 'skill-1',
      },
    });
    expect(publish).toHaveBeenCalledWith('session:session-1', {
      type: 'dice.rolled',
      roll: result,
    });
  });

  it.each([
    { cd: 17, success: false },
    { cd: 16, success: true },
    { cd: 15, success: true },
  ])(
    'judges total 16 against cd $cd as success=$success',
    async ({ cd, success }) => {
      const { messages, service } = build();
      vi.mocked(messages.findTestById).mockResolvedValue({
        testId: 'test-1',
        skillId: 'skill-1',
        cd,
        mode: 'open',
        targetCharacterId: null,
        targetName: null,
      });

      const result = await service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
        testId: 'test-1',
      });

      expect(result.total).toBe(16);
      expect(result.success).toBe(success);
      expect(messages.appendLog).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ cd, success }),
        }),
      );
    },
  );

  it('accepts another skill, records declaredSkillId and judges against the test cd', async () => {
    const { messages, characters, service } = build();
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-1',
      skillId: 'skill-1',
      grade: 3,
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });
    vi.mocked(characters.findSkillById).mockResolvedValue({
      id: 'skill-2',
      attribute: 'constitution',
    });
    vi.mocked(characters.findSkillForCharacter).mockResolvedValue(null);

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-2',
      testId: 'test-1',
    });

    expect(result.skillId).toBe('skill-2');
    expect(result.declaredSkillId).toBe('skill-1');
    expect(result.grade).toBe(3);
    expect(result.cd).toBe(15);
    expect(result.success).toBe(false);
    expect(messages.appendLog).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          characterId: 'char-1',
          skillId: 'skill-2',
          declaredSkillId: 'skill-1',
          grade: 3,
        }),
      }),
    );
  });

  it('resolves a targeted test when the rolled skill and target match', async () => {
    const { messages, service } = build();
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-2',
      skillId: 'skill-1',
      cd: 15,
      mode: 'targeted',
      targetCharacterId: 'char-1',
      targetName: 'Ana',
    });

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
      testId: 'test-2',
    });

    expect(result.testId).toBe('test-2');
    expect(result.cd).toBe(15);
    expect(result.success).toBe(true);
  });

  it('rejects a targeted test aimed at another character', async () => {
    const { messages, characters, service } = build();
    vi.mocked(characters.findById).mockResolvedValue(
      makeSnapshot({ id: 'char-2', playerId: 'p1' }),
    );
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-3',
      skillId: 'skill-1',
      cd: 15,
      mode: 'targeted',
      targetCharacterId: 'char-1',
      targetName: 'Ana',
    });

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-2',
        skillId: 'skill-1',
        testId: 'test-3',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.any(String),
    });
  });

  it('allows a player to roll their own character on their combat turn without a test', async () => {
    const { combat, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([makeEntry()]),
    );

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
    });

    expect(result.total).toBe(16);
    expect(result.testId).toBeUndefined();
  });

  it('rejects a roll with no test when combat is not active', async () => {
    const { combat, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(null);

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.any(String),
    });
  });

  it('rejects a roll when the current combatant is another player character', async () => {
    const { combat, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([makeEntry({ refId: 'char-2', name: 'Bia' })]),
    );

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.any(String),
    });
  });

  it('rejects a roll when the current combatant is a monster', async () => {
    const { combat, service } = build();
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([
        makeEntry({ kind: 'monster', refId: 'mon-1', name: 'Goblin' }),
      ]),
    );

    await expect(
      service.execute({
        playerId: 'p1',
        sessionId: 'session-1',
        characterId: 'char-1',
        skillId: 'skill-1',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.any(String),
    });
  });

  it('rejects a second roll of the same test by the same player', async () => {
    const { messages, service } = build();
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-1',
      skillId: 'skill-1',
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });
    vi.mocked(messages.hasRolledTest)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const input = {
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
      testId: 'test-1',
    };
    const first = await service.execute(input);
    expect(first.testId).toBe('test-1');

    await expect(service.execute(input)).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.any(String),
    });
  });

  it('allows the master with a test during another combatant turn', async () => {
    const { messages, access, characters, combat, service } = build();
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'p1',
    });
    vi.mocked(characters.findById).mockResolvedValue(
      makeSnapshot({ playerId: 'someone-else' }),
    );
    vi.mocked(combat.findState).mockResolvedValue(
      makeCombatState([
        makeEntry({ kind: 'monster', refId: 'mon-1', name: 'Goblin' }),
      ]),
    );
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: 'test-1',
      skillId: 'skill-1',
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });

    const result = await service.execute({
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
      testId: 'test-1',
    });

    expect(result.testId).toBe('test-1');
  });

  describe('closed and duplicate tests', () => {
    const openTest = {
      testId: 'test-1',
      skillId: 'skill-1',
      cd: 15,
      mode: 'open' as const,
      targetCharacterId: null,
      targetName: null,
    };
    const rollInput = {
      playerId: 'p1',
      sessionId: 'session-1',
      characterId: 'char-1',
      skillId: 'skill-1',
      testId: 'test-1',
    };

    it('rejects a roll on a closed test with 409', async () => {
      const { messages, service } = build();
      vi.mocked(messages.findTestById).mockResolvedValue(openTest);
      vi.mocked(messages.isTestClosed).mockResolvedValue(true);

      await expect(service.execute(rollInput)).rejects.toBeInstanceOf(
        ChatTestClosedError,
      );
      expect(messages.appendLog).not.toHaveBeenCalled();
    });

    it('rejects a closed test for the master too', async () => {
      const { messages, access, characters, service } = build();
      vi.mocked(access.findById).mockResolvedValue({
        id: 'game-1',
        masterId: 'p1',
      });
      vi.mocked(characters.findById).mockResolvedValue(
        makeSnapshot({ playerId: 'someone-else' }),
      );
      vi.mocked(messages.findTestById).mockResolvedValue(openTest);
      vi.mocked(messages.isTestClosed).mockResolvedValue(true);

      await expect(service.execute(rollInput)).rejects.toBeInstanceOf(
        ChatTestClosedError,
      );
    });

    it('checks the already-rolled guard per character', async () => {
      const { messages, service } = build();
      vi.mocked(messages.findTestById).mockResolvedValue(openTest);

      await service.execute(rollInput);

      expect(messages.hasRolledTest).toHaveBeenCalledWith(
        'session-1',
        'test-1',
        'char-1',
      );
    });

    it('publishes nothing when the insert is rejected as a duplicate', async () => {
      const { messages, bus, service } = build();
      vi.mocked(messages.findTestById).mockResolvedValue(openTest);
      vi.mocked(messages.appendLog).mockRejectedValue(
        new ChatAlreadyRolledError(),
      );
      const publish = vi.spyOn(bus, 'publish');

      await expect(service.execute(rollInput)).rejects.toBeInstanceOf(
        ChatAlreadyRolledError,
      );
      expect(publish).not.toHaveBeenCalled();
    });
  });
});
