import { ForbiddenError } from '@shared/errors/http-errors.js';
import type {
  GameAccess,
  GameRef,
} from '@shared/game-access/game-access.contract.js';
import { requireGameParticipant } from '@shared/game-access/require-game-participant.js';
import type { GameSession } from './session.entity.js';
import { SessionNotFoundError } from './session.errors.js';
import type { SessionRepository } from './session.repository.js';

export async function requireMaster(
  access: GameAccess,
  gameId: string,
  playerId: string,
): Promise<GameRef> {
  const game = await access.findById(gameId);
  if (!game || game.masterId !== playerId) throw new ForbiddenError();

  return game;
}

export async function requireParticipant(
  access: GameAccess,
  gameId: string,
  playerId: string,
): Promise<GameRef> {
  return requireGameParticipant({ access, gameId, playerId });
}

export async function requireSessionInGame(
  repository: SessionRepository,
  gameId: string,
  sessionId: string,
): Promise<GameSession> {
  const session = await repository.findById(sessionId);
  if (!session) throw new SessionNotFoundError();
  if (session.gameId !== gameId) throw new ForbiddenError();

  return session;
}
