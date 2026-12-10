import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { USER_ADMIN, USER_WAREHOUSE_HCM } from './helpers/auth';

const orderCode = 'E2E-SADMIN-UI-20261210-F1';
const tripCode = 'E2E-SADMIN-TRIP-20261210-F1';
const transactionCode = 'E2E-SADMIN-TX-SOFT-20261210-F1';
const relatedTransactionCode = 'E2E-SADMIN-TX-20261210-F1';
const apiBase = process.env.API_URL ?? 'http://127.0.0.1:4012';

async function findRecord(page: import('@playwright/test').Page, type: string, code: string) {
  await page.getByRole('button', { name: type, exact: true }).click();
  await page.getByLabel('Mã hoặc thông tin nhận diện').fill(code);
  await page.getByRole('button', { name: 'Tìm', exact: true }).click();
  const result = page.getByRole('button', { name: new RegExp(code) });
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.getByText(code, { exact: true }).first()).toBeVisible();
}

async function loginAdmin(page: import('@playwright/test').Page) {
  await page.goto('/auth/sign-in');
  await page.locator('input[name="email"]:not([disabled])').fill(USER_ADMIN.username!);
  await page.locator('input[name="password"]').fill(USER_ADMIN.password);
  await page.locator('button[type="submit"]').click();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 40_000 }).toMatch(/\/dashboard\//);
  await page.goto('/dashboard/admin/interventions');
  await expect(page.getByTestId('admin-interventions-page')).toBeVisible();
}

async function previewAndApply(page: import('@playwright/test').Page, reason: string) {
  const dialog = page.getByRole('dialog');
  const reasonInput = dialog.getByLabel('Lý do');
  await expect(reasonInput).toHaveAttribute('aria-required', 'true');
  await expect(reasonInput.locator('xpath=..').locator('span.text-destructive')).toBeVisible();
  const preview = dialog.getByRole('button', { name: 'Xem trước thay đổi' });
  await expect(preview).toBeDisabled();
  await reasonInput.fill(reason);
  await expect(preview).toBeEnabled();
  await preview.click();
  await expect(dialog.getByText('Xem trước theo dữ liệu hiện tại.')).toBeVisible();
  await expect(dialog.getByText('Trước', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Sau', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Xác nhận thao tác' }).click();
  await expect(dialog).toBeHidden({ timeout: 35_000 });
}

test('SUPER_ADMIN can inspect and audit one order, trip and inventory transaction', async ({ page }) => {
  page.on('request', (request) => {
    if (request.url().includes('/admin/interventions/orders/') && request.url().endsWith('/fields')) {
      console.log(`[intervention PATCH started] ${request.method()} ${request.url()}`);
    }
  });
  page.on('response', (response) => {
    if (response.url().includes('/admin/interventions/orders/') && response.url().endsWith('/fields')) {
      console.log(`[intervention PATCH response] ${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (request.url().includes('/admin/interventions/orders/') && request.url().endsWith('/fields')) {
      console.log(`[intervention PATCH failed] ${request.failure()?.errorText ?? 'unknown'} ${request.url()}`);
    }
  });
  await loginAdmin(page);
  await expect(page.getByText('Nhập mã hoặc từ khóa để tìm một đối tượng.')).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', await page.evaluate(() => innerWidth));

  // Order: inspect related operation history, edit with conditional Hub requirement, audit snapshots.
  await findRecord(page, 'Đơn hàng', orderCode);
  await page.getByRole('button', { name: 'Tiến trình & tồn kho' }).click();
  await expect(page.getByText(tripCode)).toBeVisible();
  await expect(page.getByText(relatedTransactionCode)).toBeVisible();
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa thông tin' }).click();
  const orderDialog = page.getByRole('dialog');
  const reasonLabel = orderDialog.getByText('Lý do');
  await expect(reasonLabel.locator('..').locator('span.text-destructive')).toBeVisible();
  const quantityInput = orderDialog.getByLabel('Số kiện');
  const currentQuantity = Number(await quantityInput.inputValue());
  await quantityInput.fill(String(currentQuantity > 1 ? currentQuantity - 1 : currentQuantity + 1));
  const hubLabel = orderDialog.getByText('Kho ghi nhận điều chỉnh');
  await expect(hubLabel.locator('..').locator('span.text-destructive')).toBeVisible();
  const hubSelect = hubLabel.locator('..').getByRole('combobox');
  await expect(hubSelect).toHaveAttribute('aria-required', 'true');
  await hubSelect.click();
  await page.getByRole('option').first().click();
  await previewAndApply(page, 'Điều chỉnh kiểm thử UI');
  await expect(page.getByRole('button', { name: /Lịch sử can thiệp/ })).toBeVisible();
  await page.getByRole('button', { name: /Lịch sử can thiệp/ }).click();
  await expect(page.getByText('Cập nhật dữ liệu').first()).toBeVisible();
  await page.getByRole('button', { name: 'Trước / sau' }).first().click();
  await expect(page.getByText('Dữ liệu trước').first()).toBeVisible();
  await expect(page.getByText('Dữ liệu sau').first()).toBeVisible();

  // Narrow desktop breakpoint: no page-level horizontal overflow; tables may scroll internally.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', await page.evaluate(() => innerWidth));
});

test('status transitions and trip/inventory edits, soft delete, restore and audit work', async ({ page }) => {
  await loginAdmin(page);

  await findRecord(page, 'Đơn hàng', orderCode);
  const evidenceDir = resolve(process.cwd(), '..', 'feedbacks', 'feedback_12_09_task_171_superadmin_order_api');
  mkdirSync(evidenceDir, { recursive: true });
  await page.getByTestId('admin-interventions-page').screenshot({ path: resolve(evidenceDir, 'superadmin-interventions-synthetic.png') });
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Đặt trạng thái cưỡng bức' }).click();
  const resetOrder = page.getByRole('dialog');
  await resetOrder.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Lưu nháp' }).click();
  await previewAndApply(page, 'Đặt lại trạng thái kiểm thử');
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Chuyển trạng thái', exact: true }).click();
  const transitionDialog = page.getByRole('dialog');
  const transitionSelect = transitionDialog.getByRole('combobox');
  await expect(transitionDialog.getByText('Trạng thái cần áp dụng').locator('..').locator('span.text-destructive')).toBeVisible();
  await transitionSelect.click();
  await page.getByRole('option', { name: 'Chờ phân xe' }).click();
  await previewAndApply(page, 'Chuyển trạng thái kiểm thử');
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Đặt trạng thái cưỡng bức' }).click();
  const orderForce = page.getByRole('dialog');
  await orderForce.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Lưu nháp' }).click();
  await previewAndApply(page, 'Đặt trạng thái kiểm thử');

  await findRecord(page, 'Dòng chuyến', tripCode);
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa dòng chuyến' }).click();
  await page.getByRole('dialog').getByLabel('Tài xế').fill('Synthetic Driver Updated');
  await previewAndApply(page, 'Cập nhật chuyến tổng hợp');
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Đặt trạng thái cưỡng bức' }).click();
  const tripForce = page.getByRole('dialog');
  await tripForce.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Hoàn tất' }).click();
  await previewAndApply(page, 'Đặt trạng thái chuyến');

  await findRecord(page, 'Giao dịch tồn kho', transactionCode);
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa giao dịch' }).click();
  await page.getByRole('dialog').getByLabel('Điểm đến').fill('Synthetic Destination Updated');
  await previewAndApply(page, 'Cập nhật giao dịch tổng hợp');
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Xóa mềm' }).click();
  await previewAndApply(page, 'Xóa mềm kiểm thử');
  await expect(page.getByText('Đã xóa mềm').first()).toBeVisible();
  await page.getByRole('button', { name: 'Thông tin', exact: true }).click();
  await page.getByRole('button', { name: 'Khôi phục' }).click();
  await previewAndApply(page, 'Khôi phục kiểm thử');

  await page.getByRole('button', { name: /Lịch sử can thiệp/ }).click();
  await expect(page.getByText('Khôi phục giao dịch').first()).toBeVisible();
  expect(await page.getByRole('row').count()).toBeGreaterThan(2);
  await page.getByRole('button', { name: 'Trước / sau' }).first().click();
  await expect(page.getByText('Dữ liệu trước').first()).toBeVisible();
  await expect(page.getByText('Dữ liệu sau').first()).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('non-admin access is denied and validation errors are localized', async ({ page, request }) => {
  const warehouseLogin = await request.post(`${apiBase}/api/v1/auth/email/login`, {
    data: { email: USER_WAREHOUSE_HCM.username, password: USER_WAREHOUSE_HCM.password },
  });
  expect(warehouseLogin.status()).toBe(200);
  const warehousePayload = await warehouseLogin.json();
  const warehouseToken = warehousePayload.data?.token ?? warehousePayload.data?.accessToken;
  expect(warehouseToken).toBeTruthy();
  await page.context().addCookies([{ name: 'access_token', value: warehouseToken, domain: 'localhost', path: '/' }]);
  await page.goto('/dashboard/admin/interventions');
  await expect(page).not.toHaveURL(/\/dashboard\/admin\/interventions/);

  const forbidden = await request.get(`${apiBase}/api/v1/admin/interventions/search?type=ORDER&q=${encodeURIComponent(orderCode)}`, {
    headers: { Authorization: `Bearer ${warehouseToken}` },
  });
  expect(forbidden.status()).toBe(403);

  const adminLogin = await request.post(`${apiBase}/api/v1/auth/email/login`, {
    data: { email: USER_ADMIN.username, password: USER_ADMIN.password },
  });
  expect(adminLogin.status()).toBe(200);
  const adminPayload = await adminLogin.json();
  const adminToken = adminPayload.data?.token ?? adminPayload.data?.accessToken;
  expect(adminToken).toBeTruthy();
  const records = await request.get(`${apiBase}/api/v1/admin/interventions/search?type=ORDER&q=${encodeURIComponent(orderCode)}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(records.status()).toBe(200);
  const recordsPayload = await records.json();
  const orderId = Number((recordsPayload.data ?? recordsPayload)[0]?.id);
  expect(orderId).toBeGreaterThan(0);
  const invalidReason = await request.post(`${apiBase}/api/v1/admin/interventions/ORDER/${orderId}/preview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
    data: { action: 'UPDATE_FIELDS', changes: { totalQuantity: 2 }, reason: 'x' },
  });
  expect(invalidReason.status()).toBe(422);
  const validationMessage = await invalidReason.json();
  expect(JSON.stringify(validationMessage)).toContain('tối thiểu 5 ký tự');
  expect(JSON.stringify(validationMessage)).not.toMatch(/MinLength|reason must|UnprocessableEntityException/);
});

test('applying after a stale preview uses the latest saved values', async ({ request }) => {
  const login = await request.post(`${apiBase}/api/v1/auth/email/login`, {
    data: { email: USER_ADMIN.username, password: USER_ADMIN.password },
  });
  expect(login.status()).toBe(200);
  const loginPayload = await login.json();
  const token = loginPayload.data?.token ?? loginPayload.data?.accessToken;
  expect(token).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };
  const search = await request.get(`${apiBase}/api/v1/admin/interventions/search?type=ORDER&q=${encodeURIComponent(orderCode)}`, { headers });
  expect(search.status()).toBe(200);
  const searchPayload = await search.json();
  const orderId = Number((searchPayload.data ?? searchPayload)[0]?.id);
  expect(orderId).toBeGreaterThan(0);

  const preview = await request.post(`${apiBase}/api/v1/admin/interventions/ORDER/${orderId}/preview`, {
    headers,
    data: { action: 'UPDATE_FIELDS', changes: { totalQuantity: 6 }, reason: 'Xem trước kiểm thử dữ liệu cũ' },
  });
  expect(preview.status()).toBe(200);
  expect((await preview.json()).data?.after?.totalQuantity).toBe(6);

  const startedAt = Date.now();
  const concurrentUpdate = await request.patch(`${apiBase}/api/v1/admin/interventions/orders/${orderId}/fields`, {
    headers,
    data: { totalQuantity: 5, warehouseHubId: 1, reason: 'Cập nhật đồng thời trước xác nhận' },
  });
  expect(concurrentUpdate.status()).toBe(200);
  const patchDurationMs = Date.now() - startedAt;
  console.log(`[intervention PATCH duration] ${patchDurationMs}ms`);
  expect(patchDurationMs).toBeLessThan(8_000);

  const applyStaleValue = await request.patch(`${apiBase}/api/v1/admin/interventions/orders/${orderId}/fields`, {
    headers,
    data: { totalQuantity: 6, warehouseHubId: 1, reason: 'Áp dụng theo dữ liệu hiện tại' },
  });
  expect(applyStaleValue.status()).toBe(200);
  const appliedPayload = await applyStaleValue.json();
  expect((appliedPayload.data ?? appliedPayload).totalQuantity).toBe(6);

  const audits = await request.get(`${apiBase}/api/v1/admin/interventions/ORDER/${orderId}/audit`, { headers });
  expect(audits.status()).toBe(200);
  const auditPayload = await audits.json();
  const entries = auditPayload.data ?? auditPayload;
  const latest = entries.find((entry: any) => entry.reason === 'Áp dụng theo dữ liệu hiện tại');
  expect(latest?.beforeData?.totalQuantity).toBe(5);
  expect(latest?.afterData?.totalQuantity).toBe(6);

  const transactionSearch = await request.get(`${apiBase}/api/v1/admin/interventions/search?type=INVENTORY_TRANSACTION&q=${encodeURIComponent(transactionCode)}`, { headers });
  expect(transactionSearch.status()).toBe(200);
  const txPayload = await transactionSearch.json();
  const transactionId = Number((txPayload.data ?? txPayload)[0]?.id);
  expect(transactionId).toBeGreaterThan(0);
  const rejected = await request.patch(`${apiBase}/api/v1/admin/interventions/inventory-transactions/${transactionId}`, {
    headers,
    data: { quantity: -3, reason: 'Từ chối giao dịch âm để kiểm thử' },
  });
  expect(rejected.status()).toBe(422);
});
