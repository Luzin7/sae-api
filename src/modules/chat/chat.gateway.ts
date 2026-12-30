import { randomUUID } from 'node:crypto';
import { DomainError } from '@shared/errors/domain-error.js';
import type { FastifyInstance } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import {
  WS_HEARTBEAT_INTERVAL_MS,
  WS_MAX_FRAME_BYTES,
  WS_RATE_MAX_FRAMES,
  WS_RATE_WINDOW_MS,
} from '@infra/ws/config.js';
import type { InMemoryMessageBus } from './chat.bus.js';
import { chatRoom, INACTIVE_COMBAT_STATE } from './chat.entity.js';
import {
  ChatForbiddenError,
  PrivateRollTimeoutError,
  SetConditionsTimeoutError,
} from './chat.errors.js';
import type { RollPrivateDiceService } from './roll-private-dice/roll-private-dice.service.js';
import type { SetConditionsService } from './set-conditions/set-conditions.service.js';
import { type InboundFrame } from './chat.schemas.js';
import type { NotifierLogger } from './game-session-notifier/game-session-notifier.service.js';
import {
  parseFrame,
  rawByteLength,
  sendDomainError,
  sendError,
  sendEvent,
  sinkFor,
  toWireMessages,
} from './chat.transport.js';
import type { AddMonsterService } from './add-monster/add-monster.service.js';
import type { SetMonsterAfflictionsService } from './set-monster-afflictions/set-monster-afflictions.service.js';
import type { ChangeHpService } from './change-hp/change-hp.service.js';
import type { ChangeMonsterHpService } from './change-monster-hp/change-monster-hp.service.js';
import type { ChangeEffortService } from './change-effort/change-effort.service.js';
import type { ChangeMonsterEffortService } from './change-monster-effort/change-monster-effort.service.js';
import type { CloseTestService } from './close-test/close-test.service.js';
import type { ConnectService } from './connect/connect.service.js';
import type { DeclareTestService } from './declare-test/declare-test.service.js';
import type { EndCombatService } from './end-combat/end-combat.service.js';
import type { LeaveService } from './leave/leave.service.js';
import type { MasterBroadcastService } from './master-broadcast/master-broadcast.service.js';
import type { MonsterAttackService } from './monster-attack/monster-attack.service.js';
import type { NextTurnService } from './next-turn/next-turn.service.js';
import type { RollDiceService } from './roll-dice/roll-dice.service.js';
import type { RollInitiativeService } from './roll-initiative/roll-initiative.service.js';
import type { RollMonsterTestService } from './roll-monster-test/roll-monster-test.service.js';
import type { SendMessageService } from './send-message/send-message.service.js';
import type { StartCombatService } from './start-combat/start-combat.service.js';

export interface ChatServices {
  connect: ConnectService;
  sendMessage: SendMessageService;
  rollDice: RollDiceService;
  rollPrivateDice: RollPrivateDiceService;
  setConditions: SetConditionsService;
  changeHp: ChangeHpService;
  changeMonsterHp: ChangeMonsterHpService;
  setMonsterAfflictions: SetMonsterAfflictionsService;
  changeEffort: ChangeEffortService;
  changeMonsterEffort: ChangeMonsterEffortService;
  masterBroadcast: MasterBroadcastService;
  leave: LeaveService;
  startCombat: StartCombatService;
  rollInitiative: RollInitiativeService;
  nextTurn: NextTurnService;
  endCombat: EndCombatService;
  declareTest: DeclareTestService;
  closeTest: CloseTestService;
  rollMonsterTest: RollMonsterTestService;
  monsterAttack: MonsterAttackService;
  addMonster: AddMonsterService;
}

export interface ChatGatewayOptions {
  services: ChatServices;
  bus: InMemoryMessageBus;
  verifyWsToken: (token: string) => string | null;
  logger: NotifierLogger & Pick<FastifyInstance['log'], 'warn'>;
}

interface SocketState {
  playerId: string;
  socketId: string;
  alive: boolean;
  frameTimes: number[];
  rooms: Set<string>;
}

interface WsQuery {
  token?: string;
}

export default async function chatGateway(
  app: FastifyInstance,
  opts: ChatGatewayOptions,
) {
  app.get<{ Querystring: WsQuery }>(
    '/ws',
    {
      websocket: true,
      childLoggerFactory: (logger, bindings, options) =>
        logger.child(bindings, {
          ...options,
          serializers: { req: () => ({ method: 'GET', url: '/ws' }) },
        }),
    },
    (socket, request) => {
      const token = request.query.token;
      const playerId = token ? opts.verifyWsToken(token) : null;
      if (!playerId) {
        socket.close(4401, 'Unauthorized');
        return;
      }

      handleConnection(socket, playerId, opts);
    },
  );
}

function handleConnection(
  socket: WebSocket,
  playerId: string,
  opts: ChatGatewayOptions,
): void {
  const socketId = randomUUID();
  const state: SocketState = {
    playerId,
    socketId,
    alive: true,
    frameTimes: [],
    rooms: new Set<string>(),
  };

  opts.bus.register(
    socketId,
    playerId,
    sinkFor(socket, { logger: opts.logger, playerId }),
  );

  const heartbeat = setInterval(() => {
    if (!state.alive) {
      socket.terminate();
      return;
    }

    state.alive = false;
    socket.ping();
  }, WS_HEARTBEAT_INTERVAL_MS);

  socket.on('pong', () => {
    state.alive = true;
  });
  socket.on('message', (data) => {
    handleMessage(socket, state, data, opts).catch((error) => {
      opts.logger.error(
        {
          step: 'handleMessage',
          playerId: state.playerId,
          errorClass: failureClass(error),
        },
        'websocket message handler failed',
      );
    });
  });
  socket.on('close', () => {
    clearInterval(heartbeat);
    leaveAll(state, opts).catch((error) => {
      opts.logger.error(
        {
          step: 'leaveAll',
          playerId: state.playerId,
          errorClass: failureClass(error),
        },
        'websocket close handler failed',
      );
    });
  });
}

async function leaveAll(
  state: SocketState,
  opts: ChatGatewayOptions,
): Promise<void> {
  for (const sessionId of state.rooms) {
    try {
      await opts.services.leave.execute({
        playerId: state.playerId,
        socketId: state.socketId,
        sessionId,
      });
    } catch (error) {
      opts.logger.error(
        {
          step: 'leave',
          sessionId,
          playerId: state.playerId,
          errorClass: failureClass(error),
        },
        'websocket disconnect cleanup failed',
      );
    }
  }

  opts.bus.unregister(state.socketId);
}

async function handleMessage(
  socket: WebSocket,
  state: SocketState,
  data: RawData,
  opts: ChatGatewayOptions,
): Promise<void> {
  const receivedAt = performance.now();
  const context = { logger: opts.logger, playerId: state.playerId };
  function refuse(code: string, message: string) {
    opts.logger.warn(
      { step: 'receive', errorClass: code, playerId: state.playerId },
      'websocket frame rejected',
    );
    sendError(socket, { code, message }, context);
  }

  if (rawByteLength(data) > WS_MAX_FRAME_BYTES) {
    return refuse('VALIDATION', 'Frame maior que o permitido.');
  }

  if (!withinRateLimit(state)) {
    return refuse('TOO_MANY_REQUESTS', 'Muitas mensagens em pouco tempo.');
  }

  const frame = parseFrame(data);
  if (!frame) return refuse('VALIDATION', 'Frame inválido.');

  await dispatch({ socket, state, frame, opts, receivedAt });
}

interface Command {
  socket: WebSocket;
  state: SocketState;
  frame: InboundFrame;
  opts: ChatGatewayOptions;
  receivedAt: number;
}

async function dispatch({ socket, state, frame, opts, receivedAt }: Command) {
  const context = { logger: opts.logger, playerId: state.playerId };
  try {
    if (frame.type === 'ping') {
      sendEvent(socket, { type: 'pong' }, context);
      return;
    }

    if (frame.type === 'session.join') {
      const { history, openTest, combat } = await opts.services.connect.execute(
        {
          playerId: state.playerId,
          socketId: state.socketId,
          sessionId: frame.sessionId,
        },
      );
      state.rooms.add(frame.sessionId);
      sendEvent(
        socket,
        {
          type: 'chat.history',
          messages: toWireMessages(history),
        },
        context,
      );
      sendEvent(
        socket,
        { type: 'session.test-snapshot', test: openTest },
        context,
      );
      sendEvent(
        socket,
        {
          type: 'session.combat',
          ...(combat ?? INACTIVE_COMBAT_STATE),
        },
        context,
      );
      return;
    }

    if (frame.type === 'chat.send') {
      await opts.services.sendMessage.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        body: frame.body,
      });
      return;
    }

    if (frame.type === 'dice.roll.private') {
      await deliverPrivateRoll({ socket, state, frame, opts, receivedAt });
      return;
    }

    if (frame.type === 'master.set-conditions') {
      await deliverSetConditions({ socket, state, frame, opts, receivedAt });
      return;
    }

    if (frame.type === 'dice.roll') {
      await opts.services.rollDice.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        characterId: frame.characterId,
        skillId: frame.skillId,
        testId: frame.testId,
      });
      return;
    }

    if (frame.type === 'character.hp-change') {
      await opts.services.changeHp.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        characterId: frame.characterId,
        delta: frame.delta,
      });
      return;
    }

    if (frame.type === 'character.pe-change') {
      await opts.services.changeEffort.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        characterId: frame.characterId,
        delta: frame.delta,
      });
      return;
    }

    if (frame.type === 'master.broadcast') {
      await opts.services.masterBroadcast.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        text: frame.text,
      });
      return;
    }

    if (frame.type === 'master.start-combat') {
      await opts.services.startCombat.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
      });
      return;
    }

    if (frame.type === 'combat.roll-initiative') {
      await opts.services.rollInitiative.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        kind: frame.kind,
        refId: frame.refId,
      });
      return;
    }

    if (frame.type === 'master.next-turn') {
      await opts.services.nextTurn.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        expectedTurnIndex: frame.expectedTurnIndex,
        expectedRound: frame.expectedRound,
      });
      return;
    }

    if (frame.type === 'master.end-combat') {
      await opts.services.endCombat.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
      });
      return;
    }

    if (frame.type === 'master.declare-test') {
      await opts.services.declareTest.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        skillId: frame.skillId,
        grade: frame.grade,
        mode: frame.mode,
        targetCharacterId: frame.targetCharacterId ?? null,
      });
      return;
    }

    if (frame.type === 'master.close-test') {
      await opts.services.closeTest.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        testId: frame.testId,
      });
      return;
    }

    if (frame.type === 'master.roll-monster-test') {
      await opts.services.rollMonsterTest.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
        attribute: frame.attribute,
      });
      return;
    }

    if (frame.type === 'master.monster-hp-change') {
      await opts.services.changeMonsterHp.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
        delta: frame.delta,
      });
      return;
    }

    if (frame.type === 'master.monster-afflictions-update') {
      await opts.services.setMonsterAfflictions.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
        afflictions: frame.afflictions,
      });
      return;
    }

    if (frame.type === 'master.monster-pe-change') {
      await opts.services.changeMonsterEffort.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
        delta: frame.delta,
      });
      return;
    }

    if (frame.type === 'master.add-monster') {
      await opts.services.addMonster.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
      });
      return;
    }

    if (frame.type === 'master.monster-attack') {
      await opts.services.monsterAttack.execute({
        playerId: state.playerId,
        sessionId: frame.sessionId,
        monsterId: frame.monsterId,
        attribute: frame.attribute,
        targetCharacterId: frame.targetCharacterId,
        damage: frame.damage,
      });
    }
  } catch (error) {
    const requestId = 'requestId' in frame ? frame.requestId : undefined;
    if (error instanceof DomainError && !requestId) {
      if (socket.readyState !== socket.OPEN) return;
      sendDomainError(socket, error, context);
      return;
    }
    const level = commandErrorLevel(error);
    opts.logger[level](
      {
        step: frame.type,
        sessionId: 'sessionId' in frame ? frame.sessionId : undefined,
        playerId: state.playerId,
        errorClass: failureClass(error),
      },
      'websocket command failed',
    );
    if (socket.readyState !== socket.OPEN) return;
    sendDomainError(socket, error, { ...context, requestId });
  }
}

function commandErrorLevel(error: unknown): 'warn' | 'error' {
  if (
    error instanceof DomainError &&
    (error.code === 'FORBIDDEN' ||
      error.code === 'NOT_FOUND' ||
      error.code === 'CONFLICT')
  ) {
    return 'warn';
  }
  return 'error';
}

function databaseFailure(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error))
    return undefined;
  switch (error.code) {
    case '55P03':
      return 'PostgresLockTimeoutError';
    case '57014':
      return 'PostgresStatementTimeoutError';
    case '40P01':
      return 'PostgresDeadlockError';
    case '53300':
      return 'PostgresConnectionLimitError';
    case 'CONNECT_TIMEOUT':
      return 'PostgresConnectTimeoutError';
    case 'ECONNREFUSED':
      return 'PostgresConnectionRefusedError';
    default:
      return undefined;
  }
}

function failureClass(error: unknown): string {
  if (error instanceof PrivateRollTimeoutError)
    return 'PrivateRollTimeoutError';
  if (error instanceof SetConditionsTimeoutError)
    return 'SetConditionsTimeoutError';
  if (error instanceof DomainError) return error.code;
  const postgres =
    databaseFailure(error) ??
    databaseFailure(error instanceof Error ? error.cause : undefined);
  if (postgres) return postgres;
  if (error instanceof TypeError) return 'TypeError';
  return 'Error';
}

type PrivateCommand = Command & { frame: { type: 'dice.roll.private' } };

async function deliverPrivateRoll({
  socket,
  state,
  frame,
  opts,
  receivedAt,
}: PrivateCommand) {
  const { playerId, socketId } = state;
  const { sessionId, characterId, skillId, requestId } = frame;
  const room = chatRoom(sessionId);
  const target = {
    room,
    playerId,
    socketId,
    membership: opts.bus.membership(room, socketId),
  };
  if (!state.rooms.has(sessionId) || !opts.bus.hasRecipient(target))
    throw new ChatForbiddenError();

  const roll = await opts.services.rollPrivateDice.execute(
    {
      playerId,
      sessionId,
      characterId,
      skillId,
    },
    receivedAt,
  );
  if (socket.readyState !== socket.OPEN || !state.rooms.has(sessionId)) return;
  const delivered = opts.bus.publishToPlayer({
    ...target,
    event: { type: 'dice.rolled.private', requestId, roll },
  });
  if (!delivered)
    opts.logger.error(
      {
        step: 'deliver',
        errorClass: 'RecipientMismatch',
        playerId,
        type: frame.type,
      },
      'private delivery dropped',
    );
}

type SetConditionsCommand = Command & {
  frame: { type: 'master.set-conditions' };
};

async function deliverSetConditions({
  socket,
  state,
  frame,
  opts,
  receivedAt,
}: SetConditionsCommand) {
  const { playerId, socketId } = state;
  const { sessionId, requestId, characterId, expectedVersion, conditions } =
    frame;
  const room = chatRoom(sessionId);
  const target = {
    room,
    playerId,
    socketId,
    membership: opts.bus.membership(room, socketId),
  };
  if (!state.rooms.has(sessionId) || !opts.bus.hasRecipient(target)) {
    throw new ChatForbiddenError();
  }

  const result = await opts.services.setConditions.execute(
    {
      playerId,
      sessionId,
      characterId,
      expectedVersion,
      conditions,
    },
    {
      receivedAt,
      onLateCommit: (late) => {
        opts.logger.warn(
          {
            step: frame.type,
            sessionId,
            playerId,
            errorClass: 'LateConditionsCommit',
          },
          'late conditions commit published after timeout',
        );
        opts.bus.publish(room, {
          type: 'character.conditions-changed',
          requestId,
          characterId: late.characterId,
          version: late.version,
          conditions: late.conditions,
        });
      },
    },
  );
  const event = {
    type: 'character.conditions-changed' as const,
    requestId,
    characterId: result.characterId,
    version: result.version,
    conditions: result.conditions,
  };
  if (result.changed) {
    opts.bus.publish(room, event);
    return;
  }
  if (
    socket.readyState !== socket.OPEN ||
    !state.rooms.has(sessionId) ||
    !opts.bus.hasRecipient(target)
  ) {
    return;
  }
  sendEvent(socket, event, { logger: opts.logger, playerId });
}

function withinRateLimit(state: SocketState): boolean {
  const now = Date.now();
  const recent = state.frameTimes.filter((at) => now - at < WS_RATE_WINDOW_MS);
  state.frameTimes = recent;

  if (recent.length >= WS_RATE_MAX_FRAMES) return false;

  state.frameTimes.push(now);
  return true;
}
