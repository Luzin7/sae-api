import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import {
  type AppendLogInput,
  encodeLogCursor,
  type GameSession,
  type LogQuery,
  parseSessionEventPayload,
  type SessionLog,
  type SessionLogPage,
} from '@modules/session/session.entity.js';
import { SessionNotFoundError } from '@modules/session/session.errors.js';
import type { SessionRepository } from '@modules/session/session.repository.js';
import { type Database, db } from '../index.js';
import { session, sessionLog } from '../schema.js';

type SessionRow = typeof session.$inferSelect;
type SessionLogRow = typeof sessionLog.$inferSelect;

function toSession(row: SessionRow): GameSession {
  return {
    id: row.id,
    gameId: row.gameId,
    isActive: row.isActive,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  };
}

function toLog(row: SessionLogRow): SessionLog {
  return {
    id: row.id,
    sessionId: row.sessionId,
    playerId: row.playerId,
    eventType: row.eventType,
    payload: parseSessionEventPayload(row.eventType, row.payload),
    createdAt: row.createdAt,
  };
}

export function sessionRepository(database: Database = db): SessionRepository {
  return {
    async create(gameId: string): Promise<GameSession> {
      const [row] = await database
        .insert(session)
        .values({ gameId })
        .returning();
      if (!row) throw new SessionNotFoundError();

      return toSession(row);
    },

    async findActiveByGame(gameId: string): Promise<GameSession | null> {
      const [row] = await database
        .select()
        .from(session)
        .where(and(eq(session.gameId, gameId), eq(session.isActive, true)))
        .limit(1);

      return row ? toSession(row) : null;
    },

    async findById(sessionId: string): Promise<GameSession | null> {
      const [row] = await database
        .select()
        .from(session)
        .where(eq(session.id, sessionId))
        .limit(1);

      return row ? toSession(row) : null;
    },

    async end(sessionId: string): Promise<GameSession> {
      const [row] = await database
        .update(session)
        .set({ isActive: false, endedAt: new Date() })
        .where(eq(session.id, sessionId))
        .returning();
      if (!row) throw new SessionNotFoundError();

      return toSession(row);
    },

    async appendLog(input: AppendLogInput): Promise<SessionLog> {
      const [row] = await database
        .insert(sessionLog)
        .values({
          sessionId: input.sessionId,
          playerId: input.playerId,
          eventType: input.eventType,
          payload: input.payload,
        })
        .returning();
      if (!row) throw new SessionNotFoundError();

      return toLog(row);
    },

    async listLogs(
      sessionId: string,
      query: LogQuery,
    ): Promise<SessionLogPage> {
      const conditions = [eq(sessionLog.sessionId, sessionId)];
      if (query.eventTypes && query.eventTypes.length > 0) {
        conditions.push(inArray(sessionLog.eventType, query.eventTypes));
      }
      if (query.cursor) {
        conditions.push(
          sql`(${sessionLog.createdAt}, ${sessionLog.id}) < (${query.cursor.createdAt}::timestamp, ${query.cursor.id}::uuid)`,
        );
      }

      const rows = await database
        .select({
          ...getTableColumns(sessionLog),
          cursorAt: sql<string>`to_char(${sessionLog.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(sessionLog)
        .where(and(...conditions))
        .orderBy(desc(sessionLog.createdAt), desc(sessionLog.id))
        .limit(query.limit + 1)
        .offset(query.cursor ? 0 : query.offset);

      const hasMore = rows.length > query.limit;
      const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeLogCursor({ createdAt: last.cursorAt, id: last.id })
          : null;

      return { logs: pageRows.map(toLog), nextCursor };
    },
  };
}
