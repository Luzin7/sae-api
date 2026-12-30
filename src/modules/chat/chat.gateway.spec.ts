import { LeaveGameService } from '@modules/game/leave-game/leave-game.service.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import authPlugin from '../../plugins/auth.plugin.js';
import sessionRoutes from '@modules/session/session.routes.js';
import type { SessionRepository } from '@modules/session/session.repository.js';
import {
  CombatantPayloadSchema,
  parseSessionEventPayload,
  type SessionLog,
} from '@modules/session/session.entity.js';
import { EndSessionService } from '@modules/session/end-session/end-session.service.js';
import { GetActiveService } from '@modules/session/get-active/get-active.service.js';
import { ListLogsService } from '@modules/session/list-logs/list-logs.service.js';
import { StartSessionService } from '@modules/session/start-session/start-session.service.js';
import websocketPlugin from '../../plugins/websocket.plugin.js';
import { ChatForbiddenError } from './chat.errors.js';
import { InMemoryMessageBus } from './chat.bus.js';
import chatGateway, { type ChatServices } from './chat.gateway.js';
import {
  fixedRng,
  makePrivateReader,
  makePrivateSnapshot,
  makeCharacterAccess,
  makeChatMessages,
  makeCombat,
  makeCombatants,
  makeGameAccess,
  makePlayerDirectory,
} from './chat.testkit.js';
import { AddMonsterService } from './add-monster/add-monster.service.js';
import { CloseTestService } from './close-test/close-test.service.js';
import { ConnectService } from './connect/connect.service.js';
import { DeclareTestService } from './declare-test/declare-test.service.js';
import { EndCombatService } from './end-combat/end-combat.service.js';
import { SetMonsterAfflictionsService } from './set-monster-afflictions/set-monster-afflictions.service.js';
import { ChangeHpService } from './change-hp/change-hp.service.js';
import { ChangeMonsterHpService } from './change-monster-hp/change-monster-hp.service.js';
import { ChangeEffortService } from './change-effort/change-effort.service.js';
import { ChangeMonsterEffortService } from './change-monster-effort/change-monster-effort.service.js';
import { LeaveService } from './leave/leave.service.js';
import { MasterBroadcastService } from './master-broadcast/master-broadcast.service.js';
import { MonsterAttackService } from './monster-attack/monster-attack.service.js';
import { NextTurnService } from './next-turn/next-turn.service.js';
import { RollDiceService } from './roll-dice/roll-dice.service.js';
import { RollPrivateDiceService } from './roll-private-dice/roll-private-dice.service.js';
import { SetConditionsService } from './set-conditions/set-conditions.service.js';
import { RollInitiativeService } from './roll-initiative/roll-initiative.service.js';
import { RollMonsterTestService } from './roll-monster-test/roll-monster-test.service.js';
import { SendMessageService } from './send-message/send-message.service.js';
import { StartCombatService } from './start-combat/start-combat.service.js';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '22222222-2222-4222-8222-222222222222';
const MONSTER_ID = '33333333-3333-4333-8333-333333333333';
const CHARACTER_ID = '44444444-4444-4444-8444-444444444444';

const PLAYER_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_PLAYER = '66666666-6666-4666-8666-666666666666';
const MASTER_ID = '77777777-7777-4777-8777-777777777777';
const OTHER_SESSION = '88888888-8888-4888-8888-888888888888';
const SKILL_ID = '99999999-9999-4999-8999-999999999999';
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const GAME_ID = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';

const whisper = {
  type: 'dice.roll.private',
  requestId: REQUEST_ID,
  sessionId: SESSION_ID,
  characterId: CHARACTER_ID,
  skillId: SKILL_ID,
};

const whisperSnapshot = makePrivateSnapshot({
  sessionId: SESSION_ID,
  gameId: GAME_ID,
  masterId: MASTER_ID,
  memberId: PLAYER_ID,
  character: {
    id: CHARACTER_ID,
    gameId: GAME_ID,
    playerId: PLAYER_ID,
    bExp: 2,
    attributes: {
      cognition: 1,
      psyche: 1,
      instinct: 1,
      constitution: 1,
      motricity: 1,
      perception: 1,
    },
  },
  proficiencyBonus: 4,
});

function buildServices(bus: InMemoryMessageBus) {
  const messages = makeChatMessages();
  const reader = makePrivateReader(whisperSnapshot);
  const access = makeGameAccess();
  const characters = makeCharacterAccess();
  const players = makePlayerDirectory({
    p1: 'Ana',
    p2: 'Bia',
    'master-1': 'Mestre',
    [PLAYER_ID]: 'Ana',
    [OTHER_PLAYER]: 'Bia',
    [MASTER_ID]: 'Mestre',
  });
  const combatants = makeCombatants();
  const combat = makeCombat();
  const clock = () => new Date('2024-01-01T00:00:00.000Z');

  const services = {
    connect: new ConnectService(messages, access, players, bus, combat),
    sendMessage: new SendMessageService(messages, access, bus),
    rollPrivateDice: new RollPrivateDiceService(reader, fixedRng(10)),
    setConditions: new SetConditionsService(characters),
    rollDice: new RollDiceService(
      messages,
      access,
      characters,
      players,
      bus,
      fixedRng(10),
      combat,
    ),
    changeHp: new ChangeHpService(messages, access, characters, bus),
    changeEffort: new ChangeEffortService(messages, access, characters, bus),
    changeMonsterEffort: new ChangeMonsterEffortService(
      messages,
      access,
      combat,
      bus,
    ),
    masterBroadcast: new MasterBroadcastService(
      messages,
      access,
      players,
      bus,
      clock,
    ),
    leave: new LeaveService(messages, access, players, bus),
    startCombat: new StartCombatService(
      messages,
      access,
      combatants,
      combat,
      bus,
      fixedRng(10),
    ),
    rollInitiative: new RollInitiativeService(
      messages,
      access,
      combatants,
      combat,
      bus,
      fixedRng(10),
    ),
    nextTurn: new NextTurnService(messages, access, combat, bus),
    endCombat: new EndCombatService(messages, access, combat, bus),
    declareTest: new DeclareTestService(messages, access, combatants, bus),
    closeTest: new CloseTestService(messages, access, bus),
    rollMonsterTest: new RollMonsterTestService(
      messages,
      access,
      combat,
      bus,
      fixedRng(10),
    ),
    changeMonsterHp: new ChangeMonsterHpService(messages, access, combat, bus),
    setMonsterAfflictions: new SetMonsterAfflictionsService(
      messages,
      access,
      combat,
      bus,
    ),
    monsterAttack: new MonsterAttackService(
      messages,
      access,
      characters,
      combat,
      bus,
      fixedRng(10),
    ),
    addMonster: new AddMonsterService(
      messages,
      access,
      combatants,
      combat,
      bus,
    ),
  };

  return {
    services,
    messages,
    reader,
    access,
    combatants,
    combat,
    characters,
  };
}

async function buildTestApp(logs: string[] = []): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { stream: { write: (line) => logs.push(line) } },
  });
  await app.register(websocketPlugin);

  const bus = new InMemoryMessageBus();

  await app.register(chatGateway, {
    services: buildServices(bus).services,
    bus,
    verifyWsToken: () => null,
    logger: { error: vi.fn(), warn: vi.fn() },
  });

  return app;
}

function openAndClose(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timeout = setTimeout(
      () => reject(new Error('socket did not close in time')),
      2000,
    );

    socket.addEventListener('close', (event) => {
      clearTimeout(timeout);
      resolve(event.code);
    });
  });
}

async function listen(app: FastifyInstance): Promise<number> {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('test server has no port');
  }

  return address.port;
}

describe('chatGateway handshake', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('closes with 4401 when the token is invalid', async () => {
    const logs: string[] = [];
    const app = await buildTestApp(logs);
    apps.push(app);
    const port = await listen(app);

    const code = await openAndClose(`ws://127.0.0.1:${port}/ws?token=invalid`);
    expect(logs.join('')).not.toContain('token=invalid');

    expect(code).toBe(4401);
  });

  it('closes with 4401 when no token is presented', async () => {
    const app = await buildTestApp();
    apps.push(app);
    const port = await listen(app);

    const code = await openAndClose(`ws://127.0.0.1:${port}/ws`);

    expect(code).toBe(4401);
  });
});

const PRESENCE_FRAMES = new Set([
  'session.player-joined',
  'presence',
  'session.state',
]);

type Frame = { type: string; [key: string]: unknown };

function collectFrames(url: string): {
  frames: Frame[];
  send: (frame: object) => void;
  waitFor: (count: number) => Promise<void>;
  close: () => void;
} {
  const socket = new WebSocket(url);
  const frames: Frame[] = [];
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data)) as Frame;
    if (!PRESENCE_FRAMES.has(frame.type)) frames.push(frame);
  });
  const opened = new Promise<void>((resolve) => {
    socket.addEventListener('open', () => resolve());
  });

  return {
    frames,
    send: (frame) => {
      opened.then(() => socket.send(JSON.stringify(frame)));
    },
    waitFor: (count) =>
      vi.waitFor(() => {
        if (frames.length < count) throw new Error('frames pending');
      }),
    close: () => socket.close(),
  };
}

describe('chatGateway session state', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  async function registerLogs(
    app: FastifyInstance,
    { messages, access }: ReturnType<typeof buildServices>,
  ) {
    const logs: SessionLog[] = [];
    vi.mocked(messages.appendLog).mockImplementation(async (entry) => {
      logs.push({
        ...entry,
        payload: parseSessionEventPayload(entry.eventType, entry.payload),
        id: String(logs.length),
        createdAt: new Date(),
      });
    });
    const sessions: SessionRepository = {
      create: vi.fn(),
      end: vi.fn(),
      appendLog: vi.fn(),
      findActiveByGame: vi.fn(),
      findById: async (id) => ({
        id,
        gameId: GAME_ID,
        isActive: true,
        startedAt: new Date(),
        endedAt: null,
      }),
      listLogs: async (id) => ({
        logs: logs.filter((log) => log.sessionId === id),
        nextCursor: null,
      }),
    };
    vi.stubEnv('JWT_SECRET', 'test-secret-key-for-tests-only');
    await app.register(authPlugin);
    vi.unstubAllEnvs();
    await app.register(sessionRoutes, {
      prefix: '/games',
      services: {
        listLogs: new ListLogsService(sessions, access),
        startSession: new StartSessionService(sessions, access),
        endSession: new EndSessionService(sessions, access),
        getActive: new GetActiveService(sessions, access),
      },
    });
  }

  async function readLogs(app: FastifyInstance) {
    const token = app.jwt.sign({ sub: PLAYER_ID, name: 'Ana' });
    const response = await app.inject({
      method: 'GET',
      url: `/games/${GAME_ID}/session/${SESSION_ID}/logs`,
      headers: { cookie: `token=${token}` },
    });
    expect(response.statusCode).toBe(200);
    return response.json<{ logs: SessionLog[] }>().logs;
  }

  async function buildJoinedApp(withLogs = false) {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const app = Fastify();
    await app.register(websocketPlugin);
    const bus = new InMemoryMessageBus();
    const built = buildServices(bus);
    apps.push(app);
    if (withLogs) await registerLogs(app, built);
    await app.register(chatGateway, {
      services: built.services,
      bus,
      verifyWsToken: (token) => token,
      logger,
    });

    vi.mocked(built.messages.findSession).mockResolvedValue({
      id: SESSION_ID,
      gameId: 'game-1',
    });
    vi.mocked(built.messages.listRecentChat).mockResolvedValue([]);
    vi.mocked(built.messages.findLatestTest).mockResolvedValue(null);
    vi.mocked(built.messages.isTestClosed).mockResolvedValue(false);
    vi.mocked(built.access.findById).mockResolvedValue({
      id: 'game-1',
      masterId: 'master-1',
    });
    vi.mocked(built.access.isMember).mockResolvedValue(true);
    vi.mocked(built.combat.findState).mockResolvedValue(null);
    const port = await listen(app);

    return { ...built, bus, app, logger, url: `ws://127.0.0.1:${port}/ws` };
  }

  async function join(url: string, token: string, sessionId = SESSION_ID) {
    const client = collectFrames(`${url}?token=${token}`);
    client.send({ type: 'session.join', sessionId });
    await client.waitFor(3);
    expect(client.frames.map((f) => f.type)).toEqual([
      'chat.history',
      'session.test-snapshot',
      'session.combat',
    ]);
    return client;
  }

  async function barrier(client: ReturnType<typeof collectFrames>) {
    client.send({ type: 'ping' });
    await vi.waitFor(() => expect(client.frames.at(-1)?.type).toBe('pong'));
    expect(client.frames).toEqual([{ type: 'pong' }]);
    client.frames.length = 0;
  }

  async function buildWhisperRoom(withLogs = false) {
    const built = await buildJoinedApp(withLogs);
    const { url, messages, access, combat } = built;
    vi.mocked(messages.findSession).mockImplementation(async (id) => ({
      id,
      gameId: GAME_ID,
    }));
    vi.mocked(access.findById).mockResolvedValue({
      id: GAME_ID,
      masterId: MASTER_ID,
    });
    vi.mocked(combat.findState).mockResolvedValue({
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [
        {
          combatantId: 'c-1',
          kind: 'monster',
          refId: MONSTER_ID,
          name: 'Goblin',
          initiativeValue: 7,
          hasRolled: true,
          currentHp: 20,
          maxHp: 20,
          currentEffort: 10,
          maxEffort: 10,
          afflictions: [],
          cognition: 2,
          psyche: -2,
          instinct: 0,
          constitution: 3,
          motricity: 1,
          perception: 0,
        },
      ],
    });
    const [a, b, master, a2, other] = await Promise.all([
      join(url, PLAYER_ID),
      join(url, OTHER_PLAYER),
      join(url, MASTER_ID),
      join(url, PLAYER_ID),
      join(url, PLAYER_ID, OTHER_SESSION),
    ]);
    const room = [a, b, master, a2];
    const clients = [...room, other];
    master.send({
      type: 'master.broadcast',
      sessionId: SESSION_ID,
      text: 'Controle',
    });
    await Promise.all(room.map((client) => client.waitFor(4)));
    for (const client of room)
      expect(client.frames[3]?.type).toBe('master.narration');
    expect(other.frames).toHaveLength(3);
    for (const client of clients) client.frames.length = 0;
    vi.clearAllMocks();
    return { ...built, a, b, master, a2, other, clients };
  }

  it('isolates a private roll outside the turn to its originating tab', async () => {
    const { a, clients, messages, combat, app, url } =
      await buildWhisperRoom(true);
    const before = await readLogs(app);
    expect(before.map((log) => log.eventType)).toContain('master_broadcast');
    try {
      a.send(whisper);
      await a.waitFor(1);
      expect(a.frames).toEqual([
        {
          type: 'dice.rolled.private',
          requestId: REQUEST_ID,
          playerId: PLAYER_ID,
          playerName: 'Ana',
          characterId: CHARACTER_ID,
          skillId: SKILL_ID,
          attribute: 'perception',
          rolls: [10],
          result: 10,
          kind: 'best',
          skillBonus: 4,
          bExp: 2,
          total: 16,
        },
      ]);
      a.frames.shift();
      await Promise.all(clients.map(barrier));
      expect(messages.appendChat).not.toHaveBeenCalled();
      expect(messages.appendLog).not.toHaveBeenCalled();
      expect(combat.findState).not.toHaveBeenCalled();
      expect(await readLogs(app)).toEqual(before);
      const reconnect = await join(url, PLAYER_ID);
      clients.push(reconnect);
      expect(reconnect.frames.slice(0, 2)).toEqual([
        { type: 'chat.history', messages: [] },
        { type: 'session.test-snapshot', test: null },
      ]);
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('rolls without combat or access to public tests and persistence', async () => {
    const { a, clients, messages, combat, bus } = await buildWhisperRoom();
    vi.mocked(combat.findState).mockResolvedValue(null);
    const publish = vi.spyOn(bus, 'publish');
    try {
      a.send(whisper);
      await a.waitFor(1);
      expect(a.frames[0]?.type).toBe('dice.rolled.private');
      expect(messages.findTestById).not.toHaveBeenCalled();
      expect(messages.findLatestTest).not.toHaveBeenCalled();
      expect(messages.isTestClosed).not.toHaveBeenCalled();
      expect(messages.hasRolledTest).not.toHaveBeenCalled();
      expect(messages.listTestRollers).not.toHaveBeenCalled();
      expect(combat.findState).not.toHaveBeenCalled();
      expect(messages.appendChat).not.toHaveBeenCalled();
      expect(messages.appendLog).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('keeps forged fields, denied rolls and internal errors off other sockets', async () => {
    const { a, b, master, other, clients, reader, logger } =
      await buildWhisperRoom();
    async function denied(client: typeof a, code: string, extra: object = {}) {
      client.send({ ...whisper, ...extra });
      await client.waitFor(1);
      const response = client.frames.shift();
      expect(response).toEqual({
        type: 'error',
        error: { code, message: expect.any(String) },
        ...(code === 'VALIDATION' ? {} : { requestId: REQUEST_ID }),
      });
      await Promise.all(clients.map(barrier));
    }

    try {
      await denied(a, 'VALIDATION', { testId: TEST_ID });
      await denied(a, 'VALIDATION', { playerId: OTHER_PLAYER });
      await denied(a, 'VALIDATION', { skillBonus: 20 });
      expect(logger.warn).toHaveBeenCalledTimes(3);
      expect(logger.error).not.toHaveBeenCalled();
      await denied(other, 'FORBIDDEN');
      expect(reader.read).not.toHaveBeenCalled();
      await denied(master, 'FORBIDDEN');
      await denied(b, 'FORBIDDEN');
      reader.read.mockResolvedValueOnce(null);
      await denied(a, 'NOT_FOUND');
      expect(logger.warn).toHaveBeenCalledTimes(7);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          errorClass: 'FORBIDDEN',
          step: whisper.type,
        }),
        expect.any(String),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          errorClass: 'NOT_FOUND',
          step: whisper.type,
        }),
        expect.any(String),
      );
      expect(logger.error).not.toHaveBeenCalled();
      reader.read.mockRejectedValueOnce(new Error(SKILL_ID));
      await denied(a, 'INTERNAL');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ errorClass: 'Error', step: whisper.type }),
        expect.any(String),
      );
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain(SKILL_ID);
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('rejects a private roll before joining and never correlates a rate limit', async () => {
    const { url, messages, logger } = await buildJoinedApp();
    const client = collectFrames(`${url}?token=${PLAYER_ID}`);
    try {
      client.send(whisper);
      await client.waitFor(1);
      expect(client.frames[0]).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'FORBIDDEN' },
      });
      for (let i = 0; i < 19; i++) client.send({ type: 'ping' });
      client.send(whisper);
      await client.waitFor(21);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ errorClass: 'TOO_MANY_REQUESTS' }),
        expect.any(String),
      );
      expect(client.frames[20]).toEqual({
        type: 'error',
        error: { code: 'TOO_MANY_REQUESTS', message: expect.any(String) },
      });
      expect(messages.findSession).not.toHaveBeenCalled();
    } finally {
      client.close();
    }
  });

  it('revokes all tabs on leave-game during a private read', async () => {
    const { a, clients, reader, bus, logger } = await buildWhisperRoom();
    const pending = Promise.withResolvers<typeof whisperSnapshot>();
    reader.read.mockReturnValueOnce(pending.promise);
    const games = {
      findById: vi.fn().mockResolvedValue({ id: GAME_ID, masterId: MASTER_ID }),
      isMember: vi.fn().mockResolvedValue(true),
      removePlayer: vi.fn().mockResolvedValue(undefined),
    };
    try {
      a.send(whisper);
      await vi.waitFor(() => expect(reader.read).toHaveBeenCalledOnce());
      await new LeaveGameService(games, bus).execute(GAME_ID, PLAYER_ID);
      pending.resolve(whisperSnapshot);
      expect(bus.presence('session:' + SESSION_ID)).not.toContain(PLAYER_ID);
      await vi.waitFor(() =>
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ errorClass: 'RecipientMismatch' }),
          expect.any(String),
        ),
      );
      await Promise.all(clients.map(barrier));
    } finally {
      pending.resolve(whisperSnapshot);
      for (const client of clients) client.close();
    }
  });

  it.each([
    ['55P03', 'PostgresLockTimeoutError'],
    ['57014', 'PostgresStatementTimeoutError'],
    ['ECONNREFUSED', 'PostgresConnectionRefusedError'],
    [SKILL_ID, 'Error'],
  ])(
    'classifies PostgreSQL %s without leaking details',
    async (code, errorClass) => {
      const { a, clients, reader, logger } = await buildWhisperRoom();
      const cause = Object.assign(new Error(SKILL_ID), {
        code,
        query: SKILL_ID,
      });
      reader.read.mockRejectedValueOnce(
        code === '55P03' ? cause : new Error(SKILL_ID, { cause }),
      );
      try {
        a.send(whisper);
        await a.waitFor(1);
        expect(a.frames.shift()).toMatchObject({
          type: 'error',
          requestId: REQUEST_ID,
          error: { code: 'INTERNAL' },
        });
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ errorClass }),
          expect.any(String),
        );
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain(SKILL_ID);
        await Promise.all(clients.map(barrier));
      } finally {
        for (const client of clients) client.close();
      }
    },
  );

  it('drops a private roll when the connection leaves before delivery', async () => {
    const { a, clients, reader, bus, logger } = await buildWhisperRoom();
    const recipient = vi.spyOn(bus, 'hasRecipient');
    const pending = Promise.withResolvers<typeof whisperSnapshot>();
    reader.read.mockReturnValueOnce(pending.promise);
    try {
      a.send(whisper);
      await vi.waitFor(() => expect(reader.read).toHaveBeenCalledOnce());
      const [target] = recipient.mock.calls[0]!;
      bus.leave(target.room, target.socketId);
      pending.resolve(whisperSnapshot);
      await vi.waitFor(() =>
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ errorClass: 'RecipientMismatch' }),
          expect.any(String),
        ),
      );
      await Promise.all(clients.map(barrier));
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('times out at six seconds and drops the late result', async () => {
    const { a, clients, reader, logger } = await buildWhisperRoom();
    const pending = Promise.withResolvers<typeof whisperSnapshot>();
    const started = Promise.withResolvers<void>();
    reader.read.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      a.send(whisper);
      await started.promise;
      await vi.advanceTimersByTimeAsync(5999);
      expect(logger.error).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(logger.error).toHaveBeenCalledOnce();
      await a.waitFor(1);
      expect(a.frames.shift()).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'INTERNAL' },
      });
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ errorClass: 'PrivateRollTimeoutError' }),
        expect.any(String),
      );
      pending.resolve(whisperSnapshot);
      await vi.advanceTimersByTimeAsync(0);
      expect(reader.read).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      await Promise.all(clients.map(barrier));
    } finally {
      vi.useRealTimers();
      for (const client of clients) client.close();
    }
  });

  it('sends history, then the test snapshot, then the combat state on join', async () => {
    const { url, messages, combat } = await buildJoinedApp();
    vi.mocked(messages.findLatestTest).mockResolvedValue({
      testId: TEST_ID,
      skillId: 'skill-1',
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });
    vi.mocked(messages.listTestRollers).mockResolvedValue(['char-1']);
    vi.mocked(combat.findState).mockResolvedValue({
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [],
    });
    const client = collectFrames(`${url}?token=p1`);

    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);
    client.close();

    const types = client.frames.map((frame) => frame.type);
    expect(types.slice(0, 3)).toEqual([
      'chat.history',
      'session.test-snapshot',
      'session.combat',
    ]);
    expect(client.frames[1]).toMatchObject({
      test: { testId: TEST_ID, rolledCharacterIds: ['char-1'] },
    });
  });

  it('sends a null test snapshot and an inactive combat frame when nothing is open', async () => {
    const { url } = await buildJoinedApp();
    const client = collectFrames(`${url}?token=p1`);

    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);
    client.close();

    expect(client.frames[1]).toEqual({
      type: 'session.test-snapshot',
      test: null,
    });
    expect(client.frames[2]).toEqual({
      type: 'session.combat',
      active: false,
      turnIndex: 0,
      round: 1,
      entries: [],
    });
  });

  it('broadcasts the combat state then the flat turn notice to both clients', async () => {
    const { url, combat } = await buildJoinedApp();
    const entry = CombatantPayloadSchema.parse({
      combatantId: 'c-1',
      kind: 'character',
      refId: CHARACTER_ID,
      name: 'Bia',
      initiativeValue: 14,
      hasRolled: true,
    });
    const state = { active: true, turnIndex: 0, round: 2, entries: [entry] };
    vi.mocked(combat.advanceTurn).mockResolvedValue({
      state,
      advanced: true,
      recovered: [],
    });
    const master = collectFrames(`${url}?token=master-1`);
    const player = collectFrames(`${url}?token=p1`);
    try {
      master.send({ type: 'session.join', sessionId: SESSION_ID });
      player.send({ type: 'session.join', sessionId: SESSION_ID });
      await Promise.all([master.waitFor(3), player.waitFor(3)]);

      master.send({
        type: 'master.next-turn',
        sessionId: SESSION_ID,
        expectedTurnIndex: 0,
        expectedRound: 1,
      });
      const expected = [
        { type: 'session.combat', ...state },
        { type: 'session.turn', characterId: CHARACTER_ID, name: 'Bia' },
      ];
      await vi.waitFor(() => {
        expect(master.frames.slice(3)).toEqual(expected);
        expect(player.frames.slice(3)).toEqual(expected);
      });
    } finally {
      master.close();
      player.close();
    }
  });

  it('redacts monster vitals, afflictions and attributes for players on join and broadcast', async () => {
    const { url, combat } = await buildJoinedApp();
    const monster = CombatantPayloadSchema.parse({
      combatantId: 'c-mon',
      kind: 'monster',
      refId: MONSTER_ID,
      name: 'Brutamontes',
      initiativeValue: 11,
      hasRolled: true,
      currentHp: 40,
      maxHp: 50,
      currentEffort: 4,
      maxEffort: 10,
      afflictions: ['fobia'],
      cognition: 1,
      psyche: -2,
      instinct: 2,
      constitution: 4,
      motricity: 3,
      perception: 0,
    });
    const redactedMonster = {
      ...monster,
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
    const joinState = {
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [monster],
    };
    const nextState = { ...joinState, round: 2 };
    vi.mocked(combat.findState).mockResolvedValue(joinState);
    vi.mocked(combat.advanceTurn).mockResolvedValue({
      state: nextState,
      advanced: true,
      recovered: [],
    });
    const master = collectFrames(`${url}?token=master-1`);
    const player = collectFrames(`${url}?token=p1`);
    try {
      master.send({ type: 'session.join', sessionId: SESSION_ID });
      player.send({ type: 'session.join', sessionId: SESSION_ID });
      await Promise.all([master.waitFor(3), player.waitFor(3)]);

      expect(master.frames[2]).toEqual({
        type: 'session.combat',
        ...joinState,
      });
      expect(player.frames[2]).toEqual({
        type: 'session.combat',
        ...joinState,
        entries: [redactedMonster],
      });

      master.send({
        type: 'master.next-turn',
        sessionId: SESSION_ID,
        expectedTurnIndex: 0,
        expectedRound: 1,
      });
      await vi.waitFor(() => {
        expect(master.frames[3]).toEqual({
          type: 'session.combat',
          ...nextState,
        });
        expect(player.frames[3]).toEqual({
          type: 'session.combat',
          ...nextState,
          entries: [redactedMonster],
        });
      });
    } finally {
      master.close();
      player.close();
    }
  });

  it('logs disconnect cleanup errors instead of swallowing them', async () => {
    const { url, logger, services } = await buildJoinedApp();
    vi.spyOn(services.leave, 'execute').mockRejectedValueOnce(
      new TypeError('leave failed'),
    );
    const client = collectFrames(`${url}?token=p1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);
    client.close();

    await vi.waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          step: 'leave',
          sessionId: SESSION_ID,
          playerId: 'p1',
          errorClass: 'TypeError',
        }),
        'websocket disconnect cleanup failed',
      );
    });
  });

  it('dispatches master.close-test and broadcasts session.test-closed', async () => {
    const { url, messages } = await buildJoinedApp();
    vi.mocked(messages.findTestById).mockResolvedValue({
      testId: TEST_ID,
      skillId: 'skill-1',
      cd: 15,
      mode: 'open',
      targetCharacterId: null,
      targetName: null,
    });
    const client = collectFrames(`${url}?token=master-1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(2);

    client.send({
      type: 'master.close-test',
      sessionId: SESSION_ID,
      testId: TEST_ID,
    });
    await vi.waitFor(() => {
      const closed = client.frames.some(
        (frame) => frame.type === 'session.test-closed',
      );
      if (!closed) throw new Error('not closed yet');
    });
    client.close();

    expect(messages.appendLog).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'test_closed' }),
    );
  });

  it('dispatches master.add-monster and broadcasts the combat state', async () => {
    const { url, combatants, combat } = await buildJoinedApp();
    vi.mocked(combatants.findMonsterInGame).mockResolvedValue({
      id: MONSTER_ID,
      name: 'Goblin',
      attributes: {
        cognition: 2,
        psyche: -2,
        instinct: 0,
        constitution: 3,
        motricity: 1,
        perception: 0,
      },
      currentHp: 20,
      maxHp: 20,
      maxEffort: 10,
      afflictions: ['fobia'],
    });
    vi.mocked(combat.addCombatant).mockResolvedValue({
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [
        {
          combatantId: 'c-1',
          kind: 'monster',
          refId: MONSTER_ID,
          name: 'Goblin',
          initiativeValue: 7,
          hasRolled: true,
          currentHp: 20,
          maxHp: 20,
          currentEffort: 10,
          maxEffort: 10,
          afflictions: ['fobia'],
          cognition: 2,
          psyche: -2,
          instinct: 0,
          constitution: 3,
          motricity: 1,
          perception: 0,
        },
      ],
    });
    const client = collectFrames(`${url}?token=master-1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);
    vi.mocked(combat.findState).mockResolvedValue({
      active: true,
      turnIndex: 0,
      round: 1,
      entries: [],
    });

    client.send({
      type: 'master.add-monster',
      sessionId: SESSION_ID,
      monsterId: MONSTER_ID,
    });
    await vi.waitFor(() => {
      const broadcast = client.frames
        .slice(3)
        .some((frame) => frame.type === 'session.combat');
      if (!broadcast) throw new Error('not broadcast yet');
    });
    client.close();

    expect(combat.addCombatant).toHaveBeenCalledWith(
      SESSION_ID,
      expect.objectContaining({ kind: 'monster', refId: MONSTER_ID }),
      'master-1',
    );
  });

  it('dispatches character.hp-change and broadcasts the PS change', async () => {
    const { url, characters } = await buildJoinedApp();
    vi.mocked(characters.findById).mockResolvedValue({
      id: CHARACTER_ID,
      gameId: 'game-1',
      playerId: 'p1',
      name: 'Hero',
      currentHp: 10,
      maxHp: 30,
      currentEffort: 0,
      maxEffort: 20,
      bExp: 0,
      attributes: {
        cognition: 0,
        psyche: 0,
        instinct: 0,
        constitution: 0,
        motricity: 0,
        perception: 0,
      },
    });
    vi.mocked(characters.changeHp).mockResolvedValue({ oldHp: 10, newHp: 15 });
    const client = collectFrames(`${url}?token=master-1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);

    client.send({
      type: 'character.hp-change',
      sessionId: SESSION_ID,
      characterId: CHARACTER_ID,
      delta: 5,
    });
    await vi.waitFor(() => {
      if (!client.frames.some((f) => f.type === 'character.hp-changed')) {
        throw new Error('not broadcast yet');
      }
    });
    client.close();

    expect(characters.changeHp).toHaveBeenCalledWith(CHARACTER_ID, 5, {
      sessionId: SESSION_ID,
      playerId: 'master-1',
    });
    expect(
      client.frames.find((frame) => frame.type === 'character.hp-changed'),
    ).toEqual({
      type: 'character.hp-changed',
      characterId: CHARACTER_ID,
      oldHp: 10,
      newHp: 15,
    });
  });

  it('answers an error to the removed absolute frames', async () => {
    const { url, characters, combat } = await buildJoinedApp();
    const client = collectFrames(`${url}?token=master-1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);

    client.send({
      type: 'master.monster-vitals-update',
      sessionId: SESSION_ID,
      monsterId: MONSTER_ID,
      currentHp: 5,
    });
    await vi.waitFor(() => {
      if (!client.frames.some((f) => f.type === 'error')) {
        throw new Error('no error yet');
      }
    });
    client.close();

    expect(combat.changeInstanceHp).not.toHaveBeenCalled();
    expect(characters.changeHp).not.toHaveBeenCalled();
  });

  it('dispatches character.pe-change and broadcasts pe and hp changes', async () => {
    const { url, characters } = await buildJoinedApp();
    vi.mocked(characters.findById).mockResolvedValue({
      id: CHARACTER_ID,
      gameId: 'game-1',
      playerId: 'p1',
      name: 'Hero',
      currentHp: 30,
      maxHp: 40,
      currentEffort: 18,
      maxEffort: 20,
      bExp: 0,
      attributes: {
        cognition: 0,
        psyche: 0,
        instinct: 0,
        constitution: 0,
        motricity: 0,
        perception: 0,
      },
    });
    vi.mocked(characters.changeEffort).mockResolvedValue({
      oldEffort: 18,
      newEffort: 20,
      oldHp: 30,
      newHp: 27,
    });
    const client = collectFrames(`${url}?token=master-1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);

    client.send({
      type: 'character.pe-change',
      sessionId: SESSION_ID,
      characterId: CHARACTER_ID,
      delta: 5,
    });
    await vi.waitFor(() => {
      if (!client.frames.some((f) => f.type === 'character.hp-changed')) {
        throw new Error('not broadcast yet');
      }
    });
    client.close();

    expect(characters.changeEffort).toHaveBeenCalledWith(CHARACTER_ID, 5, {
      sessionId: SESSION_ID,
      playerId: 'master-1',
    });
    expect(
      client.frames.find((frame) => frame.type === 'character.pe-changed'),
    ).toEqual({
      type: 'character.pe-changed',
      characterId: CHARACTER_ID,
      oldPe: 18,
      newPe: 20,
    });
  });

  it('rejects a character.pe-change with delta 0 before any service runs', async () => {
    const { url, characters } = await buildJoinedApp();
    const client = collectFrames(`${url}?token=p1`);
    client.send({ type: 'session.join', sessionId: SESSION_ID });
    await client.waitFor(3);

    client.send({
      type: 'character.pe-change',
      sessionId: SESSION_ID,
      characterId: CHARACTER_ID,
      delta: 0,
    });
    await vi.waitFor(() => {
      if (!client.frames.some((f) => f.type === 'error')) {
        throw new Error('no error yet');
      }
    });
    client.close();

    expect(characters.changeEffort).not.toHaveBeenCalled();
  });
});

describe('chatGateway master.set-conditions', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  async function buildConditionsRoom() {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const app = Fastify();
    await app.register(websocketPlugin);
    const bus = new InMemoryMessageBus();
    const built = buildServices(bus);
    apps.push(app);
    await app.register(chatGateway, {
      services: built.services,
      bus,
      verifyWsToken: (token) => token,
      logger,
    });

    vi.mocked(built.messages.findSession).mockImplementation(async (id) => ({
      id,
      gameId: GAME_ID,
    }));
    vi.mocked(built.messages.listRecentChat).mockResolvedValue([]);
    vi.mocked(built.messages.findLatestTest).mockResolvedValue(null);
    vi.mocked(built.messages.isTestClosed).mockResolvedValue(false);
    vi.mocked(built.access.findById).mockResolvedValue({
      id: GAME_ID,
      masterId: MASTER_ID,
    });
    vi.mocked(built.access.isMember).mockResolvedValue(true);
    vi.mocked(built.combat.findState).mockResolvedValue(null);
    vi.mocked(built.characters.findById).mockResolvedValue({
      id: CHARACTER_ID,
      gameId: GAME_ID,
      playerId: PLAYER_ID,
      name: 'Ana',
      currentHp: 20,
      maxHp: 30,
      currentEffort: 2,
      maxEffort: 20,
      bExp: 1,
      attributes: {
        cognition: 1,
        psyche: 1,
        instinct: 1,
        constitution: 1,
        motricity: 1,
        perception: 1,
      },
    });
    const port = await listen(app);
    const url = `ws://127.0.0.1:${port}/ws`;

    async function join(token: string, sessionId = SESSION_ID) {
      const client = collectFrames(`${url}?token=${token}`);
      client.send({ type: 'session.join', sessionId });
      await client.waitFor(3);
      client.frames.length = 0;
      return client;
    }

    async function barrier(client: ReturnType<typeof collectFrames>) {
      client.send({ type: 'ping' });
      await vi.waitFor(() => expect(client.frames.at(-1)?.type).toBe('pong'));
      expect(client.frames).toEqual([{ type: 'pong' }]);
      client.frames.length = 0;
    }

    const [master, player, masterTab2, otherRoom] = await Promise.all([
      join(MASTER_ID),
      join(PLAYER_ID),
      join(MASTER_ID),
      join(PLAYER_ID, OTHER_SESSION),
    ]);
    vi.mocked(built.messages.appendChat).mockClear();
    vi.mocked(built.messages.appendLog).mockClear();
    const clients = [master, player, masterTab2, otherRoom];
    const frame = {
      type: 'master.set-conditions',
      sessionId: SESSION_ID,
      requestId: REQUEST_ID,
      characterId: CHARACTER_ID,
      expectedVersion: 3,
      conditions: ['envenenado', 'paralisado'],
    };

    return {
      ...built,
      logger,
      master,
      player,
      masterTab2,
      otherRoom,
      clients,
      frame,
      barrier,
      url,
    };
  }

  it('broadcasts character.conditions-changed to the room when changed is true', async () => {
    const {
      characters,
      messages,
      master,
      player,
      masterTab2,
      otherRoom,
      clients,
      frame,
      barrier,
    } = await buildConditionsRoom();
    vi.mocked(characters.setConditions).mockResolvedValue({
      status: 'ok',
      changed: true,
      characterId: CHARACTER_ID,
      conditions: ['paralisado', 'envenenado'],
      version: 4,
    });
    const expected = {
      type: 'character.conditions-changed',
      requestId: REQUEST_ID,
      characterId: CHARACTER_ID,
      version: 4,
      conditions: ['paralisado', 'envenenado'],
    };
    try {
      master.send(frame);
      await Promise.all([
        master.waitFor(1),
        player.waitFor(1),
        masterTab2.waitFor(1),
      ]);
      expect(master.frames.shift()).toEqual(expected);
      expect(player.frames.shift()).toEqual(expected);
      expect(masterTab2.frames.shift()).toEqual(expected);
      await barrier(otherRoom);
      expect(messages.appendChat).not.toHaveBeenCalled();
      expect(messages.appendLog).not.toHaveBeenCalled();
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('replies only to the requester when changed is false', async () => {
    const { characters, master, clients, frame, barrier } =
      await buildConditionsRoom();
    vi.mocked(characters.setConditions).mockResolvedValue({
      status: 'ok',
      changed: false,
      characterId: CHARACTER_ID,
      conditions: ['paralisado', 'envenenado'],
      version: 4,
    });
    try {
      master.send(frame);
      await master.waitFor(1);
      expect(master.frames.shift()).toEqual({
        type: 'character.conditions-changed',
        requestId: REQUEST_ID,
        characterId: CHARACTER_ID,
        version: 4,
        conditions: ['paralisado', 'envenenado'],
      });
      await Promise.all(clients.map(barrier));
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('echoes requestId and warns on CONFLICT, FORBIDDEN and NOT_FOUND', async () => {
    const { characters, master, player, clients, frame, logger, barrier } =
      await buildConditionsRoom();
    const requestId2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    try {
      vi.mocked(characters.setConditions).mockResolvedValueOnce({
        status: 'not-master',
      });
      player.send(frame);
      await player.waitFor(1);
      expect(player.frames.shift()).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'FORBIDDEN' },
      });

      vi.mocked(characters.setConditions).mockResolvedValueOnce({
        status: 'character-not-found',
      });
      master.send({ ...frame, requestId: requestId2 });
      await master.waitFor(1);
      expect(master.frames.shift()).toMatchObject({
        type: 'error',
        requestId: requestId2,
        error: { code: 'NOT_FOUND' },
      });

      vi.mocked(characters.setConditions).mockResolvedValueOnce({
        status: 'conflict',
      });
      master.send(frame);
      await master.waitFor(1);
      expect(master.frames.shift()).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'CONFLICT' },
      });

      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          step: 'master.set-conditions',
          errorClass: 'CONFLICT',
        }),
        expect.any(String),
      );
      await Promise.all(clients.map(barrier));
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('broadcasts once and returns CONFLICT on two parallel divergent writes', async () => {
    const { characters, master, player, masterTab2, clients, frame, barrier } =
      await buildConditionsRoom();
    const secondRequestId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    let first = true;
    vi.mocked(characters.setConditions).mockImplementation(async (input) => {
      if (first) {
        first = false;
        return {
          status: 'ok',
          changed: true,
          characterId: input.characterId,
          conditions: ['paralisado'],
          version: 4,
        };
      }
      return { status: 'conflict' };
    });
    try {
      master.send({ ...frame, conditions: ['paralisado'] });
      masterTab2.send({
        ...frame,
        requestId: secondRequestId,
        conditions: ['envenenado'],
      });
      await Promise.all([
        master.waitFor(1),
        player.waitFor(1),
        masterTab2.waitFor(2),
      ]);
      expect(player.frames.shift()).toEqual({
        type: 'character.conditions-changed',
        requestId: REQUEST_ID,
        characterId: CHARACTER_ID,
        version: 4,
        conditions: ['paralisado'],
      });
      expect(master.frames.shift()).toMatchObject({
        type: 'character.conditions-changed',
        requestId: REQUEST_ID,
      });
      expect(masterTab2.frames).toContainEqual(
        expect.objectContaining({
          type: 'error',
          requestId: secondRequestId,
          error: expect.objectContaining({ code: 'CONFLICT' }),
        }),
      );
      masterTab2.frames.length = 0;
      await Promise.all(clients.map(barrier));
    } finally {
      for (const client of clients) client.close();
    }
  });

  it('rejects master.set-conditions before joining the session room', async () => {
    const { url, characters, clients, frame } = await buildConditionsRoom();
    const outsider = collectFrames(`${url}?token=${MASTER_ID}`);
    try {
      outsider.send(frame);
      await outsider.waitFor(1);
      expect(outsider.frames[0]).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'FORBIDDEN' },
      });
      expect(characters.setConditions).not.toHaveBeenCalled();
    } finally {
      outsider.close();
      for (const client of clients) client.close();
    }
  });

  it('publishes character.conditions-changed to the room when a commit resolves after timeout', async () => {
    const {
      characters,
      master,
      player,
      masterTab2,
      otherRoom,
      clients,
      frame,
      logger,
      barrier,
    } = await buildConditionsRoom();
    const pending = Promise.withResolvers<{
      status: 'ok';
      changed: true;
      characterId: string;
      conditions: ('paralisado' | 'envenenado')[];
      version: number;
    }>();
    const started = Promise.withResolvers<void>();
    vi.mocked(characters.setConditions).mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      master.send(frame);
      await started.promise;
      await vi.advanceTimersByTimeAsync(6000);
      vi.useRealTimers();

      await master.waitFor(1);
      expect(master.frames.shift()).toMatchObject({
        type: 'error',
        requestId: REQUEST_ID,
        error: { code: 'INTERNAL' },
      });

      pending.resolve({
        status: 'ok',
        changed: true,
        characterId: CHARACTER_ID,
        conditions: ['paralisado', 'envenenado'],
        version: 4,
      });

      const expected = {
        type: 'character.conditions-changed',
        requestId: REQUEST_ID,
        characterId: CHARACTER_ID,
        version: 4,
        conditions: ['paralisado', 'envenenado'],
      };
      await Promise.all([
        master.waitFor(1),
        player.waitFor(1),
        masterTab2.waitFor(1),
      ]);
      expect(master.frames.shift()).toEqual(expected);
      expect(player.frames.shift()).toEqual(expected);
      expect(masterTab2.frames.shift()).toEqual(expected);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          step: 'master.set-conditions',
          errorClass: 'LateConditionsCommit',
          sessionId: SESSION_ID,
          playerId: MASTER_ID,
        }),
        expect.any(String),
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(
        'envenenado',
      );
      await barrier(otherRoom);
    } finally {
      vi.useRealTimers();
      for (const client of clients) client.close();
    }
  });
});

describe('chatGateway unexpected errors', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  async function buildApp(execute: () => Promise<never>) {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const app = Fastify();
    await app.register(websocketPlugin);
    const bus = new InMemoryMessageBus();
    const { services } = buildServices(bus);
    apps.push(app);
    await app.register(chatGateway, {
      services: {
        ...services,
        changeEffort: { execute },
      } as unknown as ChatServices,
      bus,
      verifyWsToken: (token) => token,
      logger,
    });
    const port = await listen(app);

    return { bus, logger, url: `ws://127.0.0.1:${port}/ws?token=p1` };
  }

  const peChange = {
    type: 'character.pe-change',
    sessionId: SESSION_ID,
    characterId: CHARACTER_ID,
    delta: 1,
  };

  it('does not send an uncorrelated domain error after disconnect', async () => {
    const pending = Promise.withResolvers<never>();
    const execute = vi.fn(() => pending.promise);
    const { bus, url, logger } = await buildApp(execute);
    const unregister = vi.spyOn(bus, 'unregister');
    const client = collectFrames(url);
    client.send(peChange);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    client.close();
    await vi.waitFor(() => expect(unregister).toHaveBeenCalledOnce());
    pending.reject(new ChatForbiddenError());
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a sanitized error with its context and answers INTERNAL', async () => {
    const boom = new Error('boom');
    const { logger, url } = await buildApp(() => Promise.reject(boom));
    const client = collectFrames(url);

    client.send(peChange);
    await client.waitFor(1);
    client.close();

    expect(logger.error).toHaveBeenCalledWith(
      {
        step: 'character.pe-change',
        sessionId: SESSION_ID,
        playerId: 'p1',
        errorClass: 'Error',
      },
      expect.any(String),
    );
    expect(client.frames[0]).toMatchObject({
      type: 'error',
      error: { code: 'INTERNAL' },
    });
  });
});
