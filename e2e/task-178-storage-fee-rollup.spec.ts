import { test, expect } from '@playwright/test';
import { clearSession, loginAs, USER_ADMIN, USER_WAREHOUSE_DAD } from './helpers/auth';
const base = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';
const api = process.env.API_URL || 'http://localhost:4001/api/v1';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

test('storage fee rollup report includes a live inbound lot', async ({ page }) => {
  test.setTimeout(90000);
  const code = `E2EROLL${Date.now()}`;
  let adminToken = '', orderId = 0, tripCode = '';
  try {
    await loginAs(page, USER_WAREHOUSE_DAD, base);
    const warehouseToken = await page.evaluate(() => localStorage.getItem('access_token') || '');
    const created = await page.request.post(`${api}/warehouse/inbound/quick-create`, { headers: { Authorization: `Bearer ${warehouseToken}` }, data: { orderCode: code, goodsDescription: 'E2E storage fee rollup', totalQuantity: 1, totalWeight: 1000, totalVolume: 1, province: 'Đà Nẵng', licensePlate: '43A-12345', pickupAddress: 'Đà Nẵng', deliveryAddress: 'Đà Nẵng', initialStatus: 'INBOUND' } });
    expect(created.status(), await created.text()).toBe(201);
    const order = (await created.json()).data;
    orderId = Number(order.id); tripCode = order.currentTripCode ?? order.trips?.[0]?.tripCode ?? '';
    await clearSession(page); await loginAs(page, USER_ADMIN, base);
    adminToken = await page.evaluate(() => localStorage.getItem('access_token') || '');
    const url = `${api}/warehouse/storage-fees/report?hubId=2&fromDate=${today}&toDate=${today}`;
    const request = () => page.request.get(url, { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 30000 });
    const first = await request(); expect(first.status(), await first.text()).toBe(200);
    const firstData = (await first.json()).data;
    expect(firstData.dataMode).toBe('DAILY_ROLLUP_WITH_LIVE_TODAY');
    expect(firstData.rows.find((row: any) => row.orderCode === code)).toMatchObject({ receivedWeightKg: '1000', remainingWeightKg: '1000', selectedStoredDays: 1 });
    const second = await request(); expect(second.status()).toBe(200);
    const secondData = (await second.json()).data;
    expect(secondData.rows).toEqual(firstData.rows);
    await page.goto(`${base}/dashboard/warehouse/storage-fees`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Báo cáo phí lưu kho' })).toBeVisible();
    await page.getByLabel('Hub', { exact: true }).selectOption('2');
    await expect(page.locator('tbody tr').filter({ hasText: code })).toBeVisible({ timeout: 30000 });
  } finally {
    if (adminToken && tripCode) {
      const rollback = await page.request.post(`${api}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`, { headers: { Authorization: `Bearer ${adminToken}` }, data: { reason: 'Clean up E2E rollup' } });
      expect(rollback.ok(), await rollback.text()).toBeTruthy();
    }
    if (adminToken && orderId) {
      const removal = await page.request.delete(`${api}/orders/${orderId}`, { headers: { Authorization: `Bearer ${adminToken}` } });
      expect(removal.ok(), await removal.text()).toBeTruthy();
    }
  }
});
