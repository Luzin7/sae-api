import type { CombatStatePayload } from './combat-state.contract.js';

export function redactCombatForPlayer(
  state: CombatStatePayload,
): CombatStatePayload {
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (entry.kind !== 'monster') return entry;

      return {
        ...entry,
        currentHp: null,
        maxHp: null,
        currentEffort: null,
        maxEffort: null,
        afflictions: [],
        cognition: null,
        psyche: null,
        instinct: null,
        constitution: null,
        motricity: null,
        perception: null,
      };
    }),
  };
}
