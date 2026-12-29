import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { ChatMessage } from './chat.entity.js';
import { makePrivateEvent } from './chat.testkit.js';
import { parseFrame, sinkFor, toWireMessages } from './chat.transport.js';

function chatMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'log-1',
    sessionId: 'session-1',
    playerId: 'master-1',
    body: 'A névoa avança.',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    authorRole: 'master',
    ...overrides,
  };
}

describe('chat transport authorRole', () => {
  it('carries the role into every chat.history message', () => {
    expect(
      toWireMessages([
        chatMessage({ authorRole: 'master' }),
        chatMessage({
          id: 'log-2',
          playerId: 'p1',
          authorRole: 'player',
        }),
      ]),
    ).toEqual([
      {
        id: 'log-1',
        sessionId: 'session-1',
        playerId: 'master-1',
        body: 'A névoa avança.',
        createdAt: '2024-01-01T00:00:00.000Z',
        authorRole: 'master',
      },
      {
        id: 'log-2',
        sessionId: 'session-1',
        playerId: 'p1',
        body: 'A névoa avança.',
        createdAt: '2024-01-01T00:00:00.000Z',
        authorRole: 'player',
      },
    ]);
  });

  it('carries the role into a chat.message frame', () => {
    const sent: string[] = [];
    const socket = {
      send: (data: string) => sent.push(data),
    } as unknown as WebSocket;

    sinkFor(socket)({
      type: 'chat.message',
      message: chatMessage({ authorRole: 'master' }),
    });

    expect(JSON.parse(sent[0] ?? '')).toEqual({
      type: 'chat.message',
      message: {
        id: 'log-1',
        sessionId: 'session-1',
        playerId: 'master-1',
        body: 'A névoa avança.',
        createdAt: '2024-01-01T00:00:00.000Z',
        authorRole: 'master',
      },
    });
  });
});

describe('private dice transport', () => {
  it('reports invalid output without serializing the private data', () => {
    const event = makePrivateEvent();
    const send = vi.fn();
    const logger = { error: vi.fn() };
    sinkFor({ send } as unknown as WebSocket, {
      logger,
      playerId: event.roll.playerId,
    })({ ...event, roll: { ...event.roll, rolls: [] } });
    expect(JSON.parse(send.mock.calls[0]![0])).toMatchObject({
      type: 'error',
      requestId: event.requestId,
      error: { code: 'INTERNAL' },
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ step: 'serialize' }),
      expect.any(String),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      event.roll.skillId,
    );
  });

  it('reports write failures without retry or raw exceptions', () => {
    const event = makePrivateEvent();
    const send = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error(event.roll.skillId);
      })
      .mockImplementationOnce((_, callback) =>
        callback(new Error(event.roll.skillId)),
      );
    const logger = { error: vi.fn() };
    const sink = sinkFor({ send } as unknown as WebSocket, {
      logger,
      playerId: event.roll.playerId,
    });
    sink(event);
    sink(event);
    expect(send).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      event.roll.skillId,
    );
  });

  it('parses a client command and flattens the result on the wire', () => {
    const event = makePrivateEvent();
    const { characterId, skillId } = event.roll;
    const command = {
      type: 'dice.roll.private',
      requestId: event.requestId,
      sessionId: '11111111-1111-4111-8111-111111111111',
      characterId,
      skillId,
    };
    expect(parseFrame(Buffer.from(JSON.stringify(command)))).toEqual(command);
    const send = vi.fn();
    sinkFor({ send } as unknown as WebSocket)(event);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0]![0])).toEqual({
      type: event.type,
      requestId: event.requestId,
      ...event.roll,
    });
  });
});
