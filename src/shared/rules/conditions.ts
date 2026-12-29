import { z } from 'zod';

export const CONDITIONS = [
  'paralisado',
  'caído',
  'imobilizado',
  'envenenado',
] as const;

export type Condition = (typeof CONDITIONS)[number];

export const ConditionsSchema = z
  .array(z.enum(CONDITIONS))
  .max(CONDITIONS.length)
  .refine((values) => new Set(values).size === values.length);

export function normalizeConditions(input: unknown): Condition[] {
  const values = ConditionsSchema.parse(input);
  return CONDITIONS.filter((condition) => values.includes(condition));
}
