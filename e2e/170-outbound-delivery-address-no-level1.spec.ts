import { expect, test } from '@playwright/test';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';

test('outbound delivery-address selector offers Xe Bo destinations without Level 1 hubs', async ({
  page
}) => {
  const baseUrl = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';

  await loginAs(page, USER_WAREHOUSE_HCM);
  const tripsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/warehouse/outbound-trips') && response.status() === 200
  );
  await page.goto(`${baseUrl}/dashboard/warehouse/outbound`);
  await tripsResponse;
  await expect(page.getByRole('heading', { name: /Xuất kho/ })).toBeVisible();
  const level2HubsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/hubs/active?level=2') && response.status() === 200
  );
  await page.getByRole('button', { name: 'Xuất kho', exact: true }).click();
  await expect(page.getByText('Tạo Phiếu Xuất Kho')).toBeVisible();
  const level2HubsPayload = await (await level2HubsResponse).json();
  const level2Hubs = Array.isArray(level2HubsPayload) ? level2HubsPayload : level2HubsPayload?.data;
  expect(Array.isArray(level2Hubs) ? level2Hubs.length : 0).toBeGreaterThan(0);
  expect(level2Hubs.every((hub: { level: number }) => hub.level === 2)).toBe(true);

  const firstRow = page.locator('table tbody tr').first();
  await firstRow.getByRole('button', { name: 'Thay đổi địa chỉ (Điều chuyển)' }).click();

  const destinationDialog = page.getByRole('dialog');
  await expect(destinationDialog.getByRole('heading', { name: 'Chọn Trạm Xe Bo' })).toBeVisible();
  await expect(destinationDialog.getByRole('button', { name: /Cấp 1 • Hub Chính/ })).toHaveCount(0);
  await expect(destinationDialog.getByRole('button', { name: /Cấp 2 • Trạm Xe Bo/ })).toBeVisible();
  const xeBoOptions = destinationDialog.locator('[role="button"]').filter({ hasText: /XB-/ });
  await expect(xeBoOptions.first()).toBeVisible();
  expect(await xeBoOptions.count()).toBeGreaterThan(0);

  const evidencePath = process.env.OUTBOUND_EVIDENCE_PATH;
  if (evidencePath) await destinationDialog.screenshot({ path: evidencePath });
});
