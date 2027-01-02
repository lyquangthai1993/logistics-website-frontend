import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import {
  mapPastedColsToRow,
  parsePastedRows,
} from '../src/features/warehouse/components/warehouse-editable-grid';
import {
  AmbiguousLocalizedNumberError,
  detectVietnameseNumberLocale,
  isDispatchExcelWorkbook,
  parseDispatchSheet,
  parseLocalizedNumber,
  generateClipboardTsv,
} from '../src/features/warehouse/lib/dispatch-excel-converter';
import { formatWeight } from '../src/lib/format';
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
    expect(parseLocalizedNumber('0.415', { isWeightKg: true, isVietnameseLocale: true })).toBe(0.415);
    expect(parseLocalizedNumber('0,415', { isWeightKg: true, isVietnameseLocale: false })).toBe(0.415);
  });

  test('preserves three decimal places in workbook rows and aggregate weight', () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Mã đơn hàng', 'Địa chỉ nhận hàng', 'Tên hàng', 'Số kiện', 'Số kg', 'Số m³', 'Địa chỉ giao hàng', 'Tỉnh / TP'],
      ['WPR-BOOK-1', 'Pickup', 'Goods', 1, 1955.415, 0, 'Delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Điều hành');

    const parsed = parseDispatchSheet(workbook, 'Điều hành');
    expect(isDispatchExcelWorkbook(workbook)).toBe(true);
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

  test('parses 3-decimal volume text as a decimal even when the batch locale differs', () => {
    const vietnameseBatch = mapPastedColsToRow(
      ['WPR-VOLUME-VN', 'Pickup', 'Goods', '1', '256,12', '1.410', 'Delivery', 'TP.HCM'],
      '',
      true,
    );
    const unresolvedBatch = mapPastedColsToRow(
      ['WPR-VOLUME-UNRESOLVED', 'Pickup', 'Goods', '1', '0,415', '1,120', 'Delivery', 'TP.HCM'],
      '',
      undefined,
    );

    expect(vietnameseBatch.totalWeight).toBe(256.12);
    expect(vietnameseBatch.totalVolume).toBe(1.41);
    expect(unresolvedBatch.totalWeight).toBe(0.415);
    expect(unresolvedBatch.totalVolume).toBe(1.12);
  });

  test('round-trips generated TSV volume above one thousand in a US-locale batch', () => {
    const tsv = generateClipboardTsv(
      [
        {
          stt: 1,
          orderCode: 'WPR-VOLUME-LARGE',
          pickupAddress: 'Pickup',
          goodsDescription: 'Goods',
          totalQuantity: 1,
          totalWeight: 256.12,
          totalVolume: 1000.415,
          deliveryAddress: 'Delivery',
          province: 'TP.HCM',
          accompanyingDocs: '',
          notes: '',
        },
      ],
      true,
    );
    const pasted = parsePastedRows([
      ...tsv
        .split('\n')
        .slice(1)
        .map((line) => line.split('\t')),
      ['WPR-US-LOCALE-SIGNAL', 'Pickup', 'Goods', '1', '256.12', '0', 'Delivery', 'TP.HCM'],
    ]);

    expect(pasted.errors).toEqual([]);
    expect(pasted.rows[0].totalWeight).toBe(256.12);
    expect(pasted.rows[0].totalVolume).toBe(1000.415);
  });

  test('parses dispatch workbook 0,415 kg and 1,120 m3 without inflating volume', () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [
        'M\u00e3 \u0111\u01a1n h\u00e0ng',
        '\u0110\u1ecba ch\u1ec9 nh\u1eadn h\u00e0ng',
        'T\u00ean h\u00e0ng',
        'S\u1ed1 ki\u1ec7n',
        'S\u1ed1 kg',
        'S\u1ed1 m\u00b3',
        '\u0110\u1ecba ch\u1ec9 giao h\u00e0ng',
        'T\u1ec9nh / TP',
      ],
      ['WPR-DISPATCH-VOLUME', 'Pickup', 'Goods', 1, '0,415', '1,120', 'Delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'WeightVolume');

    const parsed = parseDispatchSheet(workbook, 'WeightVolume');

    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].totalWeight).toBe(0.415);
    expect(parsed.rows[0].totalVolume).toBe(1.12);
  });

  test('does not infer US when a pasted batch has no locale signal', () => {
    expect(detectVietnameseNumberLocale(['1,955', '1', '0'])).toBeUndefined();
    expect(detectVietnameseNumberLocale(['4,59', '4.59'])).toBeUndefined();
    expect(() =>
      mapPastedColsToRow(
        ['WPR-AMB-1', 'Pickup', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
        '',
        detectVietnameseNumberLocale(['1,955', '1', '0']),
      ),
    ).toThrow(AmbiguousLocalizedNumberError);
    const batch = parsePastedRows([
      ['WPR-OK', 'Pickup', 'Goods', '1', '1955.415', '0', 'Delivery', 'TP.HCM'],
      ['WPR-AMB', 'Pickup', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
    ]);
    expect(batch.rows).toEqual([]);
    expect(batch.errors.map((error) => error.line)).toEqual([2]);
  });

  test('keeps a tied batch locale unresolved and reports the ambiguous kg row', () => {
    const batch = parsePastedRows([
      ['WPR-VN-SIGNAL', 'Pickup', 'Goods', '1', '12,50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-US-SIGNAL', 'Pickup', 'Goods', '1', '12.50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-AMBIGUOUS', 'Pickup', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
    ]);
    expect(batch.rows).toEqual([]);
    expect(batch.errors.map((error) => error.line)).toEqual([3]);
    expect(detectVietnameseNumberLocale(['0,415', '0.415'])).toBeUndefined();
  });

  test('keeps the kg locale unresolved when only non-numeric address cells suggest a locale', () => {
    const batch = parsePastedRows([
      ['WPR-ADDR-LOCALE', '123.45', 'Goods', '1', '1,955', '0', 'Delivery', 'TP.HCM'],
    ]);
    expect(batch.rows).toEqual([]);
    expect(batch.errors.map((error) => error.line)).toEqual([1]);
  });

  test('does not infer locale from non-numeric text beside ambiguous kg and volume cells', () => {
    expect(detectVietnameseNumberLocale(['1,955', 'n/a, est.'])).toBeUndefined();
    const batch = parsePastedRows([
      ['WPR-INVALID-SIGNAL', 'Pickup', 'Goods', '1', '1,955', 'n/a, est.', 'Delivery', 'TP.HCM'],
    ]);
    expect(batch.rows).toEqual([]);
    expect(batch.errors.map((error) => error.line)).toEqual([1]);
  });

  test('round-trips copied sub-1000 three-decimal weights through TSV without guessing', () => {
    const tsv = generateClipboardTsv(
      [
        {
          stt: 1,
          orderCode: 'WPR-CLIP-ROUNDTRIP',
          pickupAddress: 'Pickup',
          goodsDescription: 'Goods',
          totalQuantity: 1,
          totalWeight: 255.415,
          totalVolume: 1.415,
          deliveryAddress: 'Delivery',
          province: 'TP.HCM',
          accompanyingDocs: '',
          notes: '',
        },
      ],
      false,
    );
    const pasted = parsePastedRows([tsv.split('\t')]);
    expect(pasted.errors).toEqual([]);
    expect(pasted.rows[0].totalWeight).toBe(255.415);
    expect(pasted.rows[0].totalVolume).toBe(1.415);
  });

  test('uses explicit US or Vietnamese grouping for zero-padded non-weight columns', () => {
    expect(parseLocalizedNumber('00,120', { isVietnameseLocale: false })).toBe(0.12);
    expect(parseLocalizedNumber('00.120', { isVietnameseLocale: true })).toBe(0.12);

    const usRows = parsePastedRows([
      ['WPR-US-1', 'Pickup', 'Goods', '1', '12.50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-US-2', 'Pickup', 'Goods', '1,955', '4.25', '00,120', 'Delivery', 'TP.HCM'],
    ]);
    expect(usRows.rows[1].totalQuantity).toBe(1955);
    expect(usRows.rows[1].totalVolume).toBe(0.12);

    const vnRows = parsePastedRows([
      ['WPR-VN-1', 'Pickup', 'Goods', '1', '12,50', '0', 'Delivery', 'TP.HCM'],
      ['WPR-VN-2', 'Pickup', 'Goods', '1.955', '4,25', '00.120', 'Delivery', 'TP.HCM'],
    ]);
    expect(vnRows.rows[1].totalQuantity).toBe(1955);
    expect(vnRows.rows[1].totalVolume).toBe(0.12);
  });

  test('formats weights to the precision retained by import and storage', () => {
    expect(formatWeight(1955.415)).toBe('1.955,415');
    expect(formatWeight(1955.415 + 0.1)).toBe('1.955,515');
    expect(formatWeight(0.1 + 0.2)).toBe('0,3');
  });
});

test.describe('warehouse weight correction end-to-end', () => {
  test.skip(process.env.RUN_WEIGHT_UI_E2E !== 'true', 'Requires the isolated local/Dev test environment');

  test('imports an actual dispatch workbook through the converter and saves a tagged test draft', async ({ page, request }, testInfo) => {
    await loginAs(page, WEIGHT_E2E_USER);
    await page.goto('/dashboard/warehouse/excel-converter');

    const orderCode = `WPR-27F2-${Date.now()}`.toUpperCase();
    const secondOrderCode = `${orderCode}-SECOND`;
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Mã đơn hàng', 'Địa chỉ nhận hàng', 'Tên hàng', 'Số kiện', 'Số kg', 'Số m³', 'Địa chỉ giao hàng', 'Tỉnh / TP'],
      [orderCode, 'Test pickup', 'Test goods', 1, '0,415', '1,120', 'Test delivery', 'TP.HCM'],
      [secondOrderCode, 'Test pickup', 'Test goods', 1, 1955.1, 0.415, 'Test delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Dispatch E2E');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;

    await page.locator('input[type="file"]').first().setInputFiles({
      name: `${orderCode}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: bytes,
    });
    await expect(page.getByText(orderCode)).toBeVisible();
    await expect(page.getByText(/1\.955,515 kg/)).toBeVisible();
    const importedRow = page.locator('tbody tr').first();
    await expect(importedRow.locator('input').nth(4)).toHaveValue('0.415');
    await expect(importedRow.locator('input').nth(5)).toHaveValue('1.12');
    await page.screenshot({ path: testInfo.outputPath('dispatch-workbook-weight-summary.png'), fullPage: true });

    await page.getByRole('button', { name: 'Chuyển thẳng sang Nhập kho' }).click();
    await page.waitForURL(/\/dashboard\/warehouse\/inbound\?from=converter/);
    await expect(page.getByTestId('input-weight-0')).toHaveValue('0.415');
    await expect(page.getByTestId('input-volume-0')).toHaveValue('1.12');
    await page.getByPlaceholder('VD: 29C-123.45').fill(`WPR-TEST-${Date.now()}`);

    const saveResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().includes('/warehouse/inbound/batch-create'),
      { timeout: 20_000 },
    );
    await page.getByRole('button', { name: 'Lưu nháp' }).click();
    const saveResponse = await saveResponsePromise;
    expect(saveResponse.ok()).toBeTruthy();
    const savedPayload = saveResponse.request().postDataJSON();
    expect(savedPayload.items).toHaveLength(2);
    expect(savedPayload.items[0].orderCode).toBe(orderCode);
    expect(savedPayload.items[0].totalWeight).toBe(0.415);
    expect(savedPayload.items[0].totalVolume).toBe(1.12);
    const savedData = await saveResponse.json();
    const savedCount = savedData.count ?? savedData.data?.count;
    expect(savedCount).toBe(2);
    const apiBase = (process.env.API_URL || 'http://localhost:4001/api/v1').replace(/\/$/, '');
    const token = await page.evaluate(() => localStorage.getItem('access_token'));
    expect(token).toBeTruthy();
    const orderReadback = await request.get(`${apiBase}/orders/${encodeURIComponent(orderCode)}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15_000,
    });
    expect(orderReadback.status()).toBe(200);
    const readbackJson = await orderReadback.json();
    const persistedOrder = readbackJson.data?.data ?? readbackJson.data ?? readbackJson;
    expect(persistedOrder.orderCode).toBe(orderCode);
    expect(Number(persistedOrder.totalWeight)).toBe(0.415);
    expect(Number(persistedOrder.totalVolume)).toBe(1.12);
    const evidencePath = testInfo.outputPath('dispatch-workbook-save-evidence.json');
    await writeFile(
      evidencePath,
      JSON.stringify(
        {
          orderCode,
          request: {
            itemCount: savedPayload.items.length,
            totalWeight: savedPayload.items[0].totalWeight,
            totalVolume: savedPayload.items[0].totalVolume,
          },
          response: {
            status: saveResponse.status(),
            count: savedCount,
            tripCode: savedData.tripCode ?? savedData.data?.tripCode,
            readbackStatus: orderReadback.status(),
            readbackTotalWeight: Number(persistedOrder.totalWeight),
            readbackTotalVolume: Number(persistedOrder.totalVolume),
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    await testInfo.attach('dispatch-workbook-save-evidence.json', {
      path: evidencePath,
      contentType: 'application/json',
    });
  });

  test('renders manual, TSV paste, and workbook values without saving an order', async ({ page }, testInfo) => {
    await loginAs(page, WEIGHT_E2E_USER);
    await page.goto('/dashboard/warehouse/inbound');
    await page.getByRole('button', { name: /Tạo đơn nhập mới/ }).click();

    const weightInput = page.getByTestId('input-weight-0');
    await weightInput.fill('12.5');
    await expect(weightInput).toHaveValue('12.5');

    await weightInput.evaluate((element) => {
      const data = new DataTransfer();
      data.setData('text', '0.415');
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    });
    await expect(weightInput).toHaveValue('0.415');
    await weightInput.fill('12.5');

    const volumeInput = page.getByTestId('input-volume-0');
    await volumeInput.evaluate((element) => {
      const data = new DataTransfer();
      data.setData('text', '1.410');
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    });
    await expect(volumeInput).toHaveValue('1.41');

    const tsv = 'WPR-TSV-E2E\tPickup test\tGoods test\t1\t256,12\t1.410\tDelivery test\tTP.HCM';
    await weightInput.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text', text);
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    }, tsv);
    await expect(page.getByTestId('input-weight-0')).toHaveValue('256.12');
    await expect(page.getByTestId('input-volume-0')).toHaveValue('1.41');

    await weightInput.fill('88.8');
    const ambiguousTsv = 'WPR-AMB-E2E\t123.45\tGoods test\t1\t1,955\tn/a, est.\tDelivery test\tTP.HCM';
    await weightInput.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text', text);
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    }, ambiguousTsv);
    await expect(page.getByText(/Không thể dán dòng 1/).first()).toBeVisible();
    await expect(weightInput).toHaveValue('88.8');

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          readText: async () =>
            'WPR-CLIPBOARD-E2E\tPickup test\tGoods test\t1\t256,12\t1.410\tDelivery test\tTP.HCM',
        },
      });
    });
    await expect(page.getByText(/Không thể dán dòng 1/)).toBeHidden({ timeout: 8_000 });
    await page.locator('button').filter({ hasText: /D.*t.*Excel/ }).click();
    await expect(page.getByTestId('input-weight-1')).toHaveValue('256.12');
    await expect(page.getByTestId('input-volume-1')).toHaveValue('1.41');

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          readText: async () =>
            'WPR-AMB-CLIPBOARD-E2E\tPickup test\tGoods test\t1\t1,955\tn/a, est.\tDelivery test\tTP.HCM',
        },
      });
    });
    await page.locator('button').filter({ hasText: /D.*t.*Excel/ }).click();
    await expect(page.getByText(/Không thể dán dòng 1/)).toBeVisible();
    await expect(page.getByTestId('input-weight-1')).toHaveValue('256.12');
    await expect(page.getByTestId('input-weight-2')).toHaveCount(0);

    const roundTripTsv = generateClipboardTsv(
      [
        {
          stt: 1,
          orderCode: 'WPR-CLIP-ROUNDTRIP',
          pickupAddress: 'Pickup test',
          goodsDescription: 'Goods test',
          totalQuantity: 1,
          totalWeight: 255.415,
          totalVolume: 1.415,
          deliveryAddress: 'Delivery test',
          province: 'TP.HCM',
          accompanyingDocs: '',
          notes: '',
        },
      ],
      false,
    );
    await weightInput.evaluate((element, text) => {
      const data = new DataTransfer();
      data.setData('text', text);
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
    }, roundTripTsv);
    await expect(page.getByTestId('input-weight-2')).toHaveValue('255.415');

    await page.evaluate((text) => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: async () => text },
      });
    }, roundTripTsv);
    await page.locator('button').filter({ hasText: /D.*t.*Excel/ }).click();
    await expect(page.getByTestId('input-weight-3')).toHaveValue('255.415');

    await page.getByRole('button', { name: 'Import Excel' }).click();
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Order Code', 'Pickup Address', 'Goods', 'Quantity', 'Weight kg', 'Volume m3', 'Delivery Address', 'Province'],
      ['WPR-XLSX-E2E', 'Pickup test', 'Goods test', 1, '0,415', '1,120', 'Delivery test', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Điều hành');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;
    await page.locator('input[type="file"]').last().setInputFiles({
      name: 'weight-parser-e2e.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: bytes,
    });
    await expect(page.getByText('WPR-XLSX-E2E')).toBeVisible();
    await expect(page.getByRole('cell', { name: '0,415' })).toBeVisible();
    await page.getByRole('button', { name: /Đưa 1 dòng vào bảng kê/ }).click();
    await expect(page.getByTestId('input-weight-4')).toHaveValue('0.415');
    await expect(page.getByTestId('input-volume-4')).toHaveValue('1.12');
    await page.screenshot({
      path: testInfo.outputPath('warehouse-weight-review-verified.png'),
      animations: 'disabled',
    });
  });

  test('imports a regular XLSX with comma weight and volume decimals', async ({ page }, testInfo) => {
    await loginAs(page, WEIGHT_E2E_USER);
    await page.goto('/dashboard/warehouse/inbound');
    await page.getByRole('button', { name: /Tạo đơn nhập mới/ }).click();
    await page.getByRole('button', { name: 'Import Excel' }).click();

    const orderCode = `WPR-REGULAR-XLSX-${Date.now()}`.toUpperCase();
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Order Code', 'Pickup Address', 'Goods', 'Quantity', 'Weight kg', 'Volume m3', 'Delivery Address', 'Province'],
      [orderCode, 'Test pickup', 'Test goods', 1, '0,415', '1,120', 'Test delivery', 'TP.HCM'],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Orders');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;

    await page.locator('input[type="file"]').last().setInputFiles({
      name: 'regular-weight-volume-e2e.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: bytes,
    });
    await expect(page.getByText(orderCode)).toBeVisible();
    await page.getByRole('button', { name: /Đưa 1 dòng vào bảng kê/ }).click();

    await expect(page.getByTestId('input-weight-0')).toHaveValue('0.415');
    await expect(page.getByTestId('input-volume-0')).toHaveValue('1.12');
    await page.screenshot({
      path: testInfo.outputPath('regular-xlsx-weight-volume-verified.png'),
      animations: 'disabled',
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
