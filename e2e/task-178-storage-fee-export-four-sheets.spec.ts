import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';
const TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(new Date());

test('Task 178: xuất lưu kho giữ ba sheet hiện có và thêm sheet phí', async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, USER_WAREHOUSE_HCM, BASE_URL);
  const ordersLoaded = page.waitForResponse((response) =>
    response.url().includes('/warehouse/orders?') && response.status() === 200
  );
  await page.goto(`${BASE_URL}/dashboard/warehouse/orders`, { waitUntil: 'domcontentloaded' });
  await ordersLoaded;
  await expect(page.getByTestId('warehouse-tab-inbound')).toBeVisible();
  await page.getByTestId('warehouse-tab-inbound').click();
  await expect(page.getByTestId('export-stored-orders-excel-btn')).toContainText('lưu kho');

  await page.getByTestId('export-stored-orders-excel-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Chọn khoảng thời gian tính phí lưu kho' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Khoảng ngày được tính bao gồm cả ngày bắt đầu và ngày kết thúc.');
  const fromDate = page.getByLabel('Từ ngày');
  const toDate = page.getByLabel('Đến ngày');
  await expect(fromDate).toHaveValue(/^\d{4}-\d{2}-01$/);
  await expect(toDate).toHaveValue(TODAY);
  await expect(dialog.getByRole('button', { name: 'Xuất Excel', exact: true })).toBeEnabled();
  const evidenceDir = path.resolve(process.cwd(), '../evidence/task-178-storage-fee-export');
  mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, 'local-date-range-popup.png') });

  const feeExportResponse = page.waitForResponse((response) =>
    response.url().includes('/warehouse/storage-fees/export')
  );
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Xuất Excel', exact: true }).click();
  const [download, feeResponse] = await Promise.all([downloadPromise, feeExportResponse]);
  expect([200, 409]).toContain(feeResponse.status());

  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const workbook = XLSX.readFile(downloadPath!);
  expect(workbook.SheetNames).toEqual([
    'Đơn Hàng Lưu Kho',
    'Slide 2 - CBM Theo Ngày',
    'Slide 3 - Khối & Tấn Theo Ngày',
    'Tạm tính phí lưu kho'
  ]);
  const feeSheetRows = XLSX.utils.sheet_to_json(workbook.Sheets['Tạm tính phí lưu kho'], {
    header: 1
  }) as unknown[][];
  expect(feeSheetRows[0]).toContain('TẠM TÍNH PHÍ (VND)');
});
