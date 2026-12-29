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
