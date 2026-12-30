import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { integrationEnabled } from '@test/integration-env.js';
import { createSeed, type SeededTable } from '@test/integration-db.js';
import { db } from '@infra/db/index.js';
import { sessionLog } from '@infra/db/schema.js';
import {
  decodeLogCursor,
  type LogCursor,
  type SessionEventType,
} from '@modules/session/session.entity.js';
import { sessionRepository } from './session.repository.js';

const INSTANT_TOLERANCE_MS = 5000;

const { cleanupSeed, seedTable } = createSeed('session-logs');

interface ExplicitLogInput {
  id: string;
  createdAt: Date;
  eventType?: SessionEventType;
  payload?: Record<string, unknown>;
}

function decodeCursorOrThrow(raw: string | null): LogCursor {
  const decoded = raw ? decodeLogCursor(raw) : null;
  if (!decoded) throw new Error('invalid log cursor');

  return decoded;
}

describe.skipIf(!integrationEnabled)('session logs UTC (real DB)', () => {
  const repository = sessionRepository();
  let admin: ReturnType<typeof postgres>;
  let databaseName = '';
  let table: SeededTable;

  function setDatabaseTimezone(): Promise<unknown> {
    return admin`ALTER DATABASE ${admin(
      databaseName,
    )} SET timezone TO 'America/Sao_Paulo'`;
  }

  function resetDatabaseTimezone(): Promise<unknown> {
    return admin`ALTER DATABASE ${admin(databaseName)} RESET timezone`;
  }

  async function insertLog(input: ExplicitLogInput): Promise<void> {
    await db.insert(sessionLog).values({
      id: input.id,
      sessionId: table.sessionId,
      playerId: table.member.id,
      eventType: input.eventType ?? 'chat',
      payload: input.payload ?? { text: 'oi' },
      createdAt: input.createdAt,
    });
  }

  beforeAll(async () => {
    admin = postgres(process.env.DATABASE_URL ?? '', {
      max: 1,
      connect_timeout: 5,
    });
    const [row] = await admin<{ name: string }[]>`
      select current_database() as name
    `;
    if (!row) throw new Error('current_database missing');
    databaseName = row.name;
    await setDatabaseTimezone();
  });

  beforeEach(async () => {
    table = await seedTable();
  });

  afterAll(async () => {
    try {
      await cleanupSeed();
      if (databaseName) await resetDatabaseTimezone();
    } finally {
      await admin.end({ timeout: 5 });
    }
  });

  it('uses database default America/Sao_Paulo while shared db session is UTC', async () => {
    const fresh = postgres(process.env.DATABASE_URL ?? '', { max: 1 });
    try {
      const [row] = await fresh<{ TimeZone: string }[]>`show timezone`;
      expect(row?.TimeZone).toBe('America/Sao_Paulo');
    } finally {
      await fresh.end({ timeout: 5 });
    }

    const [shared] = await db.execute<{ TimeZone: string }>(sql`show timezone`);
    expect(shared?.TimeZone).toBe('UTC');
  });

  it('returns startedAt and createdAt as true UTC instants', async () => {
    const before = Date.now();
    const created = await repository.findById(table.sessionId);
    const log = await repository.appendLog({
      sessionId: table.sessionId,
      playerId: table.member.id,
      eventType: 'chat',
      payload: { text: 'oi' },
    });
    const page = await repository.listLogs(table.sessionId, {
      limit: 10,
      offset: 0,
    });
    const after = Date.now();
    const listed = page.logs.find((row) => row.id === log.id);
    const stamps = [
      created?.startedAt.getTime(),
      log.createdAt.getTime(),
      listed?.createdAt.getTime(),
    ];

    expect(stamps).toEqual([
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    ]);
    for (const stamp of stamps) {
      expect(stamp).toBeGreaterThanOrEqual(before - INSTANT_TOLERANCE_MS);
      expect(stamp).toBeLessThanOrEqual(after + INSTANT_TOLERANCE_MS);
    }
  });

  it('paginates with keyset cursor over tied created_at and distinct ids', async () => {
    const tiedHighId = '22222222-2222-2222-2222-222222222222';
    const tiedLowId = '11111111-1111-1111-1111-111111111111';
    const earlierId = '33333333-3333-3333-3333-333333333333';
    const tiedAt = new Date('2026-12-29T20:15:00.123Z');
    const earlierAt = new Date('2026-12-29T20:14:00.000Z');
    await insertLog({ id: earlierId, createdAt: earlierAt });
    await insertLog({ id: tiedLowId, createdAt: tiedAt });
    await insertLog({ id: tiedHighId, createdAt: tiedAt });

    const first = await repository.listLogs(table.sessionId, {
      limit: 2,
      offset: 0,
    });
    expect(first.logs.map((log) => log.id)).toEqual([tiedHighId, tiedLowId]);
    expect(first.logs[0]?.createdAt.getTime()).toBe(tiedAt.getTime());
    expect(first.nextCursor).not.toBeNull();
    const cursor = decodeCursorOrThrow(first.nextCursor);
    const last = first.logs[first.logs.length - 1];
    expect(cursor.id).toBe(tiedLowId);
    expect(new Date(cursor.createdAt).getTime()).toBe(
      last?.createdAt.getTime(),
    );

    const second = await repository.listLogs(table.sessionId, {
      limit: 2,
      offset: 0,
      cursor,
    });
    expect(second.logs.map((log) => log.id)).toEqual([earlierId]);
    expect(second.logs[0]?.createdAt.getTime()).toBe(earlierAt.getTime());
    expect(second.nextCursor).toBeNull();
  });

  it('filters by eventTypes across cursor pages', async () => {
    const chatHighId = '44444444-4444-4444-4444-444444444444';
    const broadcastId = '55555555-5555-5555-5555-555555555555';
    const chatLowId = '66666666-6666-6666-6666-666666666666';
    const highAt = new Date('2026-12-29T20:17:00.000Z');
    const lowAt = new Date('2026-12-29T20:16:00.000Z');
    await insertLog({ id: chatLowId, createdAt: lowAt });
    await insertLog({
      id: broadcastId,
      createdAt: highAt,
      eventType: 'master_broadcast',
      payload: { text: 'aviso' },
    });
    await insertLog({ id: chatHighId, createdAt: highAt });

    const first = await repository.listLogs(table.sessionId, {
      limit: 1,
      offset: 0,
      eventTypes: ['chat'],
    });
    expect(first.logs.map((log) => log.id)).toEqual([chatHighId]);
    const cursor = decodeCursorOrThrow(first.nextCursor);

    const second = await repository.listLogs(table.sessionId, {
      limit: 1,
      offset: 0,
      eventTypes: ['chat'],
      cursor,
    });
    expect(second.logs.map((log) => log.id)).toEqual([chatLowId]);
    expect(second.nextCursor).toBeNull();
  });

  it('applies offset without cursor', async () => {
    const firstId = '77777777-7777-7777-7777-777777777777';
    const secondId = '88888888-8888-8888-8888-888888888888';
    const thirdId = '99999999-9999-9999-9999-999999999999';
    await insertLog({
      id: thirdId,
      createdAt: new Date('2026-12-29T20:19:00.000Z'),
    });
    await insertLog({
      id: firstId,
      createdAt: new Date('2026-12-29T20:21:00.000Z'),
    });
    await insertLog({
      id: secondId,
      createdAt: new Date('2026-12-29T20:20:00.000Z'),
    });

    const offsetOne = await repository.listLogs(table.sessionId, {
      limit: 1,
      offset: 1,
    });
    expect(offsetOne.logs.map((log) => log.id)).toEqual([secondId]);
    expect(offsetOne.nextCursor).not.toBeNull();

    const offsetTwo = await repository.listLogs(table.sessionId, {
      limit: 1,
      offset: 2,
    });
    expect(offsetTwo.logs.map((log) => log.id)).toEqual([thirdId]);
    expect(offsetTwo.nextCursor).toBeNull();
  });
});
