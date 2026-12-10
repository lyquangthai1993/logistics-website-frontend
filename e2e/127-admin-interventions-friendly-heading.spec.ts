import { test, expect } from '@playwright/test';
import { loginAs, USER_ADMIN } from './helpers/auth';

test('Admin intervention details use friendly Vietnamese wording', async ({ page }) => {
  await loginAs(page, USER_ADMIN);
  await page.goto('/dashboard/admin/interventions');

  await expect(page.getByText('Thông tin chi tiết', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Chọn kết quả để xem thông tin và lịch sử thay đổi.', { exact: true })
  ).toBeVisible();
  await expect(page.getByText('Hồ sơ đối tượng', { exact: true })).toHaveCount(0);
});
