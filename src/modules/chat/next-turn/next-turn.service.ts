import {
  requireChatMember,
  requireChatSession,
  requireGameMaster,
} from '../chat.authorization.js';
import type { InMemoryMessageBus } from '../chat.bus.js';
import { chatRoom } from '../chat.entity.js';
import type { ChatMessageRepository } from '../chat.repository.js';
import type { CombatRepository } from '../combat.repository.js';
import type { GameAccess } from '@shared/game-access/game-access.contract.js';
import type { CombatStatePayload } from '@modules/session/session.entity.js';

export interface NextTurnInput {
  playerId: string;
  sessionId: string;
  expectedTurnIndex: number;
  expectedRound: number;
}

export class NextTurnService {
  constructor(
    private readonly messages: ChatMessageRepository,
    private readonly access: GameAccess,
    private readonly combat: CombatRepository,
    private readonly bus: InMemoryMessageBus,
  ) {}

  async execute(input: NextTurnInput): Promise<CombatStatePayload> {
    const session = await requireChatSession(this.messages, input.sessionId);
    const game = await requireChatMember(
      this.access,
      session.gameId,
      input.playerId,
    );
    requireGameMaster(game, input.playerId);

    const { state, recovered, advanced } = await this.combat.advanceTurn({
      sessionId: input.sessionId,
      playerId: input.playerId,
      expectedTurnIndex: input.expectedTurnIndex,
      expectedRound: input.expectedRound,
    });

    const room = chatRoom(input.sessionId);
    for (const change of recovered) {
      this.bus.publish(room, {
        type: 'character.pe-changed',
        characterId: change.characterId,
        oldPe: change.oldEffort,
        newPe: change.newEffort,
      });
    }
    this.bus.publish(room, { type: 'session.combat', state });

    if (!advanced || !state.active) return state;
    const current = state.entries[state.turnIndex];
    if (current?.kind !== 'character') return state;
    if (state.entries.some((entry) => !entry.hasRolled)) return state;

    this.bus.publish(room, {
      type: 'session.turn',
      characterId: current.refId,
      name: current.name,
    });

    return state;
  }
}
