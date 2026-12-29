const DEFAULT_COMMAND_TIMEOUT_MS = 6000;

export interface CommandDeadlineOptions<T> {
  receivedAt: number;
  timeoutMs?: number;
  createTimeoutError: () => Error;
  onLateSuccess?: (result: T) => void;
  execute: (timeLeft: () => number) => Promise<T>;
}

export async function withinCommandDeadline<T>(
  options: CommandDeadlineOptions<T>,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const end = options.receivedAt + timeoutMs;

  function timeLeft() {
    const remaining = Math.floor(end - performance.now());
    if (remaining < 1) throw options.createTimeoutError();
    return remaining;
  }

  let timedOut = false;
  let lateHandled = false;

  function handleLate(result: T) {
    if (lateHandled) return;
    lateHandled = true;
    options.onLateSuccess?.(result);
  }

  const remaining = timeLeft();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(options.createTimeoutError());
    }, remaining);
  });
  const work = options.execute(timeLeft);
  work.then(
    (result) => {
      if (timedOut) handleLate(result);
    },
    () => undefined,
  );
  try {
    const result = await Promise.race([work, timeout]);
    try {
      timeLeft();
    } catch (error) {
      timedOut = true;
      handleLate(result);
      throw error;
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}
