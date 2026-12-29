import {
  normalizeConditions,
  type Condition,
} from '@shared/rules/conditions.js';
import type {
  CharacterAccess,
  SetConditionsOutcome,
  SetConditionsResult,
} from '../character-access.contract.js';
import {
  ChatCharacterNotFoundError,
  ChatConditionsVersionConflictError,
  ChatForbiddenError,
  ChatSessionNotFoundError,
  MasterOnlyError,
  SetConditionsTimeoutError,
} from '../chat.errors.js';
import { withinCommandDeadline } from '../command-deadline.js';

export interface SetConditionsCommand {
  playerId: string;
  sessionId: string;
  characterId: string;
  expectedVersion: number;
  conditions: Condition[];
}

export interface SetConditionsExecutionOptions {
  receivedAt?: number;
  onLateCommit?: (result: SetConditionsResult) => void;
}

function unwrapOutcome(outcome: SetConditionsOutcome): SetConditionsResult {
  switch (outcome.status) {
    case 'ok':
      return {
        changed: outcome.changed,
        characterId: outcome.characterId,
        conditions: outcome.conditions,
        version: outcome.version,
      };
    case 'session-not-found':
      throw new ChatSessionNotFoundError();
    case 'game-not-found':
      throw new ChatForbiddenError();
    case 'not-master':
      throw new MasterOnlyError();
    case 'character-not-found':
      throw new ChatCharacterNotFoundError();
    case 'conflict':
      throw new ChatConditionsVersionConflictError();
  }
}

export class SetConditionsService {
  constructor(private readonly characters: CharacterAccess) {}

  async execute(
    input: SetConditionsCommand,
    options: SetConditionsExecutionOptions = {},
  ): Promise<SetConditionsResult> {
    const conditions = normalizeConditions(input.conditions);
    const receivedAt = options.receivedAt ?? performance.now();

    const outcome = await withinCommandDeadline<SetConditionsOutcome>({
      receivedAt,
      createTimeoutError: () => new SetConditionsTimeoutError(),
      execute: (timeLeft) =>
        this.characters.setConditions(
          {
            sessionId: input.sessionId,
            playerId: input.playerId,
            characterId: input.characterId,
            expectedVersion: input.expectedVersion,
            conditions,
          },
          timeLeft,
        ),
      onLateSuccess: (late) => {
        if (late.status !== 'ok' || !late.changed) return;
        options.onLateCommit?.(unwrapOutcome(late));
      },
    });

    return unwrapOutcome(outcome);
  }
}
