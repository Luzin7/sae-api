import { afterEach, expect, it, vi } from 'vitest';
import { withinPrivateRollDeadline } from '@modules/chat/roll-private-dice/private-roll-deadline.js';
import { createPrivateRollReads } from './private-roll-reads.js';

const driver = vi.hoisted(() => ({ reserve: vi.fn() }));
const connect = vi.hoisted(() =>
  vi.fn<(url: string, options: object) => typeof driver>(() => driver),
);
vi.mock('postgres', () => ({ default: connect }));
const input = {
  characterId: 'hero',
  playerId: 'p1',
  skillId: 'skill',
  sessionId: 'session',
};
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function connection() {
  const sql = Object.assign(vi.fn().mockResolvedValue([]), {
    unsafe: vi.fn().mockResolvedValue([]),
    release: vi.fn(),
  });
  driver.reserve.mockResolvedValue(sql);
  return sql;
}

it('never starts SQL for two reservations released at 6200 ms', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const slot = Promise.withResolvers<void>();
  const sql = connection();
  driver.reserve.mockImplementation(async () => {
    await slot.promise;
    return sql;
  });
  const { reader } = createPrivateRollReads();
  const run = () =>
    withinPrivateRollDeadline(performance.now(), (timeLeft) =>
      reader.read(input, timeLeft),
    );
  const results = Promise.allSettled([run(), run()]);
  await vi.advanceTimersByTimeAsync(6000);
  expect((await results).map((x) => x.status)).toEqual([
    'rejected',
    'rejected',
  ]);
  await vi.advanceTimersByTimeAsync(200);
  slot.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sql).not.toHaveBeenCalled();
  expect(sql.unsafe).not.toHaveBeenCalled();
  expect(sql.release).toHaveBeenCalledTimes(2);
});

it('sets limits after acquiring a connection and reads the active membership in one statement', async () => {
  const sql = connection();
  const { reader } = createPrivateRollReads();
  const remaining = vi
    .fn()
    .mockReturnValueOnce(6000)
    .mockReturnValueOnce(510)
    .mockReturnValue(480);
  await reader.read(input, remaining);
  expect(connect.mock.calls[0]?.[1]).not.toHaveProperty('connection');
  expect(sql.unsafe).toHaveBeenCalledExactlyOnceWith(
    'SET LOCAL lock_timeout = 480; SET LOCAL statement_timeout = 480',
  );
  const statements = sql.mock.calls.map(([parts]) => parts.join('?').trim());
  expect(statements).toEqual([
    'BEGIN READ ONLY',
    expect.stringMatching(/^SELECT/),
    'COMMIT',
  ]);
  expect(statements[1]).toContain('player_game');
  expect(statements[1]).toContain('s.is_active');
  expect(statements[1]).toContain('c.game_id = pg.game_id');
  expect(statements[1]).toContain('c.player_id = p.id');
  expect(sql.release).toHaveBeenCalledOnce();
});

it('rolls back without starting the select when the budget expires during setup', async () => {
  const sql = connection();
  const { reader } = createPrivateRollReads();
  const timeLeft = vi
    .fn()
    .mockReturnValueOnce(6000)
    .mockReturnValueOnce(5000)
    .mockReturnValueOnce(1)
    .mockImplementation(() => {
      throw new Error('expired');
    });
  await expect(reader.read(input, timeLeft)).rejects.toThrow('expired');
  expect(sql.mock.calls.map(([parts]) => parts[0])).toEqual([
    'BEGIN READ ONLY',
    'ROLLBACK',
  ]);
  expect(sql.release).toHaveBeenCalledOnce();
});

it('preserves the original error when rollback also fails', async () => {
  const original = Object.assign(new Error('statement timeout'), {
    code: '57014',
  });
  const sql = connection();
  sql
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(original)
    .mockRejectedValueOnce(new Error('connection lost'));
  const { reader } = createPrivateRollReads();
  await expect(reader.read(input, () => 500)).rejects.toBe(original);
  expect(sql.release).toHaveBeenCalledOnce();
});
