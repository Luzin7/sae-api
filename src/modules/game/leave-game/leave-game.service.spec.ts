import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '@shared/errors/http-errors.js';
import type { Game } from '../game.entity.js';
import type { GameRepository } from '../game.repository.js';
import { LeaveGameService } from './leave-game.service.js';

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: 'game-1',
    masterId: 'master-1',
    name: 'Mesa',
    description: null,
    imageUrl: null,
    inviteCode: 'CODE123',
    isActive: false,
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeGames(): GameRepository {
  return {
    create: vi.fn(),
    findById: vi.fn(),
    findByInviteCode: vi.fn(),
    findMastered: vi.fn(),
    findJoined: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    addPlayer: vi.fn(),
    removePlayer: vi.fn(),
    findPlayers: vi.fn(),
    isMember: vi.fn(),
  };
}

describe('LeaveGameService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('forbids the master from leaving their own game', async () => {
    const games = makeGames();
    const connections = { revokePlayer: vi.fn() };
    vi.mocked(games.findById).mockResolvedValue(makeGame());

    await expect(
      new LeaveGameService(games, connections).execute('game-1', 'master-1'),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(games.removePlayer).not.toHaveBeenCalled();
    expect(connections.revokePlayer).not.toHaveBeenCalled();
  });

  it('removes the player and revokes their game connections', async () => {
    const games = makeGames();
    const connections = { revokePlayer: vi.fn() };
    vi.mocked(games.findById).mockResolvedValue(makeGame());
    vi.mocked(games.isMember).mockResolvedValue(true);
    vi.mocked(games.removePlayer).mockResolvedValue(undefined);

    await new LeaveGameService(games, connections).execute('game-1', 'p1');

    expect(games.removePlayer).toHaveBeenCalledExactlyOnceWith('game-1', 'p1');
    expect(connections.revokePlayer).toHaveBeenCalledExactlyOnceWith(
      'game-1',
      'p1',
    );
    expect(games.removePlayer).toHaveBeenCalledBefore(connections.revokePlayer);
  });
});
