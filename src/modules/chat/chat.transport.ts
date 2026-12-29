import type { RawData, WebSocket } from 'ws';
import { ZodError } from 'zod';
import type { NotifierLogger } from './game-session-notifier/game-session-notifier.service.js';
import { DomainError } from '@shared/errors/domain-error.js';
import type { ChatMessage, RealtimeEvent } from './chat.entity.js';
import {
  type ChatMessageWire,
  type InboundFrame,
  InboundFrameSchema,
  type OutboundEvent,
  OutboundEventSchema,
} from './chat.schemas.js';

/** Frame parsing + outbound encoding. Pure transport helpers, no business rules. */
export function parseFrame(data: RawData): InboundFrame | null {
  const text = rawToText(data);
  if (text === null) return null;

  const json = parseJson(text);
  if (json === null) return null;

  const result = InboundFrameSchema.safeParse(json);
  if (!result.success) return null;

  return result.data;
}

export function rawByteLength(data: RawData): number {
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;

  return data.reduce((total, chunk) => total + chunk.byteLength, 0);
}

interface DeliveryContext {
  logger: NotifierLogger;
  playerId: string;
}

export function sendEvent(
  socket: WebSocket,
  event: OutboundEvent,
  context?: DeliveryContext,
): void {
  function report(step: string, errorClass: string) {
    context?.logger.error(
      { step, errorClass, type: event.type, playerId: context.playerId },
      'websocket delivery failed',
    );
  }

  const result = OutboundEventSchema.safeParse(event);
  if (!result.success) {
    report('serialize', 'ValidationError');
    if (event.type === 'dice.rolled.private') {
      sendError(
        socket,
        {
          code: 'INTERNAL',
          message: 'Erro interno do servidor.',
          requestId: event.requestId,
        },
        context,
      );
    }
    return;
  }

  try {
    socket.send(JSON.stringify(result.data), (error) => {
      if (error) report('send', 'SocketError');
    });
  } catch {
    report('send', 'SocketError');
  }
}

interface FrameError {
  code: string;
  message: string;
  requestId?: string;
}

export function sendError(
  socket: WebSocket,
  { code, message, requestId }: FrameError,
  context?: DeliveryContext,
): void {
  sendEvent(
    socket,
    { type: 'error', requestId, error: { code, message } },
    context,
  );
}

export function sendDomainError(
  socket: WebSocket,
  error: unknown,
  context: DeliveryContext & { requestId?: string },
): void {
  if (error instanceof DomainError) {
    const { code, message } = error;
    const requestId = code === 'VALIDATION' ? undefined : context.requestId;
    sendError(socket, { code, message, requestId }, context);
    return;
  }

  if (error instanceof ZodError && !context.requestId) {
    sendError(
      socket,
      { code: 'VALIDATION', message: 'Dados inválidos.' },
      context,
    );
    return;
  }

  sendError(
    socket,
    {
      code: 'INTERNAL',
      message: 'Erro interno do servidor.',
      requestId: context.requestId,
    },
    context,
  );
}

export function sinkFor(
  socket: WebSocket,
  context?: DeliveryContext,
): (event: RealtimeEvent) => void {
  return (event) => sendEvent(socket, toOutbound(event), context);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function rawToText(data: RawData): string | null {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');

  return null;
}

function toWireMessage(message: ChatMessage): ChatMessageWire {
  return {
    id: message.id,
    sessionId: message.sessionId,
    playerId: message.playerId,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    authorRole: message.authorRole,
  };
}

function toOutbound(event: RealtimeEvent): OutboundEvent {
  if (event.type === 'chat.message') {
    return { type: 'chat.message', message: toWireMessage(event.message) };
  }

  if (event.type === 'dice.rolled.private') {
    return { ...event.roll, type: event.type, requestId: event.requestId };
  }

  if (event.type === 'dice.rolled') {
    return { type: 'dice.rolled', ...event.roll };
  }

  if (event.type === 'session.combat') {
    return { type: 'session.combat', ...event.state };
  }

  if (event.type === 'session.test-declared') {
    return { type: 'session.test-declared', ...event.test };
  }

  return event;
}

export function toWireMessages(messages: ChatMessage[]): ChatMessageWire[] {
  return messages.map(toWireMessage);
}
