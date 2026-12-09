import { expect, test } from '@playwright/test';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';

test('outbound delivery-address selector offers both Hub levels', async ({ page }) => {
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';

  await loginAs(page, USER_WAREHOUSE_HCM);
  const tripsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/warehouse/outbound-trips') && response.status() === 200
  );
  await page.goto(`${baseUrl}/dashboard/warehouse/outbound`);
  await tripsResponse;
  await expect(page.getByRole('heading', { name: /Xuất kho/ })).toBeVisible();
  const level1HubsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/hubs/active?level=1') && response.status() === 200
  );
  const level2HubsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/hubs/active?level=2') && response.status() === 200
  );
  await page.getByRole('button', { name: 'Xuất kho', exact: true }).click();
  await expect(page.getByText('Tạo Phiếu Xuất Kho')).toBeVisible();
  const level1HubsPayload = await (await level1HubsResponse).json();
  const level1Hubs = Array.isArray(level1HubsPayload) ? level1HubsPayload : level1HubsPayload?.data;
  const level2HubsPayload = await (await level2HubsResponse).json();
  const level2Hubs = Array.isArray(level2HubsPayload) ? level2HubsPayload : level2HubsPayload?.data;
  expect(Array.isArray(level1Hubs) ? level1Hubs.length : 0).toBeGreaterThan(0);
  expect(level1Hubs.every((hub: { level: number }) => hub.level === 1)).toBe(true);
  expect(Array.isArray(level2Hubs) ? level2Hubs.length : 0).toBeGreaterThan(0);
  expect(level2Hubs.every((hub: { level: number }) => hub.level === 2)).toBe(true);

  const firstRow = page.locator('table tbody tr').first();
  await firstRow.getByRole('button', { name: 'Thay đổi địa chỉ (Điều chuyển)' }).click();

  const destinationDialog = page.getByRole('dialog');
  await expect(
    destinationDialog.getByRole('heading', { name: /Chọn Đích Xuất Kho/ })
  ).toBeVisible();
  await expect(destinationDialog.getByRole('button', { name: /Cấp 1 • Hub Chính/ })).toBeVisible();
  await expect(destinationDialog.getByRole('button', { name: /Cấp 2 • Trạm Xe Bo/ })).toBeVisible();
  const hub1Options = destinationDialog
    .locator('[role="button"]')
    .filter({ hasText: level1Hubs[0].code });
  await expect(hub1Options.first()).toBeVisible();
  expect(await hub1Options.count()).toBeGreaterThan(0);
  const xeBoOptions = destinationDialog.locator('[role="button"]').filter({ hasText: /XB-/ });
  await expect(xeBoOptions.first()).toBeVisible();
  expect(await xeBoOptions.count()).toBeGreaterThan(0);

  const evidencePath = process.env.OUTBOUND_EVIDENCE_PATH;
  if (evidencePath) await destinationDialog.screenshot({ path: evidencePath });
});
