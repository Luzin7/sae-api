import { rollAttribute, type Rng } from '@shared/dice/roll.js';
import type {
  CharacterSnapshot,
  CharacterSkillRef,
  SkillRef,
} from '../character-access.contract.js';
import type { PlayerSummary, PrivateRoll } from '../chat.entity.js';

interface SkillRollInput {
  character: Pick<CharacterSnapshot, 'id' | 'attributes' | 'bExp'>;
  skill: SkillRef;
  association: CharacterSkillRef | null;
  player: PlayerSummary;
}

export function calculateSkillRoll(
  { character, skill, association, player }: SkillRollInput,
  rng: Rng,
): PrivateRoll {
  const skillBonus = association?.proficiencyBonus ?? 0;
  const { bExp } = character;
  const roll = rollAttribute(character.attributes[skill.attribute], rng);

  return {
    playerId: player.playerId,
    playerName: player.name,
    characterId: character.id,
    skillId: skill.id,
    attribute: skill.attribute,
    ...roll,
    skillBonus,
    bExp,
    total: roll.result + skillBonus + bExp,
  };
}
