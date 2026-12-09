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
  await page.getByRole('button', { name: 'Xuất kho', exact: true }).click();
  await expect(page.getByText('Tạo Phiếu Xuất Kho')).toBeVisible();

  const firstRow = page.locator('table tbody tr').first();
  await firstRow.getByRole('button', { name: 'Thay đổi địa chỉ (Điều chuyển)' }).click();

  const destinationDialog = page.getByRole('dialog');
  await expect(destinationDialog.getByRole('heading', { name: 'Chọn Trạm Xe Bo' })).toBeVisible();
  await expect(destinationDialog.getByRole('button', { name: /Cấp 1 • Hub Chính/ })).toHaveCount(0);
  await expect(destinationDialog.getByRole('button', { name: /Cấp 2 • Trạm Xe Bo/ })).toBeVisible();
});
