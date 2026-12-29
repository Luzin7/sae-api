import type { AttributeKey } from '@shared/rules/attributes.js';

export interface PrivateRollInput {
  playerId: string;
  sessionId: string;
  characterId: string;
  skillId: string;
}

export interface PrivateRollSnapshot {
  sessionId: string;
  gameId: string;
  masterId: string;
  memberId: string | null;
  playerName: string | null;
  character: {
    id: string;
    gameId: string;
    playerId: string;
    attributes: Record<AttributeKey, number>;
    bExp: number;
  } | null;
  attribute: AttributeKey | null;
  proficiencyBonus: number | null;
}

export interface PrivateRollReader {
  read(
    input: PrivateRollInput,
    timeLeft: () => number,
  ): Promise<PrivateRollSnapshot | null>;
}
