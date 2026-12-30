import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { decodeLogCursor } from '@modules/session/session.entity.js';
import type { Database } from '../index.js';
import { chatMessageRepository } from './chat-message.repository.js';
import { sessionRepository } from './session.repository.js';

type Row = Record<string, unknown>;

const dialect = new PgDialect();

function captureDatabase(rows: Row[]) {
  const captured: {
    where?: SQL;
    orderBy: SQL[];
    limit?: number;
    offset?: number;
  } = { orderBy: [] };

  const chain = {
    from: () => chain,
    where: (clause: SQL) => {
      captured.where = clause;
      return chain;
    },
    orderBy: (...clauses: SQL[]) => {
      captured.orderBy = clauses;
      return chain;
    },
    limit: (value: number) => {
      captured.limit = value;
      return chain;
    },
    offset: (value: number) => {
      captured.offset = value;
      return Promise.resolve(rows);
    },
    then: (
      onFulfilled: (value: Row[]) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(rows).then(onFulfilled, onRejected),
  };

  const database = {
    select: () => chain,
  } as unknown as Database;

  return { database, captured };
}

function makeLogRow(id: string, createdAt: string): Row {
  return {
    id,
    sessionId: 'session-1',
    playerId: 'p1',
    eventType: 'dice_roll',
    payload: {
      expression: 'perception',
      results: [15],
      result: 15,
      kind: 'single',
      skillBonus: 2,
      bExp: 1,
      total: 18,
    },
    createdAt: new Date(createdAt),
    cursorAt: createdAt,
  };
}

describe('sessionRepository.listLogs', () => {
  it('orders by created_at DESC, id DESC and returns nextCursor with exact timestamp', async () => {
    const id1 = '22222222-2222-2222-2222-222222222222';
    const id2 = '11111111-1111-1111-1111-111111111111';
    const id3 = '00000000-0000-0000-0000-000000000000';
    const ts = '2026-12-29T20:15:00.123456Z';
    const fake = captureDatabase([
      makeLogRow(id1, ts),
      makeLogRow(id2, ts),
      makeLogRow(id3, ts),
    ]);

    const result = await sessionRepository(fake.database).listLogs(
      'session-1',
      {
        limit: 2,
        offset: 0,
      },
    );

    expect(fake.captured.limit).toBe(3);
    expect(
      fake.captured.orderBy.map((part) => dialect.sqlToQuery(part).sql),
    ).toEqual(['"session_log"."created_at" desc', '"session_log"."id" desc']);
    expect(result.logs).toHaveLength(2);
    expect(result.logs.map((log) => log.id)).toEqual([id1, id2]);
    expect(decodeLogCursor(result.nextCursor ?? '')).toEqual({
      createdAt: ts,
      id: id2,
    });
  });

  it('filters by eventTypes and applies keyset tuple cursor comparison', async () => {
    const cursor = {
      createdAt: '2026-12-29T20:15:00.123456Z',
      id: '22222222-2222-2222-2222-222222222222',
    };
    const fake = captureDatabase([]);

    const result = await sessionRepository(fake.database).listLogs(
      'session-1',
      {
        limit: 10,
        offset: 0,
        cursor,
        eventTypes: ['test_declared', 'dice_roll'],
      },
    );

    const where = fake.captured.where
      ? dialect.sqlToQuery(fake.captured.where)
      : null;

    expect(result).toEqual({ logs: [], nextCursor: null });
    expect(where?.sql).toContain('"session_log"."event_type" in');
    expect(where?.sql).toContain(
      '("session_log"."created_at", "session_log"."id") <',
    );
    expect(where?.params).toEqual(
      expect.arrayContaining([
        'session-1',
        'test_declared',
        'dice_roll',
        cursor.createdAt,
        cursor.id,
      ]),
    );
  });

  it('returns nextCursor null when hasMore is false', async () => {
    const id1 = '22222222-2222-2222-2222-222222222222';
    const ts = '2026-12-29T20:15:00.123456Z';
    const fake = captureDatabase([makeLogRow(id1, ts)]);

    const result = await sessionRepository(fake.database).listLogs(
      'session-1',
      {
        limit: 2,
        offset: 0,
      },
    );

    expect(result.logs).toHaveLength(1);
    expect(result.nextCursor).toBeNull();
  });

  it('passes offset through when paginating without a cursor', async () => {
    const id1 = '22222222-2222-2222-2222-222222222222';
    const ts = '2026-12-29T20:15:00.123456Z';
    const fake = captureDatabase([makeLogRow(id1, ts)]);

    await sessionRepository(fake.database).listLogs('session-1', {
      limit: 10,
      offset: 25,
    });

    expect(fake.captured.offset).toBe(25);
  });
});

describe('chatMessageRepository.findLatestTest', () => {
  it('uses id DESC as tie-breaker after created_at DESC', async () => {
    const fake = captureDatabase([]);

    await chatMessageRepository(fake.database).findLatestTest('session-1');

    expect(
      fake.captured.orderBy.map((part) => dialect.sqlToQuery(part).sql),
    ).toEqual(['"session_log"."created_at" desc', '"session_log"."id" desc']);
  });
});
