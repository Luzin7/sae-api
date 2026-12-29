import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { CONDITIONS, normalizeConditions } from './conditions.js';

describe('normalizeConditions', () => {
  it('returns an empty list for an empty input', () => {
    expect(normalizeConditions([])).toEqual([]);
  });

  it('orders valid conditions canonically', () => {
    expect(
      normalizeConditions(['envenenado', 'imobilizado', 'caído', 'paralisado']),
    ).toEqual([...CONDITIONS]);
    expect(normalizeConditions(['envenenado', 'caído'])).toEqual([
      'caído',
      'envenenado',
    ]);
  });

  it.each([
    { label: 'duplicates', value: ['caído', 'caído'] },
    {
      label: 'duplicate beyond max length',
      value: ['paralisado', 'caído', 'imobilizado', 'envenenado', 'caído'],
    },
    { label: 'unknown value', value: ['desconhecido'] },
    { label: 'unaccented caido', value: ['caido'] },
    { label: 'null column', value: null },
    { label: 'null element', value: [null] },
  ])('rejects $label', ({ value }) => {
    expect(() => normalizeConditions(value)).toThrow(ZodError);
  });
});
