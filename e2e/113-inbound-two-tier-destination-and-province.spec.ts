import { test, expect } from '@playwright/test';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';
import path from 'node:path';

const evidenceDir =
  process.env.E2E_EVIDENCE_DIR ??
  path.resolve(__dirname, '../../feedbacks/feedback_12_26_task_1226');

test('hides stay-on-vehicle labels in the inbound trip list and detail', async ({ page }) => {
  await loginAs(page, USER_WAREHOUSE_HCM);
  await page.goto(
    '/dashboard/warehouse/inbound?fromDate=2026-12-15&toDate=2026-12-17&search=SD3525'
  );

  const tripButton = page.getByRole('button', { name: /^SD3525\b/ });
  const tripRow = page.getByRole('row').filter({ has: tripButton });
  await expect(tripRow).toBeVisible({ timeout: 15_000 });
  await expect(tripRow).toContainText('kiện');
  await expect(tripRow).not.toContainText('Lưu xe:');

  const modal = page.getByRole('dialog').filter({ hasText: 'SD3525' });
  for (const opening of [1, 2]) {
    await tripButton.click();
    await expect(modal.getByRole('columnheader', { name: 'Địa chỉ giao' })).toBeVisible();
    await expect(modal.getByRole('row').nth(1)).toBeVisible();
    await expect(modal.getByRole('button', { name: 'In tem', exact: true }).first()).toBeVisible();
    await expect(modal.getByText('Lưu xe (Không dỡ)', { exact: true })).toHaveCount(0);
    await expect(modal.getByText('Tiếp tục trên xe:', { exact: true })).toHaveCount(0);
    if (opening === 1) {
      await modal.getByRole('button', { name: 'Đóng', exact: true }).click();
      await expect(modal).toBeHidden();
    }
  }

  await page.screenshot({ path: path.join(evidenceDir, 'screenshot_01_verified.png') });
});
