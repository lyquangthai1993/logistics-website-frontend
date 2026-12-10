import { test, expect } from '@playwright/test';
import { loginAs, USER_ADMIN, USER_WAREHOUSE_HCM } from './helpers/auth';

test.describe('Super Admin edit queue access', () => {
  test('Super Admin does not see or access the edit queue', async ({ page }) => {
    await loginAs(page, USER_ADMIN);

    await expect(page.getByRole('link', { name: 'Hàng đợi chỉnh sửa' })).toHaveCount(0);
    await page.goto('/dashboard/admin/edit-queue');

    await expect(page).toHaveURL(/\/dashboard\/warehouse\/orders/);
    await expect(page.getByTestId('admin-edit-queue-mvp')).toHaveCount(0);
  });

  test('Warehouse Manager cannot see the Super Admin edit queue', async ({ page }) => {
    await loginAs(page, USER_WAREHOUSE_HCM);
    await page.goto('/dashboard/warehouse/orders?hubId=1');

    await expect(page.getByTestId('admin-edit-queue-mvp')).toHaveCount(0);
    await expect(page.locator('[data-testid^="btn-admin-edit-field-"]')).toHaveCount(0);
  });
});
