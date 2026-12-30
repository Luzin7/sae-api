import {
  type PrivateEvent,
  type PublicEvent,
  type RealtimeEvent,
  redactCombatForPlayer,
} from './chat.entity.js';
import { PrivateBroadcastError } from './chat.errors.js';
import type { NotifierLogger } from './game-session-notifier/game-session-notifier.service.js';

function eventForRecipient(
  event: RealtimeEvent,
  recipientPlayerId: string,
  masterId: string | undefined,
): RealtimeEvent {
  if (event.type !== 'session.combat') return event;
  if (masterId && recipientPlayerId === masterId) return event;

  return { type: 'session.combat', state: redactCombatForPlayer(event.state) };
}

interface Recipient {
  room: string;
  playerId: string;
  socketId: string;
  membership?: symbol;
}

export type ChatSink = (event: RealtimeEvent) => void;

interface Connection {
  playerId: string;
  sink: ChatSink;
}

/**
 * Single concrete implementation (locked decision: single instance, no Redis).
 * The one instance is created in `container.ts` and injected into the gateway
 * and publishing services — never a module-level socket map.
 */
export class InMemoryMessageBus {
  private readonly rooms = new Map<
    string,
    { gameId?: string; masterId?: string; members: Map<string, symbol> }
  >();

  private readonly connections = new Map<string, Connection>();

  constructor(private readonly logger?: NotifierLogger) {}

  register(socketId: string, playerId: string, sink: ChatSink): void {
    this.connections.set(socketId, { playerId, sink });
  }

  unregister(socketId: string): void {
    this.connections.delete(socketId);
    for (const room of this.rooms.keys()) this.leave(room, socketId);
  }

  join(
    room: string,
    socketId: string,
    gameId?: string,
    masterId?: string,
  ): void {
    const entry = this.rooms.get(room) ?? {
      gameId,
      masterId,
      members: new Map<string, symbol>(),
    };
    if (gameId && !entry.gameId) entry.gameId = gameId;
    if (masterId) entry.masterId = masterId;
    if (!entry.members.has(socketId))
      entry.members.set(socketId, Symbol('room membership'));
    this.rooms.set(room, entry);
  }

  leave(room: string, socketId: string): void {
    const entry = this.rooms.get(room);
    if (!entry) return;
    entry.members.delete(socketId);
    if (!entry.members.size) this.rooms.delete(room);
  }

  revokePlayer(gameId: string, playerId: string) {
    for (const [room, entry] of this.rooms) {
      if (entry.gameId !== gameId) continue;
      for (const socketId of entry.members.keys()) {
        if (this.connections.get(socketId)?.playerId === playerId)
          this.leave(room, socketId);
      }
    }
  }

  membership(room: string, socketId: string) {
    return this.rooms.get(room)?.members.get(socketId);
  }

  private recipient({
    room,
    socketId,
    playerId,
    membership,
  }: Recipient): Connection | undefined {
    const current = this.membership(room, socketId);
    if (!current || (membership && current !== membership)) return undefined;
    const connection = this.connections.get(socketId);
    return connection?.playerId === playerId ? connection : undefined;
  }

  hasRecipient(target: Recipient): boolean {
    return this.recipient(target) !== undefined;
  }

  publishToPlayer(input: Recipient & { event: PrivateEvent }): boolean {
    const { event, playerId } = input;
    if (
      event.type !== 'dice.rolled.private' ||
      event.roll.playerId !== playerId
    )
      return false;
    const connection = this.recipient(input);
    if (!connection) return false;

    return this.deliver(connection, event);
  }

  publish(room: string, event: PublicEvent): void;
  publish(room: string, event: RealtimeEvent): void {
    if (event.type === 'dice.rolled.private') throw new PrivateBroadcastError();
    const roomEntry = this.rooms.get(room);
    if (!roomEntry) return;

    for (const socketId of roomEntry.members.keys()) {
      const connection = this.connections.get(socketId);
      if (!connection) continue;
      this.deliver(
        connection,
        eventForRecipient(event, connection.playerId, roomEntry.masterId),
      );
    }
  }

  private deliver(connection: Connection, event: RealtimeEvent): boolean {
    try {
      connection.sink(event);
      return true;
    } catch {
      this.logger?.error(
        {
          step:
            event.type === 'dice.rolled.private'
              ? 'publishToPlayer'
              : 'publish',
          type: event.type,
          errorClass: 'SinkError',
          playerId: connection.playerId,
        },
        'websocket delivery failed',
      );
      return false;
    }
  }

  presence(room: string): string[] {
    const members = this.rooms.get(room)?.members;
    if (!members) return [];

    const players = new Set<string>();
    for (const socketId of members.keys()) {
      const connection = this.connections.get(socketId);
      if (connection) players.add(connection.playerId);
    }

    return [...players];
  }
}
