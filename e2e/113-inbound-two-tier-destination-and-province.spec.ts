import { test, expect } from '@playwright/test';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';
import path from 'node:path';

const evidenceDir =
  process.env.E2E_EVIDENCE_DIR ??
  path.resolve(__dirname, '../../feedbacks/feedback_12_26_task_1226');

const trips = [
  {
    code: 'SD3525',
    fromDate: '2026-12-15',
    toDate: '2026-12-17',
    screenshot: 'screenshot_01_verified.png',
    openings: 2
  },
  {
    code: 'SD1',
    fromDate: '2026-10-16',
    toDate: '2026-10-17',
    screenshot: 'screenshot_02_unload_badges_hidden.png',
    openings: 1
  }
];

for (const { code, fromDate, toDate, screenshot, openings } of trips) {
  test(`hides unload and stay-on-vehicle labels on inbound trip ${code}`, async ({ page }) => {
    await loginAs(page, USER_WAREHOUSE_HCM);
    await page.goto(
      `/dashboard/warehouse/inbound?fromDate=${fromDate}&toDate=${toDate}&search=${code}`
    );

    const tripButton = page.getByRole('button', { name: new RegExp(`^${code}\\b`) });
    const tripRow = page.getByRole('row').filter({ has: tripButton });
    await expect(tripRow).toBeVisible({ timeout: 15_000 });
    await expect(tripRow).toContainText('kiện');
    await expect(tripRow).not.toContainText('Lưu xe:');

    const modal = page.getByRole('dialog').filter({ hasText: code });
    for (let opening = 1; opening <= openings; opening++) {
      await tripButton.click();
      await expect(modal.getByRole('columnheader', { name: 'Địa chỉ giao' })).toBeVisible();
      await expect(modal.getByRole('row').nth(1)).toBeVisible();
      await expect(
        modal.getByRole('button', { name: 'In tem', exact: true }).first()
      ).toBeVisible();
      await expect(modal.getByText('Lưu xe (Không dỡ)', { exact: true })).toHaveCount(0);
      await expect(modal.getByText(/Dỡ kho .*\(Luân chuyển\)/)).toHaveCount(0);
      await expect(modal.getByText('Tiếp tục trên xe:', { exact: true })).toHaveCount(0);
      if (opening < openings) {
        await modal.getByRole('button', { name: 'Đóng', exact: true }).click();
        await expect(modal).toBeHidden();
      }
    }

    await page.screenshot({
      path: path.join(evidenceDir, screenshot),
      animations: 'disabled',
      timeout: 10_000
    });

    if (code === 'SD3525') {
      await modal.getByRole('button', { name: 'Đóng', exact: true }).click();
      await expect(modal).toBeHidden();
      await tripRow.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
      await expect(modal.getByRole('button', { name: /Xác nhận nhập kho/ })).toBeVisible();
      await expect(modal.getByRole('row').nth(1)).toBeVisible();
      await expect(modal.getByText('Dỡ tại kho này:', { exact: true })).toHaveCount(0);
      await expect(modal.getByText('Tiếp tục trên xe:', { exact: true })).toHaveCount(0);
      await modal.screenshot({
        path: path.join(evidenceDir, 'screenshot_03_inbound_summary_hidden.png'),
        animations: 'disabled',
        timeout: 10_000
      });
    }
  });
}
