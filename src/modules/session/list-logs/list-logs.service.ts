import type { GameAccess } from '@shared/game-access/game-access.contract.js';
import type { CombatStatePayload } from '@shared/session/combat-state.contract.js';
import { redactCombatForPlayer } from '@shared/session/redact-combat-for-player.js';
import {
  requireParticipant,
  requireSessionInGame,
} from '../session.authorization.js';
import {
  DEFAULT_LOG_PAGE,
  type LogQuery,
  type SessionLog,
  type SessionLogPage,
} from '../session.entity.js';
import type { SessionRepository } from '../session.repository.js';

function isCombatStateLog(
  log: SessionLog,
): log is SessionLog & { payload: CombatStatePayload } {
  return log.eventType === 'combat_state';
}

function redactLogForPlayer(log: SessionLog): SessionLog {
  if (!isCombatStateLog(log)) return log;

  return { ...log, payload: redactCombatForPlayer(log.payload) };
}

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
    const game = await requireParticipant(this.access, gameId, playerId);
    await requireSessionInGame(this.sessions, gameId, sessionId);
    const page = await this.sessions.listLogs(sessionId, query);
    if (game.masterId === playerId) return page;

    return { ...page, logs: page.logs.map(redactLogForPlayer) };
  }
}
