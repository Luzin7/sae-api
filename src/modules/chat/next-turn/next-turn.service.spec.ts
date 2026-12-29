import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryMessageBus } from '../chat.bus.js';
import { MasterOnlyError } from '../chat.errors.js';
import {
  makeChatMessages,
  makeCombat,
  makeGameAccess,
  makeInMemoryCombat,
} from '../chat.testkit.js';
import {
  CombatantPayloadSchema,
  type CombatStatePayload,
} from '@modules/session/session.entity.js';
import { NextTurnService } from './next-turn.service.js';

function character(id: string, name: string, initiativeValue: number) {
  return CombatantPayloadSchema.parse({
    combatantId: `combatant-${id}`,
    kind: 'character',
    refId: `char-${id}`,
    name,
    initiativeValue,
    hasRolled: true,
  });
}

const ANA = character('a', 'Ana', 18);
const BIA = character('b', 'Bia', 12);
const STATE: CombatStatePayload = {
  active: true,
  turnIndex: 1,
  round: 1,
  entries: [ANA, BIA, character('c', 'Caio', 5)],
};

const INPUT = {
  playerId: 'master-1',
  sessionId: 'session-1',
  expectedTurnIndex: 0,
  expectedRound: 1,
};

function build(combat = makeCombat()) {
  const messages = makeChatMessages();
  const access = makeGameAccess();
  const bus = new InMemoryMessageBus();
  vi.mocked(messages.findSession).mockResolvedValue({
    id: 'session-1',
    gameId: 'game-1',
  });
  vi.mocked(access.findById).mockResolvedValue({
    id: 'game-1',
    masterId: 'master-1',
  });
  vi.mocked(access.isMember).mockResolvedValue(true);

  return {
    combat,
    messages,
    publish: vi.spyOn(bus, 'publish'),
    service: new NextTurnService(messages, access, combat, bus),
  };
}

describe('NextTurnService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('publishes each recovery, the combat state and then the character turn', async () => {
    const { combat, messages, publish, service } = build();
    vi.mocked(combat.advanceTurn).mockResolvedValue({
      advanced: true,
      state: STATE,
      recovered: [
        { characterId: 'char-a', oldEffort: 3, newEffort: 2 },
        { characterId: 'char-c', oldEffort: 1, newEffort: 0 },
      ],
    });

    await expect(service.execute(INPUT)).resolves.toEqual(STATE);

    expect(messages.appendLog).not.toHaveBeenCalled();
    expect(messages.appendChat).not.toHaveBeenCalled();
    expect(combat.findState).not.toHaveBeenCalled();
    expect(publish.mock.calls).toEqual([
      [
        'session:session-1',
        {
          type: 'character.pe-changed',
          characterId: 'char-a',
          oldPe: 3,
          newPe: 2,
        },
      ],
      [
        'session:session-1',
        {
          type: 'character.pe-changed',
          characterId: 'char-c',
          oldPe: 1,
          newPe: 0,
        },
      ],
      ['session:session-1', { type: 'session.combat', state: STATE }],
      [
        'session:session-1',
        { type: 'session.turn', characterId: 'char-b', name: 'Bia' },
      ],
    ]);
  });

  it('only announces the character after a monster turn without recovery', async () => {
    const { combat, publish, service } = build();
    const monster = CombatantPayloadSchema.parse({
      combatantId: 'combatant-m',
      kind: 'monster',
      refId: 'mon-1',
      name: 'Goblin',
      initiativeValue: 15,
      hasRolled: true,
    });
    const threat = { ...STATE, entries: [ANA, monster, BIA] };
    const next = { ...threat, turnIndex: 2 };
    vi.mocked(combat.advanceTurn)
      .mockResolvedValueOnce({ state: threat, advanced: true, recovered: [] })
      .mockResolvedValueOnce({ state: next, advanced: true, recovered: [] });

    await service.execute(INPUT);
    await service.execute({ ...INPUT, expectedTurnIndex: 1 });

    expect(publish.mock.calls).toEqual([
      ['session:session-1', { type: 'session.combat', state: threat }],
      ['session:session-1', { type: 'session.combat', state: next }],
      [
        'session:session-1',
        { type: 'session.turn', characterId: 'char-b', name: 'Bia' },
      ],
    ]);
  });

  it('announces once for five simultaneous commands without recovery', async () => {
    const { combat, publish, service } = build(makeInMemoryCombat());
    const { sessionId, playerId } = INPUT;
    await combat.start(sessionId, [ANA, BIA], () => 1, playerId);
    await combat.rollInitiative(
      sessionId,
      'character',
      ANA.refId,
      () => 18,
      playerId,
    );
    await combat.rollInitiative(
      sessionId,
      'character',
      BIA.refId,
      () => 12,
      playerId,
    );

    const states = await Promise.all(
      Array.from({ length: 5 }, () => service.execute(INPUT)),
    );

    expect(states.map((state) => state.turnIndex)).toEqual([1, 1, 1, 1, 1]);
    const events = publish.mock.calls.map(([, event]) => event);
    expect(
      events.filter((event) => event.type === 'session.combat'),
    ).toHaveLength(5);
    expect(events.filter((event) => event.type !== 'session.combat')).toEqual([
      { type: 'session.turn', characterId: 'char-b', name: 'Bia' },
    ]);
  });

  it('announces a new round at the same index once despite a repeated command', async () => {
    const { combat, publish, service } = build();
    const state = { ...STATE, turnIndex: 0, round: 2, entries: [ANA] };
    vi.mocked(combat.advanceTurn)
      .mockResolvedValueOnce({ state, advanced: true, recovered: [] })
      .mockResolvedValueOnce({ state, advanced: false, recovered: [] });

    await service.execute(INPUT);
    await service.execute(INPUT);

    expect(publish.mock.calls).toEqual([
      ['session:session-1', { type: 'session.combat', state }],
      [
        'session:session-1',
        { type: 'session.turn', characterId: 'char-a', name: 'Ana' },
      ],
      ['session:session-1', { type: 'session.combat', state }],
    ]);
  });

  it.each<[string, CombatStatePayload]>([
    ['inactive combat', { ...STATE, active: false }],
    ['empty combat', { ...STATE, entries: [] }],
    ['invalid index', { ...STATE, turnIndex: STATE.entries.length }],
    [
      'pending initiative',
      {
        ...STATE,
        entries: [{ ...ANA, hasRolled: false, initiativeValue: null }, BIA],
      },
    ],
  ])('only synchronizes the state for %s', async (_, state) => {
    const { combat, publish, service } = build();
    vi.mocked(combat.advanceTurn).mockResolvedValue({
      state,
      advanced: true,
      recovered: [],
    });

    await service.execute(INPUT);

    expect(publish.mock.calls).toEqual([
      ['session:session-1', { type: 'session.combat', state }],
    ]);
  });

  it('only the master advances the turn', async () => {
    const { combat, publish, service } = build();

    await expect(
      service.execute({ ...INPUT, playerId: 'other' }),
    ).rejects.toBeInstanceOf(MasterOnlyError);
    expect(combat.advanceTurn).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
