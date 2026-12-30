import { z } from 'zod';
import {
  decodeLogCursor,
  type LogQuery,
  SESSION_EVENT_TYPES,
} from './session.entity.js';

export const GameParamsSchema = z.object({
  gameId: z.string().uuid(),
});

export const SessionLogParamsSchema = z.object({
  gameId: z.string().uuid(),
  sessionId: z.string().uuid(),
});

const SessionEventTypeSchema = z.enum(SESSION_EVENT_TYPES);

const EventTypesQuerySchema = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => {
    const items = Array.isArray(value) ? value : [value];
    const parts = items
      .flatMap((entry) => entry.split(','))
      .map((entry) => entry.trim());

    return [...new Set(parts)];
  })
  .pipe(z.array(SessionEventTypeSchema).min(1));

export const ListLogsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    cursor: z.string().min(1).optional(),
    eventTypes: EventTypesQuerySchema.optional(),
  })
  .transform((query, ctx): LogQuery => {
    if (query.cursor && query.offset > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cursor'],
        message: 'Não combine cursor e offset.',
      });
      return z.NEVER;
    }

    const result: LogQuery = {
      limit: query.limit,
      offset: query.offset,
    };
    if (query.cursor) {
      const decoded = decodeLogCursor(query.cursor);
      if (decoded === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cursor'],
          message: 'Cursor inválido.',
        });
        return z.NEVER;
      }
      result.cursor = decoded;
    }
    if (query.eventTypes) result.eventTypes = query.eventTypes;

    return result;
  });

export type GameParams = z.infer<typeof GameParamsSchema>;
export type SessionLogParams = z.infer<typeof SessionLogParamsSchema>;
export type ListLogsQuery = z.infer<typeof ListLogsQuerySchema>;
