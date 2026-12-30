import type { CombatStatePayload } from '@modules/session/session.entity.js';
import type { AfflictionKey } from '@shared/rules/afflictions.js';
import type { CombatantKind } from './combatant-source.contract.js';

export interface CombatantSeed {
  kind: CombatantKind;
  refId: string;
  name: string;
  currentHp: number | null;
  maxHp: number | null;
  currentEffort: number | null;
  maxEffort: number | null;
  afflictions: string[];
  cognition: number | null;
  psyche: number | null;
  instinct: number | null;
  constitution: number | null;
  motricity: number | null;
  perception: number | null;
}

export interface AdvanceTurnInput {
  sessionId: string;
  playerId: string | null;
  expectedTurnIndex: number;
  expectedRound: number;
}

export interface CharacterEffortRecovery {
  characterId: string;
  oldEffort: number;
  newEffort: number;
}

export interface AdvanceTurnResult {
  state: CombatStatePayload;
  recovered: CharacterEffortRecovery[];
  advanced: boolean;
}

export interface ChangeInstanceEffortInput {
  sessionId: string;
  monsterId: string;
  delta: number;
  playerId: string;
}

export interface InstanceEffortChange {
  state: CombatStatePayload;
  oldEffort: number;
  newEffort: number;
  oldHp: number;
  newHp: number;
}

export interface ChangeInstanceHpInput {
  sessionId: string;
  monsterId: string;
  delta: number;
  playerId: string;
}

export interface SetInstanceAfflictionsInput {
  sessionId: string;
  monsterId: string;
  afflictions: AfflictionKey[];
  playerId: string;
}

export interface InstanceHpChange {
  state: CombatStatePayload;
  oldHp: number;
  newHp: number;
}

export interface CombatRepository {
  findState(sessionId: string): Promise<CombatStatePayload | null>;
  start(
    sessionId: string,
    combatants: CombatantSeed[],
    roll: () => number,
    playerId: string | null,
  ): Promise<CombatStatePayload>;
  addCombatant(
    sessionId: string,
    seed: CombatantSeed,
    playerId: string | null,
  ): Promise<CombatStatePayload>;
  rollInitiative(
    sessionId: string,
    kind: CombatantKind,
    refId: string,
    roll: () => number,
    playerId: string | null,
  ): Promise<CombatStatePayload>;
  advanceTurn(input: AdvanceTurnInput): Promise<AdvanceTurnResult>;
  changeInstanceEffort(
    input: ChangeInstanceEffortInput,
  ): Promise<InstanceEffortChange>;
  changeInstanceHp(input: ChangeInstanceHpInput): Promise<InstanceHpChange>;
  setInstanceAfflictions(
    input: SetInstanceAfflictionsInput,
  ): Promise<{ state: CombatStatePayload }>;
  end(sessionId: string, playerId: string | null): Promise<CombatStatePayload>;
}
