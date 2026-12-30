import type { GameAccess } from '@shared/game-access/game-access.contract.js';
import {
  requireParticipant,
  requireSessionInGame,
} from '../session.authorization.js';
import {
  DEFAULT_LOG_PAGE,
  type LogQuery,
  type SessionLogPage,
} from '../session.entity.js';
import type { SessionRepository } from '../session.repository.js';

export class ListLogsService {
  constructor(
    private readonly sessions: SessionRepository,
    private readonly access: GameAccess,
  ) {}

  async execute(
    gameId: string,
    sessionId: string,
    playerId: string,
    query: LogQuery = DEFAULT_LOG_PAGE,
  ): Promise<SessionLogPage> {
    await requireParticipant(this.access, gameId, playerId);
    await requireSessionInGame(this.sessions, gameId, sessionId);

    return this.sessions.listLogs(sessionId, query);
  }
}
