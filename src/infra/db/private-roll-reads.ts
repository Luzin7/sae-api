import postgres from 'postgres';
import type {
  PrivateRollInput,
  PrivateRollReader,
  PrivateRollSnapshot,
} from '@shared/session/private-roll.contract.js';

async function snapshot(sql: postgres.ReservedSql, input: PrivateRollInput) {
  const [row] = await sql<PrivateRollSnapshot[]>`
    SELECT s.id AS "sessionId", s.game_id AS "gameId", g.master_id AS "masterId",
           pg.player_id AS "memberId", p.name AS "playerName",
           CASE WHEN c.id IS NOT NULL THEN json_build_object(
             'id', c.id, 'gameId', c.game_id, 'playerId', c.player_id, 'bExp', c.b_exp,
             'attributes', json_build_object(
               'cognition', c.cognition, 'psyche', c.psyche, 'instinct', c.instinct,
               'constitution', c.constitution, 'motricity', c.motricity, 'perception', c.perception
             )
           ) END AS "character",
           k.attribute, cs.proficiency_bonus AS "proficiencyBonus"
      FROM "session" s
      JOIN game g ON g.id = s.game_id
      LEFT JOIN player_game pg ON pg.game_id = g.id AND pg.player_id = ${input.playerId}
      LEFT JOIN player p ON p.id = pg.player_id
      LEFT JOIN "character" c ON c.game_id = pg.game_id AND c.id = ${input.characterId}
      LEFT JOIN skill k ON k.id = ${input.skillId} AND c.player_id = p.id
      LEFT JOIN character_skill cs ON cs.character_id = c.id AND cs.skill_id = k.id
     WHERE s.id = ${input.sessionId} AND s.is_active
  `;
  return row ?? null;
}

async function readSnapshot(
  sql: postgres.ReservedSql,
  input: PrivateRollInput,
  timeLeft: () => number,
) {
  timeLeft();
  await sql`BEGIN READ ONLY`;
  try {
    const budget = timeLeft();
    const lock = Math.min(1000, budget);
    const statement = Math.min(2000, budget);
    await sql.unsafe(
      `SET LOCAL lock_timeout = ${lock}; SET LOCAL statement_timeout = ${statement}`,
    );
    timeLeft();
    const result = await snapshot(sql, input);
    timeLeft();
    await sql`COMMIT`;
    return result;
  } catch (error) {
    await sql`ROLLBACK`.catch(() => undefined);
    throw error;
  }
}

export function createPrivateRollReads() {
  const client = postgres(process.env.DATABASE_URL ?? '', {
    max: 2,
    connect_timeout: 2,
    idle_timeout: 15,
    prepare: false,
  });
  const reader: PrivateRollReader = {
    async read(input, timeLeft) {
      timeLeft();
      // postgres@3.4.9 reserve() has no cancel API; late slots throw in readSnapshot before SQL and release (https://github.com/porsager/postgres/blob/v3.4.9/src/index.js#L203).
      const sql = await client.reserve();
      try {
        return await readSnapshot(sql, input, timeLeft);
      } finally {
        sql.release();
      }
    },
  };
  return { reader, close: () => client.end({ timeout: 2 }) };
}
