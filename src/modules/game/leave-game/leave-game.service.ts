import { ForbiddenError } from '@shared/errors/http-errors.js';
import { requireMembership } from '../game.authorization.js';
import type { GameRepository } from '../game.repository.js';

interface GameConnections {
  revokePlayer(gameId: string, playerId: string): void;
}

export class LeaveGameService {
  constructor(
    private readonly games: Pick<
      GameRepository,
      'findById' | 'isMember' | 'removePlayer'
    >,
    private readonly connections: GameConnections,
  ) {}

  async execute(gameId: string, playerId: string): Promise<void> {
    const game = await requireMembership(this.games, gameId, playerId);
    if (game.masterId === playerId) {
      throw new ForbiddenError('O mestre não pode sair do próprio jogo.');
    }

    await this.games.removePlayer(gameId, playerId);
    this.connections.revokePlayer(gameId, playerId);
  }
}
