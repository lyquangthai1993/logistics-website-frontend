import { expect, test } from '@playwright/test';
import {
  AmbiguousLocalizedNumberError,
  parseLocalizedNumber,
} from '../src/features/warehouse/lib/dispatch-excel-converter';

test.describe('warehouse kg clipboard number parsing', () => {
  test('preserves decimal kg in dot and comma notation, including grouped Vietnamese notation', () => {
    expect(parseLocalizedNumber('1955.415', { isWeightKg: true })).toBe(1955.415);
    expect(parseLocalizedNumber('1955,415', { isWeightKg: true })).toBe(1955.415);
    expect(parseLocalizedNumber('1955.410', { isWeightKg: true })).toBe(1955.41);
    expect(parseLocalizedNumber('1955,410', { isWeightKg: true })).toBe(1955.41);
    expect(parseLocalizedNumber('1.955,415', { isWeightKg: true })).toBe(1955.415);
    expect(parseLocalizedNumber('1,955.415', { isWeightKg: true })).toBe(1955.415);
  });

  test('rejects ambiguous three-digit grouping when locale is unknown', () => {
    expect(() => parseLocalizedNumber('1.955', { isWeightKg: true })).toThrow(
      AmbiguousLocalizedNumberError,
    );
    expect(() => parseLocalizedNumber('1,955', { isWeightKg: true })).toThrow(
      AmbiguousLocalizedNumberError,
    );
    expect(() => parseLocalizedNumber('1.440', { isWeightKg: true })).toThrow(
      AmbiguousLocalizedNumberError,
    );
    expect(() => parseLocalizedNumber('1,440', { isWeightKg: true })).toThrow(
      AmbiguousLocalizedNumberError,
    );
  });

  test('keeps explicit locale rules and leaves non-weight parsing behavior intact', () => {
    expect(parseLocalizedNumber('1.955', { isWeightKg: true, isVietnameseLocale: true })).toBe(1955);
    expect(parseLocalizedNumber('1,955', { isWeightKg: true, isVietnameseLocale: false })).toBe(1955);
    expect(parseLocalizedNumber('1,955', { isWeightKg: true, isVietnameseLocale: true })).toBe(1.955);
    expect(parseLocalizedNumber('1,955')).toBe(1.955);
    expect(parseLocalizedNumber('1.955', { isVietnameseLocale: true })).toBe(1955);
  });
});
