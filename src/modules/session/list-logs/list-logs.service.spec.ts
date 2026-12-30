import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@shared/errors/http-errors.js';
import type { GameAccess } from '@shared/game-access/game-access.contract.js';
import { type GameSession, type SessionLog } from '../session.entity.js';
import type { SessionRepository } from '../session.repository.js';
import { ListLogsService } from './list-logs.service.js';

const PAGE = { limit: 50, offset: 0 };

function makeSession(overrides: Partial<GameSession> = {}): GameSession {
  return {
    id: 'session-1',
    gameId: 'game-1',
    isActive: true,
    startedAt: new Date('2024-01-01T00:00:00.000Z'),
    endedAt: null,
    ...overrides,
  };
}

function makeLog(overrides: Partial<SessionLog> = {}): SessionLog {
  return {
    id: 'log-1',
    sessionId: 'session-1',
    playerId: 'p1',
    eventType: 'chat',
    payload: { text: 'hello' },
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeSessions(): SessionRepository {
  return {
    create: vi.fn(),
    findActiveByGame: vi.fn(),
    findById: vi.fn(),
    end: vi.fn(),
    appendLog: vi.fn(),
    listLogs: vi.fn(),
  };
}

function makeAccess(): GameAccess {
  return { findById: vi.fn(), isMember: vi.fn(), mastersAnyGame: vi.fn() };
}

describe('ListLogsService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('forbids a player who is not a participant', async () => {
    const access = makeAccess();
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'master-1',
    });
    vi.mocked(access.isMember).mockResolvedValue(false);

    await expect(
      new ListLogsService(makeSessions(), access).execute(
        'game-1',
        'session-1',
        'p1',
        PAGE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('forbids reading a session that belongs to another game (IDOR)', async () => {
    const sessions = makeSessions();
    const access = makeAccess();
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'p1',
    });
    vi.mocked(sessions.findById).mockResolvedValue(
      makeSession({ gameId: 'game-2' }),
    );

    await expect(
      new ListLogsService(sessions, access).execute(
        'game-1',
        'session-1',
        'p1',
        PAGE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(sessions.listLogs).not.toHaveBeenCalled();
  });

  it('returns paginated logs for a member in the right game', async () => {
    const sessions = makeSessions();
    const access = makeAccess();
    const log = makeLog();
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'master-1',
    });
    vi.mocked(access.isMember).mockResolvedValue(true);
    vi.mocked(sessions.findById).mockResolvedValue(makeSession());
    vi.mocked(sessions.listLogs).mockResolvedValue({
      logs: [log],
      nextCursor: 'cursor-1',
    });

    const result = await new ListLogsService(sessions, access).execute(
      'game-1',
      'session-1',
      'p1',
      PAGE,
    );

    expect(sessions.listLogs).toHaveBeenCalledWith('session-1', PAGE);
    expect(result).toEqual({ logs: [log], nextCursor: 'cursor-1' });
  });

  it('forwards eventTypes and decoded cursor to the repository', async () => {
    const sessions = makeSessions();
    const access = makeAccess();
    const cursor = {
      createdAt: '2026-12-29T20:15:00.123456Z',
      id: '11111111-1111-1111-1111-111111111111',
    };
    const query = {
      limit: 20,
      offset: 0,
      cursor,
      eventTypes: ['test_declared' as const, 'dice_roll' as const],
    };
    vi.mocked(access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'master-1',
    });
    vi.mocked(access.isMember).mockResolvedValue(true);
    vi.mocked(sessions.findById).mockResolvedValue(makeSession());
    vi.mocked(sessions.listLogs).mockResolvedValue({
      logs: [],
      nextCursor: null,
    });

    const result = await new ListLogsService(sessions, access).execute(
      'game-1',
      'session-1',
      'p1',
      query,
    );

    expect(sessions.listLogs).toHaveBeenCalledWith('session-1', query);
    expect(result).toEqual({ logs: [], nextCursor: null });
  });

  describe('combat_state redaction', () => {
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

    const REDACTED_MONSTER = {
      ...MONSTER,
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

    const STATE = {
      active: true,
      turnIndex: 0,
      round: 2,
      entries: [HERO, MONSTER],
    };

    function givenPage(logs: SessionLog[]) {
      const sessions = makeSessions();
      const access = makeAccess();
      vi.mocked(access.findById).mockResolvedValue({
        id: 'game-1',
        masterId: 'master-1',
      });
      vi.mocked(access.isMember).mockResolvedValue(true);
      vi.mocked(sessions.findById).mockResolvedValue(makeSession());
      vi.mocked(sessions.listLogs).mockResolvedValue({
        logs,
        nextCursor: null,
      });
      return { sessions, access };
    }

    it('redacts monster fields from a non-master member and keeps the character', async () => {
      const combatLog = makeLog({
        id: 'log-combat',
        eventType: 'combat_state',
        payload: STATE,
      });
      const { sessions, access } = givenPage([combatLog]);

      const result = await new ListLogsService(sessions, access).execute(
        'game-1',
        'session-1',
        'p1',
        PAGE,
      );

      expect(result.logs).toHaveLength(1);
      expect(result.logs[0].payload).toEqual({
        ...STATE,
        entries: [HERO, REDACTED_MONSTER],
      });
    });

    it('leaves non-combat logs in the same page untouched', async () => {
      const combatLog = makeLog({
        id: 'log-combat',
        eventType: 'combat_state',
        payload: STATE,
      });
      const chatLog = makeLog();
      const { sessions, access } = givenPage([combatLog, chatLog]);

      const result = await new ListLogsService(sessions, access).execute(
        'game-1',
        'session-1',
        'p1',
        PAGE,
      );

      expect(result.logs[1]).toBe(chatLog);
      expect(result.logs[1]).toEqual(chatLog);
    });

    it('returns the full monster payload to the master', async () => {
      const combatLog = makeLog({
        id: 'log-combat',
        eventType: 'combat_state',
        payload: STATE,
      });
      const { sessions, access } = givenPage([combatLog]);

      const result = await new ListLogsService(sessions, access).execute(
        'game-1',
        'session-1',
        'master-1',
        PAGE,
      );

      expect(result).toEqual({ logs: [combatLog], nextCursor: null });
      const payload = result.logs[0].payload as typeof STATE;
      expect(payload.entries[1]).toEqual(MONSTER);
    });

    it('does not mutate the stored combat_state log', async () => {
      const combatLog = makeLog({
        id: 'log-combat',
        eventType: 'combat_state',
        payload: STATE,
      });
      const snapshot = structuredClone(combatLog);
      const { sessions, access } = givenPage([combatLog]);

      const result = await new ListLogsService(sessions, access).execute(
        'game-1',
        'session-1',
        'p1',
        PAGE,
      );

      expect(result.logs[0].payload).not.toBe(combatLog.payload);
      expect(combatLog).toEqual(snapshot);
      expect(combatLog.payload).toEqual(STATE);
    });
  });
});
