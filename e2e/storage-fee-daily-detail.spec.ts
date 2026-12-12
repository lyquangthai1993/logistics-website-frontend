import { test, expect } from '@playwright/test';
import * as XLSX from 'xlsx';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';

test('stored order export keeps existing sheets and details storage fees by day', async ({ page }) => {
  await loginAs(page, USER_WAREHOUSE_HCM, BASE_URL);
  await page.goto(`${BASE_URL}/dashboard/warehouse/orders`, { waitUntil: 'domcontentloaded' });

  await page.getByTestId('warehouse-tab-inbound').click();
  await page.getByTestId('export-stored-orders-excel-btn').click();

  const dialog = page.getByRole('dialog', { name: 'Chọn khoảng thời gian tính phí lưu kho' });
  await expect(dialog).toBeVisible();
  const dateInputs = dialog.locator('input[type="date"]');
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  await expect(dateInputs.nth(1)).toHaveValue(today);
  await expect(dateInputs.nth(0)).toHaveAttribute('max', today);
  await expect(dateInputs.nth(1)).toHaveAttribute('max', today);

  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Xuất Excel' }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();

  const workbook = XLSX.readFile(downloadPath!);
  expect(workbook.SheetNames).toEqual(
    expect.arrayContaining([
      'Đơn Hàng Lưu Kho',
      'Slide 2 - CBM Theo Ngày',
      'Slide 3 - Khối & Tấn Theo Ngày',
      'Tạm tính phí lưu kho'
    ])
  );

  for (const sheetName of workbook.SheetNames) {
    const rows: unknown[][] = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1
    });
    expect(String(rows[0]?.[0])).toContain('Khoảng thời gian xuất:');
  }

  const feeRows: unknown[][] = XLSX.utils.sheet_to_json(
    workbook.Sheets['Tạm tính phí lưu kho'],
    { header: 1 }
  );
  expect(feeRows[0][0]).toContain('Khoảng thời gian xuất:');
  expect(feeRows[1]).toEqual([
    'HUB',
    'MÃ VẬN ĐƠN',
    'MÃ LÔ FIFO',
    'NGÀY NHẬP LÔ',
    'NGÀY TÍNH PHÍ',
    'SỐ NGÀY LƯU TÍNH ĐẾN NGÀY ĐÓ',
    'SỐ NGÀY MIỄN PHÍ',
    'SỐ NGÀY TÍNH PHÍ',
    'KHỐI LƯỢNG TÍNH PHÍ (KG)',
    'ĐƠN GIÁ (VND/TẤN/NGÀY)',
    'PHÍ CHÍNH XÁC TRƯỚC LÀM TRÒN (VND)',
    'TRẠNG THÁI / GHI CHÚ'
  ]);

  const detailRows = feeRows.slice(2).filter((row) => row[1]);
  for (let index = 1; index < detailRows.length; index += 1) {
    const previous = detailRows[index - 1];
    const current = detailRows[index];
    const codeComparison = String(previous[1]).localeCompare(String(current[1]), 'vi');
    expect(codeComparison).toBeLessThanOrEqual(0);
    if (codeComparison === 0)
      expect(String(previous[4]).localeCompare(String(current[4]))).toBeLessThanOrEqual(0);
  }
});
