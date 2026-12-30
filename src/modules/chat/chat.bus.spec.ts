import { describe, expect, it, vi } from 'vitest';
import { InMemoryMessageBus } from './chat.bus.js';
import { PrivateBroadcastError } from './chat.errors.js';
import { makePrivateEvent } from './chat.testkit.js';

function setup() {
  const bus = new InMemoryMessageBus();
  const event = makePrivateEvent();
  const playerId = event.roll.playerId;
  const room = 'session:1';
  const origin = vi.fn();
  const another = vi.fn();
  bus.register('a', playerId, origin);
  bus.register('a2', playerId, another);
  bus.register('b', 'p2', another);
  for (const id of ['a', 'a2', 'b']) bus.join(room, id, 'game');
  return {
    bus,
    origin,
    another,
    input: { room, playerId, socketId: 'a', event },
  };
}

describe('private delivery', () => {
  it('rejects a cast to a public event before broadcasting', () => {
    const { bus, origin, another, input } = setup();
    expect(() => bus.publish(input.room, input.event as never)).toThrow(
      PrivateBroadcastError,
    );
    expect(origin).not.toHaveBeenCalled();
    expect(another).not.toHaveBeenCalled();
  });

  it('only calls the matching sink', () => {
    const { bus, origin, another, input } = setup();
    expect(bus.publishToPlayer(input)).toBe(true);
    expect(origin).toHaveBeenCalledExactlyOnceWith(input.event);
    expect(another).not.toHaveBeenCalled();
  });

  it.each([
    { socketId: 'b' },
    { room: 'session:2' },
    { playerId: 'p2', socketId: 'b' },
  ])('refuses a mismatched target %o', (override) => {
    const { bus, origin, another, input } = setup();
    expect(bus.publishToPlayer({ ...input, ...override })).toBe(false);
    expect(origin).not.toHaveBeenCalled();
    expect(another).not.toHaveBeenCalled();
  });

  it('drops the result after leaving or disconnecting without changing tabs', () => {
    const { bus, origin, another, input } = setup();
    bus.leave(input.room, input.socketId);
    expect(bus.publishToPlayer(input)).toBe(false);
    bus.join(input.room, input.socketId);
    bus.unregister(input.socketId);
    expect(bus.publishToPlayer(input)).toBe(false);
    expect(origin).not.toHaveBeenCalled();
    expect(another).not.toHaveBeenCalled();
  });

  it('rejects an old roll after rejoining and keeps other games connected', () => {
    const { bus, origin, another, input } = setup();
    const membership = bus.membership(input.room, input.socketId);
    bus.join('other room', input.socketId, 'other game');
    bus.revokePlayer('game', input.playerId);
    expect(bus.presence(input.room)).toEqual(['p2']);
    expect(bus.presence('other room')).toEqual([input.playerId]);
    bus.join(input.room, input.socketId, 'game');
    expect(bus.publishToPlayer({ ...input, membership })).toBe(false);
    expect(origin).not.toHaveBeenCalled();
    expect(another).not.toHaveBeenCalled();
  });

  it('isolates a failed private sink without retrying another tab', () => {
    const { bus, origin, another, input } = setup();
    origin.mockImplementation(() => {
      throw new Error(input.event.roll.skillId);
    });
    expect(bus.publishToPlayer(input)).toBe(false);
    expect(origin).toHaveBeenCalledOnce();
    expect(another).not.toHaveBeenCalled();
  });

  it('continues public delivery after a failed sink', () => {
    const { bus, origin, another, input } = setup();
    origin.mockImplementation(() => {
      throw new TypeError();
    });
    bus.publish(input.room, { type: 'session.test-closed', testId: 't' });
    expect(another).toHaveBeenCalledTimes(2);
  });
});

describe('session.combat enemy redaction', () => {
  const MONSTER = {
    combatantId: 'c-mon',
    kind: 'monster' as const,
    refId: 'mon-1',
    name: 'Brutamontes da Mina',
    initiativeValue: 12,
    hasRolled: true,
    currentHp: 40,
    maxHp: 50,
    currentEffort: 4,
    maxEffort: 10,
    afflictions: ['fobia'],
    cognition: 1,
    psyche: -2,
    instinct: 2,
    constitution: 4,
    motricity: 3,
    perception: 0,
  };

  const HERO = {
    combatantId: 'c-hero',
    kind: 'character' as const,
    refId: 'char-1',
    name: 'Valentim',
    initiativeValue: 15,
    hasRolled: true,
    currentHp: 30,
    maxHp: 35,
    currentEffort: 2,
    maxEffort: 12,
    afflictions: [],
    cognition: 2,
    psyche: 1,
    instinct: 0,
    constitution: 2,
    motricity: 1,
    perception: 3,
  };

  const STATE = {
    active: true,
    turnIndex: 0,
    round: 2,
    entries: [HERO, MONSTER],
  };

  const REDACTED_MONSTER = {
    combatantId: 'c-mon',
    kind: 'monster' as const,
    refId: 'mon-1',
    name: 'Brutamontes da Mina',
    initiativeValue: 12,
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
  };

  it('sends full monster fields to the master and redacted fields to players', () => {
    const bus = new InMemoryMessageBus();
    const masterSink = vi.fn();
    const playerSink = vi.fn();
    bus.register('s-master', 'master-1', masterSink);
    bus.register('s-player', 'p1', playerSink);
    bus.join('session:1', 's-master', 'game-1', 'master-1');
    bus.join('session:1', 's-player', 'game-1', 'master-1');

    bus.publish('session:1', { type: 'session.combat', state: STATE });

    expect(masterSink).toHaveBeenCalledExactlyOnceWith({
      type: 'session.combat',
      state: STATE,
    });
    expect(playerSink).toHaveBeenCalledExactlyOnceWith({
      type: 'session.combat',
      state: { ...STATE, entries: [HERO, REDACTED_MONSTER] },
    });
  });

  it('shares one redacted event across player sockets and keeps the master original', () => {
    const bus = new InMemoryMessageBus();
    const masterSink = vi.fn();
    const players = [vi.fn(), vi.fn()];
    bus.register('s-master', 'master-1', masterSink);
    bus.register('s-p1', 'p1', players[0]);
    bus.register('s-p2', 'p2', players[1]);
    bus.join('session:1', 's-master', 'game-1', 'master-1');
    bus.join('session:1', 's-p1', 'game-1', 'master-1');
    bus.join('session:1', 's-p2', 'game-1', 'master-1');

    const event = { type: 'session.combat' as const, state: STATE };
    bus.publish('session:1', event);

    expect(players[0]).toHaveBeenCalledOnce();
    expect(players[1]).toHaveBeenCalledOnce();
    expect(players[0].mock.calls[0][0]).toBe(players[1].mock.calls[0][0]);
    expect(players[0].mock.calls[0][0]).toEqual({
      type: 'session.combat',
      state: { ...STATE, entries: [HERO, REDACTED_MONSTER] },
    });
    expect(masterSink).toHaveBeenCalledExactlyOnceWith(event);
    expect(masterSink.mock.calls[0][0].state).toBe(STATE);
  });

  it('fails closed when room masterId is unknown', () => {
    const bus = new InMemoryMessageBus();
    const sink = vi.fn();
    bus.register('s-1', 'p1', sink);
    bus.join('session:1', 's-1', 'game-1');

    bus.publish('session:1', { type: 'session.combat', state: STATE });

    expect(sink).toHaveBeenCalledExactlyOnceWith({
      type: 'session.combat',
      state: { ...STATE, entries: [HERO, REDACTED_MONSTER] },
    });
  });
});
