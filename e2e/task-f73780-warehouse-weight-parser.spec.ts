import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';
import { mapPastedColsToRow } from '../src/features/warehouse/components/warehouse-editable-grid';
import {
  AmbiguousLocalizedNumberError,
  parseDispatchSheet,
  parseLocalizedNumber,
} from '../src/features/warehouse/lib/dispatch-excel-converter';
import { loginAs, USER_WAREHOUSE_HCM, type LoginCredentials } from './helpers/auth';

const WEIGHT_E2E_USER: LoginCredentials = process.env.WEIGHT_E2E_USERNAME
  ? {
      username: process.env.WEIGHT_E2E_USERNAME,
      email: process.env.WEIGHT_E2E_EMAIL || 'e2e.weight.parser@example.invalid',
      password: process.env.WEIGHT_E2E_PASSWORD || '',
      role: 'WAREHOUSE_MANAGER',
      hubName: 'Task Hub A',
      expectedLandingPath: '/dashboard/warehouse/orders',
    }
  : USER_WAREHOUSE_HCM;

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

  test('keeps comma decimal when the detected batch locale is US but the kg integer part cannot be a group', () => {
    expect(
      parseLocalizedNumber('1955,415', { isWeightKg: true, isVietnameseLocale: false }),
    ).toBe(1955.415);
  });

  test('does not treat comma decimal kg as US thousands grouping in an otherwise-US TSV row', () => {
    const row = mapPastedColsToRow(
      ['WPR-TSV-1', 'Pickup', 'Goods', '1', '1955,415', '0', 'Delivery', 'TP.HCM'],
      '',
      false,
    );
    expect(row.totalWeight).toBe(1955.415);
  });

  test('accepts leading-separator decimal kg values without guessing a thousands group', () => {
    expect(parseLocalizedNumber('.415', { isWeightKg: true })).toBe(0.415);
    expect(parseLocalizedNumber(',415', { isWeightKg: true })).toBe(0.415);
  });

  test('preserves three decimal places in workbook rows and aggregate weight', () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Mã vận đơn', 'Địa chỉ nhận hàng', 'Tên hàng', 'Số kiện', 'Số kg', 'Số m³', 'Địa chỉ giao hàng', 'Tỉnh / TP'],
      ['WPR-BOOK-1', 'Pickup', 'Goods', 1, 1955.415, 0, 'Delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Điều hành');

    const parsed = parseDispatchSheet(workbook, 'Điều hành');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].totalWeight).toBe(1955.415);
    expect(parsed.totalWeight).toBe(1955.415);
  });

  test('keeps explicit locale rules and leaves non-weight parsing behavior intact', () => {
    expect(parseLocalizedNumber('1.955', { isWeightKg: true, isVietnameseLocale: true })).toBe(1955);
    expect(parseLocalizedNumber('1,955', { isWeightKg: true, isVietnameseLocale: false })).toBe(1955);
    expect(parseLocalizedNumber('1,955', { isWeightKg: true, isVietnameseLocale: true })).toBe(1.955);
    expect(parseLocalizedNumber('1,955')).toBe(1.955);
    expect(parseLocalizedNumber('1.955', { isVietnameseLocale: true })).toBe(1955);
    expect(parseLocalizedNumber('1955,415', { isVietnameseLocale: false })).toBe(1955415);
    expect(parseLocalizedNumber('1955.415', { isWeightKg: true, isVietnameseLocale: true })).toBe(1955.415);
  });
});

test.describe('warehouse weight correction end-to-end', () => {
  test.skip(process.env.RUN_WEIGHT_UI_E2E !== 'true', 'Requires the isolated local/Dev test environment');

  test('renders manual, TSV paste, and workbook values without saving an order', async ({ page }, testInfo) => {
    await loginAs(page, WEIGHT_E2E_USER);
    await page.goto('/dashboard/warehouse/inbound');
    await page.getByRole('button', { name: /Tạo đơn nhập mới/ }).click();

    const weightInput = page.getByTestId('input-weight-0');
    await weightInput.fill('1955.415');
    await expect(weightInput).toHaveValue('1955.415');

    const tsv = 'WPR-TSV-E2E\tPickup test\tGoods test\t1\t1955,415\t0\tDelivery test\tTP.HCM';
    await weightInput.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text', text);
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    }, tsv);
    await expect(page.getByTestId('input-weight-0')).toHaveValue('1955.415');

    await page.getByRole('button', { name: 'Import Excel' }).click();
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Mã vận đơn', 'Địa chỉ nhận hàng', 'Tên hàng', 'Số kiện', 'Số kg', 'Số m³', 'Địa chỉ giao hàng', 'Tỉnh / TP'],
      ['WPR-XLSX-E2E', 'Pickup test', 'Goods test', 1, 1955.415, 0, 'Delivery test', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Điều hành');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;
    await page.locator('input[type="file"]').last().setInputFiles({
      name: 'weight-parser-e2e.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: bytes,
    });
    await expect(page.getByText('WPR-XLSX-E2E')).toBeVisible();
    await expect(page.getByRole('cell', { name: '1.955,415' })).toBeVisible();
    await page.getByRole('button', { name: /Đưa 1 dòng vào bảng kê/ }).click();
    await expect(page.getByTestId('input-weight-0')).toHaveValue('1955.415');
    await page.screenshot({
      path: testInfo.outputPath('warehouse-weight-review-verified.png'),
      fullPage: true,
    });
  });

  test('rejects blank and boolean kg values at both authenticated inbound and outbound APIs', async ({ page, request }) => {
    await loginAs(page, WEIGHT_E2E_USER);
    const token = await page.evaluate(() => localStorage.getItem('access_token'));
    expect(token).toBeTruthy();
    const apiBase = (process.env.API_URL || 'http://localhost:4001/api/v1').replace(/\/$/, '');
    const headers = { Authorization: `Bearer ${token}` };

    for (const totalWeight of ['', true]) {
      const inbound = await request.post(`${apiBase}/warehouse/inbound/quick-create`, {
        headers,
        data: { licensePlate: 'TEST-WEIGHT', province: 'TP.HCM', totalWeight },
        timeout: 15_000,
      });
      expect(inbound.status()).toBe(422);
      expect(await inbound.text()).toContain('totalWeight');
    }

    for (const weightToExport of ['', true]) {
      const outbound = await request.post(`${apiBase}/warehouse/outbound/confirm`, {
        headers,
        data: { mode: 'CUSTOMER', items: [{ orderId: 1, province: 'TP.HCM', weightToExport }] },
        timeout: 15_000,
      });
      expect(outbound.status()).toBe(422);
      expect(await outbound.text()).toContain('weightToExport');
    }
  });
});
