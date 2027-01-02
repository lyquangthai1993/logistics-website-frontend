import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';
import { mapPastedColsToRow, parsePastedRows } from '../src/features/warehouse/components/warehouse-editable-grid';
import {
  AmbiguousLocalizedNumberError,
  detectVietnameseNumberLocale,
  parseDispatchSheet,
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

  test('keeps tied locale batches unresolved and excludes address cells from locale inference', () => {
    expect(detectVietnameseNumberLocale(['0,415', '0.415'])).toBeUndefined();
    const tied = parsePastedRows([
      ['WPR-VN-SIGNAL', 'Pickup', 'Goods', '1', '12,50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-US-SIGNAL', 'Pickup', 'Goods', '1', '12.50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-AMBIGUOUS', 'Pickup', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
    ]);
    expect(tied.rows).toEqual([]);
    expect(tied.errors.map((error) => error.line)).toEqual([3]);

    const addressOnly = parsePastedRows([
      ['WPR-ADDR-LOCALE', '123.45', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
    ]);
    expect(addressOnly.rows).toEqual([]);
    expect(addressOnly.errors.map((error) => error.line)).toEqual([1]);
  });

  test('keeps sub-kilogram decimals and zero-padded non-weight decimal values', () => {
    expect(parseLocalizedNumber('0.415', { isWeightKg: true, isVietnameseLocale: true })).toBe(0.415);
    expect(parseLocalizedNumber('0,415', { isWeightKg: true, isVietnameseLocale: false })).toBe(0.415);
    expect(parseLocalizedNumber('00,120', { isVietnameseLocale: false })).toBe(0.12);
    expect(parseLocalizedNumber('00.120', { isVietnameseLocale: true })).toBe(0.12);
    const pasted = mapPastedColsToRow(
      ['WPR-TSV-1', 'Pickup', 'Goods', '1', '1955,415', '00,120', 'Delivery', 'TP.HCM'],
      '',
      false,
    );
    expect(pasted.totalWeight).toBe(1955.415);
    expect(pasted.totalVolume).toBe(0.12);
  });

  test('preserves workbook row and aggregate kg precision', () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Mã đơn hàng', 'Địa chỉ nhận hàng', 'Tên hàng', 'Số kiện', 'Số kg', 'Số m³', 'Địa chỉ giao hàng', 'Tỉnh / TP'],
      ['WPR-BOOK-1', 'Pickup', 'Goods', 1, 1955.415, 0, 'Delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Điều hành');
    const parsed = parseDispatchSheet(workbook, 'Điều hành');
    expect(parsed.rows[0].totalWeight).toBe(1955.415);
    expect(parsed.totalWeight).toBe(1955.415);
  });
});
