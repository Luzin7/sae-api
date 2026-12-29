import { PrivateRollTimeoutError } from '../chat.errors.js';
import { withinCommandDeadline } from '../command-deadline.js';

export function withinPrivateRollDeadline<T>(
  receivedAt: number,
  execute: (timeLeft: () => number) => Promise<T>,
): Promise<T> {
  return withinCommandDeadline({
    receivedAt,
    createTimeoutError: () => new PrivateRollTimeoutError(),
    execute,
  });
}
