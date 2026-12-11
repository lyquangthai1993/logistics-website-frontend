import { test, expect, type APIRequestContext } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { USER_ADMIN, clearSession, loginAs } from './helpers/auth';

const FEATURE_BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';
const API_BASE = process.env.API_URL || 'http://localhost:4001/api/v1';
const EVIDENCE_DIR = path.resolve(
  process.cwd(),
  '../root/feedbacks/feedback_12_10_task_177_warehouse_storage_fee'
);

type ApiCall = {
  method?: string;
  body?: unknown;
  token: string;
};

async function callApi(api: APIRequestContext, path: string, options: ApiCall) {
  return api.fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: { Authorization: `Bearer ${options.token}` },
    data: options.body,
    timeout: 8_000
  });
}

async function payloadOf(response: Awaited<ReturnType<typeof callApi>>) {
  const body: any = await response.json();
  return body?.data ?? body;
}

function todayInVietnam() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

test('Task 177: Super Admin cấu hình, thủ kho đối soát Hub thật và Excel giữ đủ dòng an toàn', async ({
  page
}) => {
  test.setTimeout(120_000);
  const suffix = `${Date.now()}`;
  const hubCode = `E2E-FEE-${suffix.slice(-8)}`;
  const userName = `fee${suffix.slice(-8)}`;
  const userEmail = `storage-fee-${suffix}@example.test`;
  const userPassword = `fee-${suffix}-Pass!`;
  const formulaOrderCode = `=1+1-${suffix}`;
  const today = todayInVietnam();

  let adminToken = '';
  let hubId: number | null = null;
  let testUserId: number | null = null;
  let orderId: number | null = null;
  let tripCode: string | null = null;
  const cleanupErrors: string[] = [];

  await loginAs(page, USER_ADMIN, FEATURE_BASE);
  adminToken = await page.evaluate(() => localStorage.getItem('access_token') || '');
  expect(adminToken).toBeTruthy();

  try {
    const createHub = await callApi(page.request, '/hubs', {
      method: 'POST',
      token: adminToken,
      body: {
        code: hubCode,
        orderCodePrefix: `F${suffix.slice(-6)}`,
        name: `Hub kiểm thử phí ${suffix}`,
        city: 'Hà Nội',
        region: 'MIỀN BẮC',
        level: 1,
        isActive: true,
        availableReport: false
      }
    });
    expect(createHub.status(), await createHub.text()).toBe(201);
    const hub = await payloadOf(createHub);
    hubId = Number(hub.id);
    expect(hubId).toBeGreaterThan(0);

    const createUser = await callApi(page.request, '/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: userName,
        email: userEmail,
        password: userPassword,
        firstName: 'Kiểm thử',
        lastName: 'Kho phí',
        role: { id: 4 },
        status: { id: 1 },
        hub: { id: hubId }
      }
    });
    expect(createUser.status(), await createUser.text()).toBe(201);
    const user = await payloadOf(createUser);
    testUserId = Number(user.id);

    await page.goto(`${FEATURE_BASE}/dashboard/admin/storage-fees`);
    const hubSelect = page.getByLabel('Hub', { exact: true });
    await expect(hubSelect).toBeVisible();
    const option = hubSelect.locator('option').filter({ hasText: hubCode }).first();
    await hubSelect.selectOption((await option.getAttribute('value'))!);
    await expect(page.getByText('Hub chưa có phiên bản đơn giá.')).toBeVisible();
    await page.getByLabel('Đơn giá (VND/tấn/ngày)').fill('7000');
    await page.getByLabel('Số ngày miễn phí').fill('7');
    await page.getByLabel('Ngày hiệu lực').fill(today);
    await page.getByRole('button', { name: 'Lưu phiên bản' }).click();
    await expect(page.getByRole('heading', { name: 'Lịch sử cấu hình' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: today }).last()).toContainText(
      'Super Admin'
    );

    const activationButton = page.getByRole('button', { name: 'Bật theo dõi phí' });
    await expect(activationButton).toBeVisible();
    page.once('dialog', (dialog) => dialog.accept());
    const activationResponsePromise = page.waitForResponse((response) =>
      response.url().includes(`/warehouse/storage-fees/hubs/${hubId}/activate`)
    );
    await activationButton.click();
    const activationResponse = await activationResponsePromise;
    expect(activationResponse.status(), await activationResponse.text()).toBe(201);
    await expect(page.getByRole('heading', { name: 'Tồn mở đầu đã chốt' })).toBeVisible();

    await clearSession(page);
    await loginAs(
      page,
      {
        username: userName,
        email: userEmail,
        password: userPassword,
        role: 'WAREHOUSE_MANAGER',
        hubName: `Hub kiểm thử phí ${suffix}`
      },
      FEATURE_BASE
    );
    const warehouseToken = await page.evaluate(() => localStorage.getItem('access_token') || '');
    expect(warehouseToken).toBeTruthy();

    const createInbound = await callApi(page.request, '/warehouse/inbound/quick-create', {
      method: 'POST',
      token: warehouseToken,
      body: {
        orderCode: formulaOrderCode,
        goodsDescription: 'Lô hàng kiểm thử báo cáo phí',
        totalQuantity: 1,
        totalWeight: 1000.5,
        totalVolume: 0.25,
        province: 'Hà Nội',
        licensePlate: `29A-${suffix.slice(-5)}`,
        pickupAddress: `Hub ${hubCode}`,
        deliveryAddress: 'Điểm giao kiểm thử',
        initialStatus: 'INBOUND',
        notes: `Dữ liệu E2E task 177 ${suffix}`
      }
    });
    expect(createInbound.status(), await createInbound.text()).toBe(201);
    const inboundOrder = await payloadOf(createInbound);
    orderId = Number(inboundOrder.id);
    tripCode = inboundOrder.currentTripCode ?? inboundOrder.trips?.[0]?.tripCode ?? null;
    expect(orderId).toBeGreaterThan(0);

    const reportResponsePromise = page.waitForResponse(
      (response) => response.url().includes('/warehouse/storage-fees/report'),
      { timeout: 20_000 }
    );
    await page.goto(`${FEATURE_BASE}/dashboard/warehouse/storage-fees`);
    const reportResponse = await reportResponsePromise;
    expect(reportResponse.status()).toBe(200);
    const reportPayload = await reportResponse.json();
    const reportData = reportPayload.data ?? reportPayload;
    const testApiRow = reportData.rows.find(
      (row: { orderCode: string }) => row.orderCode === formulaOrderCode
    );
    expect(testApiRow).toMatchObject({
      receivedWeightKg: '1000.5',
      remainingWeightKg: '1000.5',
      selectedStoredDays: 1,
      selectedBillableDays: 0,
      feeVnd: 0,
      qualityStatus: 'OK'
    });
    expect(reportData.summary.totalFeeVnd).toBe(0);
    await expect(page.getByRole('heading', { name: 'Báo cáo phí lưu kho' })).toBeVisible();
    const reportRows = page.locator('tbody tr');
    const testRow = reportRows.filter({ hasText: formulaOrderCode });
    await expect(testRow).toBeVisible({ timeout: 20_000 });
    expect(await reportRows.count()).toBeGreaterThan(0);
    await expect(testRow).toContainText('1.000,5');
    await expect(testRow).toContainText('Khớp');

    const forcedOtherHub = await callApi(
      page.request,
      `/warehouse/storage-fees/report?hubId=999999&fromDate=${today}&toDate=${today}`,
      { token: warehouseToken }
    );
    expect(forcedOtherHub.status()).toBe(403);

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: `${EVIDENCE_DIR}/screenshot_storage_fee_report_nonempty.png`,
      fullPage: true
    });

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất Excel' }).click();
    const download = await downloadPromise;
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const workbook = XLSX.readFile(filePath!);
    expect(workbook.SheetNames).toEqual(
      expect.arrayContaining(['Tong_hop', 'Chi_tiet_lo', 'Lan_xuat_FIFO', 'Phi_theo_ngay'])
    );
    const detail = XLSX.utils.sheet_to_json(workbook.Sheets.Chi_tiet_lo, {
      header: 1
    }) as unknown[][];
    expect(detail.length).toBeGreaterThan(1);
    const headers = detail[0] as string[];
    const codeColumn = headers.indexOf('Mã đơn');
    expect(detail[1][codeColumn]).toBe(`'${formulaOrderCode}`);
    const detailSheet = workbook.Sheets.Chi_tiet_lo;
    expect(XLSX.utils.decode_range(detailSheet['!ref']!).e.r).toBe(detail.length - 1);
    expect(detailSheet['M2']?.t).toBe('n');
    expect(detailSheet['M2']?.v).toBe(0);
    expect(detailSheet['M2']?.f).toBeUndefined();
  } finally {
    const cleanup = async (path: string, method = 'DELETE', body?: unknown) => {
      const response = await callApi(page.request, path, { method, token: adminToken, body });
      if (!response.ok()) {
        cleanupErrors.push(`${method} ${path}: ${response.status()} ${await response.text()}`);
      }
    };

    if (tripCode) {
      try {
        await cleanup(`/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`, 'POST', {
          reason: `Dọn dữ liệu E2E task 177 ${suffix}`
        });
      } catch (error) {
        cleanupErrors.push(`Không dọn được chuyến thử nghiệm qua API: ${String(error)}`);
      }
    }
    if (orderId) await cleanup(`/orders/${orderId}`);
    if (testUserId) await cleanup(`/users/${testUserId}`);
    if (hubId) await cleanup(`/hubs/${hubId}`);
    expect(cleanupErrors, 'Làm sạch dữ liệu E2E qua API nghiệp vụ').toEqual([]);
  }
});
