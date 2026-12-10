import { expect, test, type Page, type Request } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loginAs, USER_WAREHOUSE_HCM } from './helpers/auth';

const BASE_URL =
  process.env.PLAYWRIGHT_BASE_URL ??
  process.env.BASE_URL ??
  'http://localhost:4000';
const EVIDENCE_DIR = path.resolve(
  __dirname,
  '../../feedbacks/feedback_12_10_task_172_inbound_confirm_filter'
);

type DraftTrip = {
  tripCode: string;
  orders: Array<{ id: number; orderCode: string }>;
};

function isInboundConfirmRequest(request: Request) {
  return request.method() === 'POST' && request.url().includes('/api/v1/warehouse/inbound/confirm');
}

async function createDraftTrip(page: Page, tripNumber: number, uniqueKey: string): Promise<DraftTrip> {
  const plate = `TEST172-${String(tripNumber).padStart(2, '0')}`;
  const items = ['A', 'B'].map((suffix, line) => ({
    orderCode: `E2E172-${uniqueKey}-${String(tripNumber).padStart(2, '0')}-${suffix}`,
    goodsDescription: 'Hàng thử nghiệm xác nhận nhập kho',
    totalQuantity: line + 2,
    totalWeight: 10 + tripNumber + line,
    totalVolume: 0.1 + line / 100,
    pickupAddress: 'Khách gửi trực tiếp',
    deliveryAddress: 'Địa chỉ thử nghiệm tại TP. Hồ Chí Minh',
    province: 'TP. Hồ Chí Minh',
    deliveryMode: 'DIRECT_CUSTOMER',
    notes: 'Lô hàng thử nghiệm xác nhận nhập kho',
    initialStatus: 'DRAFT'
  }));

  const result = await page.evaluate(async ({ licensePlate, items }) => {
    const accessToken = localStorage.getItem('access_token');
    const response = await fetch('/api/v1/warehouse/inbound/batch-create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
      },
      credentials: 'include',
      body: JSON.stringify({ licensePlate, items })
    });
    return { status: response.status, body: await response.json() };
  }, { licensePlate: plate, items });

  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const data = result.body?.data ?? result.body;
  expect(data.tripCode).toMatch(/^SD\d+$/);
  expect(data.orders).toHaveLength(2);
  return {
    tripCode: data.tripCode,
    orders: data.orders.map((order: { id: number; orderCode: string }) => ({
      id: Number(order.id),
      orderCode: String(order.orderCode)
    }))
  };
}

async function openTrip(page: Page, tripCode: string) {
  const tripsResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/warehouse/inbound-trips') &&
      response.request().method() === 'GET'
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await tripsResponse;
  const search = page.locator('input[placeholder*="Tìm mã chuyến"]').first();
  await expect(search).toBeVisible({ timeout: 15000 });
  await search.fill(tripCode);
  await search.press('Enter');

  const row = page.locator('table tbody tr').filter({ hasText: tripCode }).first();
  await expect(row).toBeVisible({ timeout: 20000 });
  const continueButton = row.locator('button:has-text("Tiếp tục")').first();
  await expect(continueButton).toBeVisible();
  await continueButton.click();

  const modal = page.locator('[role="dialog"]').first();
  await expect(modal).toBeVisible({ timeout: 15000 });
  const loader = modal.getByText('Đang tải bảng kê chuyến xe...');
  if (await loader.isVisible({ timeout: 1500 }).catch(() => false)) {
    await expect(loader).not.toBeVisible({ timeout: 20000 });
  }
  await expect(modal.locator('table tbody tr')).toHaveCount(2, { timeout: 15000 });
  return modal;
}

test('five new inbound trips can finish receiving without resubmitting prior receipts', async ({ page }) => {
  test.setTimeout(300000);
  await fs.promises.mkdir(EVIDENCE_DIR, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAs(page, USER_WAREHOUSE_HCM, BASE_URL);
  await page.goto(`${BASE_URL}/dashboard/warehouse/inbound`, { waitUntil: 'domcontentloaded' });

  const uniqueKey = Date.now().toString(36).toUpperCase();
  const testedTrips: string[] = [];

  for (let tripNumber = 1; tripNumber <= 5; tripNumber++) {
    const created = await createDraftTrip(page, tripNumber, uniqueKey);
    testedTrips.push(created.tripCode);

    const modal = await openTrip(page, created.tripCode);
    const plate = modal.locator('input[placeholder*="29C-123.45"]').first();
    if (await plate.isVisible().catch(() => false)) {
      const currentPlate = await plate.inputValue();
      if (!currentPlate || currentPlate.includes('CHƯA CÓ')) {
        await plate.fill(`TEST172-${String(tripNumber).padStart(2, '0')}`);
      }
    }

    const oneOrderButton = modal.locator('button[title*="Nhập kho đơn hàng này"]').first();
    await expect(oneOrderButton).toBeEnabled();
    const firstConfirmRequestPromise = page.waitForRequest(isInboundConfirmRequest);
    const firstConfirmResponsePromise = page.waitForResponse(
      (response) => isInboundConfirmRequest(response.request())
    );
    await oneOrderButton.click();
    const firstConfirmRequest = await firstConfirmRequestPromise;
    const firstConfirmResponse = await firstConfirmResponsePromise;
    expect(firstConfirmResponse.status()).toBe(200);
    const firstOrderId = Number(firstConfirmRequest.postDataJSON().orders[0].id);
    expect(created.orders.map((order) => order.id)).toContain(firstOrderId);

    const finalConfirmButton = modal.getByRole('button', { name: /Xác nhận nhập kho/ }).last();
    await expect(finalConfirmButton).toBeEnabled();

    const finalConfirmRequestPromise = page.waitForRequest(isInboundConfirmRequest);
    const finalConfirmResponsePromise = page.waitForResponse(
      (response) => isInboundConfirmRequest(response.request())
    );
    await finalConfirmButton.click();
    const finalConfirmRequest = await finalConfirmRequestPromise;
    const finalConfirmResponse = await finalConfirmResponsePromise;
    expect(finalConfirmResponse.status()).toBe(200);

    const finalOrderIds = finalConfirmRequest
      .postDataJSON()
      .orders.map((order: { id: number }) => Number(order.id));
    expect(finalOrderIds).toHaveLength(1);
    expect(finalOrderIds).not.toContain(firstOrderId);
    expect(created.orders.map((order) => order.id)).toContain(finalOrderIds[0]);

    const receipt = page
      .locator('[role="dialog"]')
      .filter({ hasText: /PHIẾU NHẬP KHO|Phiếu nhập kho/i })
      .first();
    await expect(receipt).toBeVisible({ timeout: 20000 });
    const finalOrderCode = created.orders.find((order) => order.id === finalOrderIds[0])!.orderCode;
    await expect(receipt.locator('table tbody tr').filter({ hasText: finalOrderCode })).toHaveCount(1);
    if (tripNumber === 5) {
      await receipt.screenshot({ path: path.join(EVIDENCE_DIR, 'five_inbound_trips_final_receipt.png') });
    }
    await receipt.getByRole('button', { name: 'Đóng' }).click();
  }

  expect(testedTrips).toHaveLength(5);
  expect(new Set(testedTrips).size).toBe(5);
  console.log(`[E2E] Created and confirmed five test trips: ${testedTrips.join(', ')}`);
});
