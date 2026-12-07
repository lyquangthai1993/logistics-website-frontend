import { expect, test, type APIRequestContext } from '@playwright/test';
import { clearSession, loginAs, USER_WAREHOUSE_HYN } from './helpers/auth';

const API_BASE = (process.env.API_URL ?? 'http://localhost:4001/api/v1').replace(/\/$/, '');
async function loginToken(request: APIRequestContext) {
  const response = await request.post(`${API_BASE}/auth/email/login`, {
    data: {
      email: USER_WAREHOUSE_HYN.username ?? USER_WAREHOUSE_HYN.email,
      password: USER_WAREHOUSE_HYN.password
    }
  });
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  return (body?.data?.token ?? body?.token) as string;
}

test('nhập mới 1 kiện: bảo toàn kiện, kg, m³ qua API, danh sách và chi tiết', async ({
  page,
  request
}, testInfo) => {
  test.setTimeout(180_000);
  const orderCode = `E2E168-${Date.now()}-${testInfo.retry}`;
  const licensePlate = `29H-${String(Date.now()).slice(-8)}${testInfo.retry}`;
  await clearSession(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await loginAs(page, USER_WAREHOUSE_HYN);
  await page.goto('/dashboard/warehouse/inbound');

  await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
  await page.getByPlaceholder('VD: 29C-123.45').fill(licensePlate);

  const firstRow = page.locator('table tbody tr').first();
  await firstRow.getByPlaceholder('Mã vận đơn').fill(orderCode);
  await firstRow.locator('input').nth(1).fill('PALET');
  await firstRow.getByTestId('input-quantity-0').fill('1');
  await firstRow.getByTestId('input-weight-0').fill('210');
  await firstRow.getByTestId('input-volume-0').fill('2');
  await firstRow.locator('textarea').nth(1).fill('KCN Nhơn Trạch I, Đồng Nai');
  await firstRow.getByPlaceholder('Tìm tỉnh/thành...').fill('Đồng Nai');
  await firstRow.getByPlaceholder('Tìm tỉnh/thành...').press('Tab');

  const createResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/warehouse/inbound/batch-create') &&
      response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Xác nhận nhập kho' }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.ok(), await createResponse.text()).toBeTruthy();
  const createEnvelope = await createResponse.json();
  const createResult = createEnvelope?.data ?? createEnvelope;
  const created = createResult?.orders?.find(
    (order: { orderCode?: string }) => order.orderCode === orderCode
  );
  expect(created, 'API tạo đơn phải trả lại đúng vận đơn vừa nhập').toBeTruthy();
  expect(Number(created.totalQuantity)).toBe(1);
  expect(Number(created.totalWeight)).toBe(210);
  expect(Number(created.totalVolume)).toBe(2);
  const orderId = Number(created.id);
  expect(orderId).toBeGreaterThan(0);

  const receiptDialog = page.getByRole('dialog');
  await expect(receiptDialog).toBeVisible();
  await receiptDialog.getByRole('button', { name: 'Đóng' }).click();

  const token = await loginToken(request);
  const draftResponse = await request.post(`${API_BASE}/warehouse/outbound/draft`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      orderIds: [orderId],
      licensePlate: `29H-${String(Date.now()).slice(-8)}`,
      driverName: 'E2E metrics draft',
      dispatchDate: new Date().toISOString().slice(0, 10),
      mode: 'CUSTOMER',
      items: [
        {
          orderId,
          quantityToExport: 1,
          weightToExport: 210,
          volumeToExport: 2,
          province: 'Đồng Nai',
          deliveryMode: 'DIRECT_CUSTOMER',
          deliveryAddress: 'KCN Nhơn Trạch I, Đồng Nai'
        }
      ]
    }
  });
  expect(draftResponse.ok(), await draftResponse.text()).toBeTruthy();

  await page.goto(`/dashboard/warehouse/orders?search=${encodeURIComponent(orderCode)}`);
  const orderRow = page.locator('tbody tr').filter({ hasText: orderCode }).first();
  await expect(orderRow).toBeVisible({ timeout: 30_000 });
  await expect(orderRow.locator('td').nth(5)).toHaveText('210');
  await expect(orderRow.locator('td').nth(6)).toHaveText('2');

  const listResponse = await request.get(
    `${API_BASE}/warehouse/orders?groupBy=orderCode&isExport=true&limit=10&search=${encodeURIComponent(orderCode)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const listEnvelope = await listResponse.json();
  const listPayload = listEnvelope?.data ?? listEnvelope;
  const listRows = Array.isArray(listPayload) ? listPayload : (listPayload?.data ?? []);
  const listedOrder = listRows.find((row: { orderCode?: string }) => row.orderCode === orderCode);
  expect(listedOrder, 'Đơn vẫn phải hiện trong bảng sau khi lưu chuyến xuất nháp').toBeTruthy();
  expect(Number(listedOrder.pendingOutboundQuantity)).toBe(1);
  expect(Number(listedOrder.effectiveHubStock)).toBe(0);
  expect(Number(listedOrder.totalWeight)).toBe(210);
  expect(Number(listedOrder.totalVolume)).toBe(2);
  await page.screenshot({
    path:
      process.env.E2E_LIST_EVIDENCE_PATH ??
      testInfo.outputPath('warehouse-orders-list-metrics.png'),
    fullPage: true
  });

  const transactionResponse = await request.get(
    `${API_BASE}/warehouse/orders/${encodeURIComponent(orderCode)}/transactions`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  expect(transactionResponse.ok()).toBeTruthy();
  const transactionEnvelope = await transactionResponse.json();
  const transactionData =
    transactionEnvelope?.data?.data ?? transactionEnvelope?.data ?? transactionEnvelope;
  expect(Number(transactionData.order.inboundWeight ?? transactionData.order.totalWeight)).toBe(
    210
  );
  expect(Number(transactionData.order.inboundVolume ?? transactionData.order.totalVolume)).toBe(2);
  expect(Number(transactionData.transactions[0].weight)).toBe(210);
  expect(Number(transactionData.transactions[0].volume)).toBe(2);

  await orderRow.click();
  const detailDialog = page.getByRole('dialog').filter({ hasText: orderCode });
  await expect(detailDialog).toBeVisible();
  await expect(detailDialog.getByText('2 m³ • 210 kg').first()).toBeVisible();
  await expect(detailDialog.getByText('1 kiện', { exact: true }).first()).toBeVisible();
  await page.screenshot({
    path: process.env.E2E_EVIDENCE_PATH ?? testInfo.outputPath('warehouse-order-metrics.png'),
    fullPage: true
  });
});
