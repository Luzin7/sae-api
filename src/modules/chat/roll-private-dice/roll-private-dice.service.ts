import type { Rng } from '@shared/dice/roll.js';
import type {
  PrivateRollInput,
  PrivateRollReader,
  PrivateRollSnapshot,
} from '@shared/session/private-roll.contract.js';
import type { PrivateRoll } from '../chat.entity.js';
import {
  ChatCharacterNotFoundError,
  ChatForbiddenError,
  ChatSessionNotFoundError,
  ChatSkillNotFoundError,
} from '../chat.errors.js';
import { calculateSkillRoll } from '../roll-dice/calculate-skill-roll.js';
import { withinPrivateRollDeadline } from './private-roll-deadline.js';

function requirePlayer(
  input: PrivateRollInput,
  snapshot: PrivateRollSnapshot | null,
) {
  if (snapshot?.sessionId !== input.sessionId)
    throw new ChatSessionNotFoundError();
  const { masterId, memberId, playerName, character } = snapshot;
  if (
    masterId === input.playerId ||
    memberId !== input.playerId ||
    playerName === null
  )
    throw new ChatForbiddenError();
  if (
    !character ||
    character.gameId !== snapshot.gameId ||
    character.id !== input.characterId
  )
    throw new ChatCharacterNotFoundError();
  if (character.playerId !== input.playerId) throw new ChatForbiddenError();
  return { character, player: { playerId: memberId, name: playerName } };
}

export class RollPrivateDiceService {
  constructor(
    private readonly reader: PrivateRollReader,
    private readonly rng: Rng,
  ) {}

  async execute(
    input: PrivateRollInput,
    receivedAt = performance.now(),
  ): Promise<PrivateRoll> {
    return withinPrivateRollDeadline(receivedAt, async (timeLeft) => {
      const snapshot = await this.reader.read(input, timeLeft);
      timeLeft();
      const { character, player } = requirePlayer(input, snapshot);
      if (!snapshot?.attribute) throw new ChatSkillNotFoundError();
      const skill = { id: input.skillId, attribute: snapshot.attribute };
      const association = {
        skillId: input.skillId,
        proficiencyBonus: snapshot.proficiencyBonus ?? 0,
      };
      return calculateSkillRoll(
        { character, skill, player, association },
        this.rng,
      );
    });
  }
}
