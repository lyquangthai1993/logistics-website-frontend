import { expect, test } from '@playwright/test';

test('shows the build version on the environment badge across public pages', async ({
  page
}, testInfo) => {
  const expectedBadge = process.env.E2E_EXPECTED_APP_BADGE ?? 'DEV';
  const environment = expectedBadge.split('.')[0];
  const badge = page.getByTestId('app-environment-badge');

  await page.goto('/auth/sign-in', { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(expectedBadge);
  await expect(badge).toHaveAttribute('data-env-label', environment);
  await expect(badge).toHaveCSS('text-transform', 'none');
  await expect(page).toHaveTitle(new RegExp(`^\\[${environment}\\]`));
  await page.screenshot({ path: testInfo.outputPath('screenshot_app_version_badge_verified.png') });

  await page.getByRole('link', { name: /quên mật khẩu/i }).click();
  await expect(page).toHaveURL(/\/auth\/forgot-password$/);
  await expect(badge).toHaveText(expectedBadge);
});
