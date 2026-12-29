import { z } from 'zod';
import { AFFLICTION_KEYS } from '@shared/rules/afflictions.js';
import { CONDITIONS, ConditionsSchema } from '@shared/rules/conditions.js';
import { EffortDeltaSchema } from '@shared/rules/effort.js';
import { HpDeltaSchema } from '@shared/rules/hp.js';

export const MAX_CHAT_BODY_LENGTH = 2000;
export const CHAT_HISTORY_LIMIT = 50;

const UuidSchema = z.string().uuid();
const RequestId = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
const VersionSchema = z.number().int().min(0).max(2147483647);
const SortedConditionsSchema = ConditionsSchema.refine((values) =>
  values.every(
    (value, index) =>
      CONDITIONS.filter((label) => values.includes(label))[index] === value,
  ),
);
const Face = z.number().int().min(1).max(20);
const NonNegativeIntSchema = z.number().int().min(0);
const AttributeSchema = z.enum([
  'cognition',
  'psyche',
  'instinct',
  'constitution',
  'motricity',
  'perception',
]);

const RollPrivate = z
  .object({
    type: z.literal('dice.roll.private'),
    sessionId: UuidSchema,
    requestId: RequestId,
    characterId: UuidSchema,
    skillId: UuidSchema,
  })
  .strict();

const SetConditions = z
  .object({
    type: z.literal('master.set-conditions'),
    sessionId: UuidSchema,
    requestId: RequestId,
    characterId: UuidSchema,
    expectedVersion: VersionSchema,
    conditions: ConditionsSchema,
  })
  .strict();

const ConditionsChanged = z
  .object({
    type: z.literal('character.conditions-changed'),
    requestId: RequestId,
    characterId: UuidSchema,
    version: VersionSchema,
    conditions: SortedConditionsSchema,
  })
  .strict();

const RolledPrivate = z
  .object({
    type: z.literal('dice.rolled.private'),
    requestId: RequestId,
    playerId: UuidSchema,
    playerName: z.string(),
    characterId: UuidSchema,
    skillId: UuidSchema,
    attribute: AttributeSchema,
    rolls: z.array(Face).min(1),
    result: Face,
    kind: z.enum(['best', 'worst', 'single']),
    skillBonus: z.number().int(),
    bExp: z.number().int(),
    total: z.number().int(),
  })
  .strict();

const ErrorFrame = z.object({
  type: z.literal('error'),
  requestId: RequestId.optional(),
  error: z.object({ code: z.string(), message: z.string() }),
});

const PlayerSummaryWireSchema = z.object({
  playerId: z.string(),
  name: z.string(),
});

const PlayerPresenceWireSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  characterIds: z.array(z.string()),
});

const TestDeclaredWireSchema = z.object({
  testId: z.string(),
  skillId: z.string(),
  grade: z.number().int().optional(),
  cd: z.number().int(),
  mode: z.enum(['open', 'targeted']),
  targetCharacterId: z.string().nullable(),
  targetName: z.string().nullable(),
  eligibleCharacterIds: z.array(z.string()).optional(),
});

const CombatantWireSchema = z.object({
  combatantId: z.string(),
  kind: z.enum(['character', 'monster']),
  refId: z.string(),
  name: z.string(),
  initiativeValue: z.number().int().nullable(),
  hasRolled: z.boolean(),
  currentHp: z.number().int().nullable(),
  maxHp: z.number().int().nullable(),
  currentEffort: z.number().int().nullable(),
  maxEffort: z.number().int().nullable(),
  afflictions: z.array(z.string()),
  cognition: z.number().int().nullable(),
  psyche: z.number().int().nullable(),
  instinct: z.number().int().nullable(),
  constitution: z.number().int().nullable(),
  motricity: z.number().int().nullable(),
  perception: z.number().int().nullable(),
});

/**
 * Inbound frames. Validated at the gateway boundary; a malformed frame never
 * reaches a service. `v` is reserved so the protocol can evolve.
 *
 * `dice.roll` and `character.hp-change` carry ids only: attribute value, skill
 * bonus and BExp are resolved server-side from the character.
 */
export const InboundFrameSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('session.join'), sessionId: UuidSchema }),
  z.object({
    type: z.literal('chat.send'),
    sessionId: UuidSchema,
    body: z.string().min(1).max(MAX_CHAT_BODY_LENGTH),
  }),
  RollPrivate,
  z.object({
    type: z.literal('dice.roll'),
    sessionId: UuidSchema,
    characterId: UuidSchema,
    skillId: UuidSchema,
    testId: UuidSchema.optional(),
  }),
  z.object({
    type: z.literal('character.hp-change'),
    sessionId: UuidSchema,
    characterId: UuidSchema,
    delta: HpDeltaSchema,
  }),
  z.object({
    type: z.literal('character.pe-change'),
    sessionId: UuidSchema,
    characterId: UuidSchema,
    delta: EffortDeltaSchema,
  }),
  z.object({
    type: z.literal('master.broadcast'),
    sessionId: UuidSchema,
    text: z.string().min(1).max(MAX_CHAT_BODY_LENGTH),
  }),
  z.object({ type: z.literal('master.start-combat'), sessionId: UuidSchema }),
  z.object({
    type: z.literal('combat.roll-initiative'),
    sessionId: UuidSchema,
    kind: z.enum(['character', 'monster']),
    refId: UuidSchema,
  }),
  z.object({
    type: z.literal('master.next-turn'),
    sessionId: UuidSchema,
    expectedTurnIndex: NonNegativeIntSchema,
    expectedRound: z.number().int().min(1),
  }),
  z.object({ type: z.literal('master.end-combat'), sessionId: UuidSchema }),
  z.object({
    type: z.literal('master.roll-monster-test'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
    attribute: z.enum([
      'cognition',
      'psyche',
      'instinct',
      'constitution',
      'motricity',
      'perception',
    ]),
  }),
  z.object({
    type: z.literal('master.declare-test'),
    sessionId: UuidSchema,
    skillId: UuidSchema,
    grade: z.number().int().positive(),
    mode: z.enum(['open', 'targeted']),
    targetCharacterId: UuidSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal('master.close-test'),
    sessionId: UuidSchema,
    testId: UuidSchema,
  }),
  z.object({
    type: z.literal('master.monster-hp-change'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
    delta: HpDeltaSchema,
  }),
  z.object({
    type: z.literal('master.monster-afflictions-update'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
    afflictions: z.array(z.enum(AFFLICTION_KEYS)),
  }),
  z.object({
    type: z.literal('master.monster-pe-change'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
    delta: EffortDeltaSchema,
  }),
  z.object({
    type: z.literal('master.monster-attack'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
    attribute: AttributeSchema,
    targetCharacterId: UuidSchema,
    damage: NonNegativeIntSchema,
  }),
  z.object({
    type: z.literal('master.add-monster'),
    sessionId: UuidSchema,
    monsterId: UuidSchema,
  }),
  SetConditions,
  z.object({ type: z.literal('ping') }),
]);

export type InboundFrame = z.infer<typeof InboundFrameSchema>;

export const ChatMessageWireSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  playerId: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  authorRole: z.enum(['master', 'player']),
});

export type ChatMessageWire = z.infer<typeof ChatMessageWireSchema>;

export const OutboundEventSchema = z.union([
  z.object({
    type: z.literal('session.state'),
    master: PlayerSummaryWireSchema.nullable(),
    players: z.array(PlayerPresenceWireSchema),
  }),
  z.object({
    type: z.literal('session.player-joined'),
    player: PlayerPresenceWireSchema,
  }),
  z.object({
    type: z.literal('session.player-left'),
    player: PlayerPresenceWireSchema,
  }),
  z.object({
    type: z.literal('presence'),
    master: PlayerSummaryWireSchema.nullable(),
    players: z.array(PlayerPresenceWireSchema),
  }),
  z.object({
    type: z.literal('chat.message'),
    message: ChatMessageWireSchema,
  }),
  z.object({
    type: z.literal('chat.history'),
    messages: z.array(ChatMessageWireSchema),
  }),
  RolledPrivate,
  z.object({
    type: z.literal('dice.rolled'),
    playerId: z.string(),
    playerName: z.string(),
    characterId: z.string(),
    skillId: z.string(),
    attribute: z.string(),
    rolls: z.array(z.number().int()),
    result: z.number().int(),
    kind: z.enum(['best', 'worst', 'single']),
    skillBonus: z.number().int(),
    bExp: z.number().int(),
    total: z.number().int(),
    testId: z.string().optional(),
    cd: z.number().int().optional(),
    success: z.boolean().optional(),
    declaredSkillId: z.string().optional(),
    grade: z.number().int().optional(),
  }),
  z.object({
    type: z.literal('character.hp-changed'),
    characterId: z.string(),
    oldHp: z.number().int(),
    newHp: z.number().int(),
  }),
  z.object({
    type: z.literal('character.pe-changed'),
    characterId: z.string(),
    oldPe: z.number().int(),
    newPe: z.number().int(),
  }),
  z.object({
    type: z.literal('character.np-changed'),
    characterId: z.string(),
    oldNp: z.number().int(),
    newNp: z.number().int(),
  }),
  z.object({
    type: z.literal('character.advanced'),
    characterId: z.string(),
  }),
  ConditionsChanged,
  z.object({
    type: z.literal('master.narration'),
    playerId: z.string(),
    playerName: z.string(),
    text: z.string(),
    at: z.string(),
  }),
  z.object({
    type: z.literal('session.combat'),
    active: z.boolean(),
    turnIndex: z.number().int(),
    round: z.number().int(),
    entries: z.array(CombatantWireSchema),
  }),
  z
    .object({
      type: z.literal('session.turn'),
      characterId: UuidSchema,
      name: z.string(),
    })
    .strict(),
  TestDeclaredWireSchema.extend({ type: z.literal('session.test-declared') }),
  z.object({ type: z.literal('session.test-closed'), testId: z.string() }),
  z.object({
    type: z.literal('session.test-snapshot'),
    test: TestDeclaredWireSchema.extend({
      rolledCharacterIds: z.array(z.string()),
    }).nullable(),
  }),
  z.object({
    type: z.literal('session.monster-rolled'),
    monsterId: z.string(),
    name: z.string(),
    attribute: z.string(),
    rolls: z.array(z.number().int()),
    result: z.number().int(),
    kind: z.enum(['best', 'worst', 'single']),
  }),
  z.object({
    type: z.literal('session.monster-attacked'),
    monsterId: z.string(),
    name: z.string(),
    attribute: z.string(),
    targetCharacterId: z.string(),
    targetName: z.string(),
    rolls: z.array(z.number().int()),
    result: z.number().int(),
    kind: z.enum(['best', 'worst', 'single']),
    damage: z.number().int(),
  }),
  z.object({ type: z.literal('pong') }),
  ErrorFrame,
]);

export type OutboundEvent = z.infer<typeof OutboundEventSchema>;
