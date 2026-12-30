import type { AttributeKey } from '@shared/rules/attributes.js';
import type { Condition } from '@shared/rules/conditions.js';

export interface CharacterSnapshot {
  id: string;
  gameId: string;
  playerId: string;
  name: string;
  currentHp: number;
  maxHp: number;
  currentEffort: number;
  maxEffort: number;
  bExp: number;
  attributes: Record<AttributeKey, number>;
}

export interface SkillRef {
  id: string;
  attribute: AttributeKey;
}

export interface HpChangeResult {
  oldHp: number;
  newHp: number;
}

export interface EffortChangeResult {
  oldEffort: number;
  newEffort: number;
  oldHp: number;
  newHp: number;
}

export interface VitalsChangeLog {
  sessionId: string;
  playerId: string;
}

export interface CharacterSkillRef {
  skillId: string;
  proficiencyBonus: number;
}

export interface SetConditionsInput {
  sessionId: string;
  playerId: string;
  characterId: string;
  expectedVersion: number;
  conditions: Condition[];
}

export interface SetConditionsResult {
  changed: boolean;
  characterId: string;
  conditions: Condition[];
  version: number;
}

export type SetConditionsOutcome =
  | ({ status: 'ok' } & SetConditionsResult)
  | { status: 'session-not-found' }
  | { status: 'game-not-found' }
  | { status: 'not-master' }
  | { status: 'character-not-found' }
  | { status: 'conflict' };

export interface CharacterAccess {
  findById(characterId: string): Promise<CharacterSnapshot | null>;
  findSkillById(skillId: string): Promise<SkillRef | null>;
  findSkillForCharacter(
    characterId: string,
    skillId: string,
  ): Promise<CharacterSkillRef | null>;
  changeEffort(
    characterId: string,
    delta: number,
    log: VitalsChangeLog,
  ): Promise<EffortChangeResult>;
  changeHp(
    characterId: string,
    delta: number,
    log: VitalsChangeLog,
  ): Promise<HpChangeResult>;
  setConditions(
    input: SetConditionsInput,
    timeLeft?: () => number,
  ): Promise<SetConditionsOutcome>;
}
