import { describe, expect, it } from 'vitest';
import {
  ChatMessageWireSchema,
  InboundFrameSchema,
  OutboundEventSchema,
} from './chat.schemas.js';
import { makePrivateEvent } from './chat.testkit.js';

describe('private dice frames', () => {
  const { type, requestId, roll } = makePrivateEvent();
  const command = {
    type: 'dice.roll.private',
    requestId,
    sessionId: '11111111-1111-4111-8111-111111111111',
    characterId: roll.characterId,
    skillId: roll.skillId,
  };
  const response = { type, requestId, ...roll };
  it('validates the command, result and correlated error', () => {
    expect(InboundFrameSchema.parse(command)).toEqual(command);
    expect(OutboundEventSchema.parse(response)).toEqual(response);
    const error = {
      type: 'error',
      requestId,
      error: { code: 'FORBIDDEN', message: 'Acesso negado.' },
    };
    expect(OutboundEventSchema.parse(error)).toEqual(error);
  });

  it.each([
    { testId: requestId },
    { playerId: roll.playerId },
    { skillBonus: 10 },
    { requestId: undefined },
    { requestId: requestId.replace('-4', '-1') },
    { requestId: 'aaaaaaaa-aaaa-4aaa-7aaa-aaaaaaaaaaaa' },
  ])('rejects invalid command %o', (fields) => {
    expect(
      InboundFrameSchema.safeParse({ ...command, ...fields }).success,
    ).toBe(false);
  });

  it.each([
    { testId: requestId },
    { declaredSkillId: requestId },
    { grade: 1 },
    { cd: 6 },
    { success: true },
    { rolls: [] },
    { rolls: [21] },
    { result: 0 },
    { attribute: 'other' },
    { requestId: 'invalid' },
    { sessionId: requestId },
  ])('rejects invalid result %o', (fields) => {
    expect(
      OutboundEventSchema.safeParse({ ...response, ...fields }).success,
    ).toBe(false);
  });
});

describe('OutboundEventSchema session.turn', () => {
  const turn = {
    type: 'session.turn',
    characterId: '22222222-2222-4222-8222-222222222222',
    name: 'Bia',
  };

  it('accepts a flat turn notice', () => {
    expect(OutboundEventSchema.parse(turn)).toEqual(turn);
  });

  it.each([{ characterId: 'invalid' }, { name: null }, { advanced: true }])(
    'rejects a turn with %j',
    (fields) => {
      expect(
        OutboundEventSchema.safeParse({ ...turn, ...fields }).success,
      ).toBe(false);
    },
  );
});

describe('InboundFrameSchema master.next-turn', () => {
  const SESSION_ID = '11111111-1111-4111-8111-111111111111';

  it('accepts a frame with the expected turn and round', () => {
    const result = InboundFrameSchema.safeParse({
      type: 'master.next-turn',
      sessionId: SESSION_ID,
      expectedTurnIndex: 0,
      expectedRound: 1,
    });

    expect(result.success).toBe(true);
  });

  it('rejects a frame without the expected turn and round', () => {
    const result = InboundFrameSchema.safeParse({
      type: 'master.next-turn',
      sessionId: SESSION_ID,
    });

    expect(result.success).toBe(false);
  });
});

describe('character.pe-change frame', () => {
  const frame = (delta: unknown) => ({
    type: 'character.pe-change',
    sessionId: '11111111-1111-4111-8111-111111111111',
    characterId: '22222222-2222-4222-8222-222222222222',
    delta,
  });

  it.each([3, -3, 100, -100])('accepts delta %i', (delta) => {
    expect(InboundFrameSchema.safeParse(frame(delta)).success).toBe(true);
  });

  it.each([0, 101, -101, 1.5, '3'])('rejects delta %s', (delta) => {
    expect(InboundFrameSchema.safeParse(frame(delta)).success).toBe(false);
  });
});

describe('master.monster-pe-change frame', () => {
  const frame = (delta: unknown) => ({
    type: 'master.monster-pe-change',
    sessionId: '11111111-1111-4111-8111-111111111111',
    monsterId: '22222222-2222-4222-8222-222222222222',
    delta,
  });

  it('accepts a bounded integer delta', () => {
    expect(InboundFrameSchema.safeParse(frame(-4)).success).toBe(true);
  });

  it.each([0, 101, 2.5])('rejects delta %s', (delta) => {
    expect(InboundFrameSchema.safeParse(frame(delta)).success).toBe(false);
  });
});

describe('hp delta frames', () => {
  const SESSION_ID = '11111111-1111-4111-8111-111111111111';
  const TARGET_ID = '22222222-2222-4222-8222-222222222222';
  const characterFrame = (delta: unknown) => ({
    type: 'character.hp-change',
    sessionId: SESSION_ID,
    characterId: TARGET_ID,
    delta,
  });
  const monsterFrame = (delta: unknown) => ({
    type: 'master.monster-hp-change',
    sessionId: SESSION_ID,
    monsterId: TARGET_ID,
    delta,
  });

  it.each([5, -5, 1000, -1000])('accepts delta %i on both frames', (delta) => {
    expect(InboundFrameSchema.safeParse(characterFrame(delta)).success).toBe(
      true,
    );
    expect(InboundFrameSchema.safeParse(monsterFrame(delta)).success).toBe(
      true,
    );
  });

  it.each([0, 1001, -1001, 1.5, '3'])(
    'rejects delta %s on both frames',
    (delta) => {
      expect(InboundFrameSchema.safeParse(characterFrame(delta)).success).toBe(
        false,
      );
      expect(InboundFrameSchema.safeParse(monsterFrame(delta)).success).toBe(
        false,
      );
    },
  );

  it.each([
    { type: 'character.hp-update', newHp: 5 },
    { type: 'master.force-hp-update', newHp: 5 },
    { type: 'master.monster-vitals-update', currentHp: 5 },
  ])('no longer accepts the absolute frame $type', (extra) => {
    expect(
      InboundFrameSchema.safeParse({
        sessionId: SESSION_ID,
        characterId: TARGET_ID,
        monsterId: TARGET_ID,
        ...extra,
      }).success,
    ).toBe(false);
  });
});

describe('master.monster-afflictions-update frame', () => {
  const frame = (afflictions: unknown) => ({
    type: 'master.monster-afflictions-update',
    sessionId: '11111111-1111-4111-8111-111111111111',
    monsterId: '22222222-2222-4222-8222-222222222222',
    afflictions,
  });

  it('rejects an unknown affliction key', () => {
    expect(InboundFrameSchema.safeParse(frame(['inventada'])).success).toBe(
      false,
    );
  });
});

describe('ChatMessageWireSchema authorRole', () => {
  const message = (authorRole: unknown) => ({
    id: 'log-1',
    sessionId: '11111111-1111-4111-8111-111111111111',
    playerId: '22222222-2222-4222-8222-222222222222',
    body: 'Olá.',
    createdAt: '2024-01-01T00:00:00.000Z',
    authorRole,
  });

  it.each(['master', 'player'])('accepts the role %s', (authorRole) => {
    expect(ChatMessageWireSchema.safeParse(message(authorRole)).success).toBe(
      true,
    );
  });

  it.each(['MASTER', 'mestre', '', null, undefined])(
    'rejects the role %s',
    (authorRole) => {
      expect(ChatMessageWireSchema.safeParse(message(authorRole)).success).toBe(
        false,
      );
    },
  );

  it('requires the role', () => {
    const withoutRole = message('master');
    Reflect.deleteProperty(withoutRole, 'authorRole');

    expect(ChatMessageWireSchema.safeParse(withoutRole).success).toBe(false);
  });
});

describe('character conditions frames', () => {
  const command = {
    type: 'master.set-conditions',
    sessionId: '11111111-1111-4111-8111-111111111111',
    requestId: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    characterId: '44444444-4444-4444-8444-444444444444',
    expectedVersion: 3,
    conditions: ['envenenado', 'paralisado'],
  };
  const event = {
    type: 'character.conditions-changed',
    requestId: command.requestId,
    characterId: command.characterId,
    version: 4,
    conditions: ['paralisado', 'envenenado'],
  };

  it('accepts valid inbound commands and canonical outbound events', () => {
    expect(InboundFrameSchema.parse(command)).toEqual(command);
    expect(
      InboundFrameSchema.parse({ ...command, conditions: [] }),
    ).toMatchObject({ conditions: [] });
    expect(
      InboundFrameSchema.parse({
        ...command,
        conditions: ['paralisado', 'caído', 'imobilizado', 'envenenado'],
      }),
    ).toMatchObject({
      conditions: ['paralisado', 'caído', 'imobilizado', 'envenenado'],
    });
    expect(OutboundEventSchema.parse(event)).toEqual(event);
    expect(
      OutboundEventSchema.parse({ ...event, conditions: [] }),
    ).toMatchObject({ conditions: [] });
  });

  it.each([
    { conditions: ['caído', 'caído'] },
    { conditions: ['caido'] },
    { conditions: ['desconhecido'] },
    { conditions: [null] },
    {
      conditions: [
        'paralisado',
        'caído',
        'imobilizado',
        'envenenado',
        'paralisado',
      ],
    },
    { expectedVersion: -1 },
    { expectedVersion: 2147483648 },
    { requestId: command.requestId.replace('-4', '-1') },
    { extra: true },
  ])('rejects invalid command %j', (override) => {
    expect(
      InboundFrameSchema.safeParse({ ...command, ...override }).success,
    ).toBe(false);
  });

  it.each([
    { conditions: ['caído', 'paralisado'] },
    { conditions: ['caído', 'caído'] },
    { conditions: ['inventada'] },
    { version: -1 },
    { sessionId: command.sessionId },
  ])('rejects invalid event %j', (override) => {
    expect(
      OutboundEventSchema.safeParse({ ...event, ...override }).success,
    ).toBe(false);
  });
});
