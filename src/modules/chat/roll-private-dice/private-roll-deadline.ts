import { PrivateRollTimeoutError } from '../chat.errors.js';

const PRIVATE_ROLL_TIMEOUT_MS = 6000;

export async function withinPrivateRollDeadline<T>(
  receivedAt: number,
  execute: (timeLeft: () => number) => Promise<T>,
): Promise<T> {
  const end = receivedAt + PRIVATE_ROLL_TIMEOUT_MS;
  function timeLeft() {
    const remaining = Math.floor(end - performance.now());
    if (remaining < 1) throw new PrivateRollTimeoutError();
    return remaining;
  }

  const remaining = timeLeft();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PrivateRollTimeoutError()), remaining);
  });
  const work = execute(timeLeft);
  work.catch(() => undefined);
  try {
    const result = await Promise.race([work, timeout]);
    timeLeft();
    return result;
  } finally {
    clearTimeout(timer);
  }
}
