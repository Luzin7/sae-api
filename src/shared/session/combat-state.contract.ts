export interface CombatantPayload {
  combatantId: string;
  kind: 'character' | 'monster';
  refId: string;
  name: string;
  initiativeValue: number | null;
  hasRolled: boolean;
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

export interface CombatStatePayload {
  active: boolean;
  turnIndex: number;
  round: number;
  entries: CombatantPayload[];
}
