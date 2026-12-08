import { test, expect } from '@playwright/test';
import {
  clearSession,
  loginAs,
  USER_ADMIN,
  USER_WAREHOUSE_HCM,
  type LoginCredentials
} from './helpers/auth';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const FRONTEND_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';
const API_URL = process.env.API_URL ?? 'http://localhost:4001/api/v1';
const USER_WAREHOUSE_HYN_NEW: LoginCredentials = {
  username: 'warehouse_hyn_new',
  email: 'warehouse_hyn_new',
  password: USER_ADMIN.password,
  role: 'WAREHOUSE_MANAGER',
  hubName: 'Polaris Hub - Hưng Yên'
};

async function getToken(
  request: import('@playwright/test').APIRequestContext,
  user: typeof USER_ADMIN
) {
  const response = await request.post(`${API_URL}/auth/email/login`, {
    data: { email: user.email, password: user.password },
    timeout: 15_000
  });
  const responseText = await response.text();
  expect(response.ok(), `Login ${user.username}: ${response.status()} ${responseText}`).toBeTruthy();
  const body = JSON.parse(responseText);
  return body?.data?.token ?? body?.token;
}

test('Hub Hưng Yên nhập chuyến liên Hub như phiếu nhập thường và chỉ in hàng đã nhận', async ({
  page,
  request
}) => {
  const evidenceDir = process.env.E2E_EVIDENCE_DIR;
  const capture = async (fileName: string) => {
    if (!evidenceDir) return;
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({
      path: path.join(evidenceDir, fileName),
      fullPage: true,
      animations: 'disabled'
    });
  };
  test.setTimeout(240_000);
  const [hcmToken, adminToken] = await Promise.all([
    getToken(request, USER_WAREHOUSE_HCM),
    getToken(request, USER_ADMIN)
  ]);
  const unique = Date.now().toString().slice(-8);
  const originalCodes = [1, 2, 3].map((n) => `E2E-169-${unique}-${n}`);
  const roadsideCode = `E2E-169-ROAD-${unique}`;
  let tripCode: string | null = null;
  let returnTripCode: string | null = null;
  const createdOrderIds: number[] = [];
  let dispatchConfirmed = false;
  let returnDispatchConfirmed = false;
  let localHynUserId: number | null = null;

  try {
    let hynToken: string;
    const hynLogin = await request.post(`${API_URL}/auth/email/login`, {
      data: {
        email: USER_WAREHOUSE_HYN_NEW.username,
        password: USER_WAREHOUSE_HYN_NEW.password
      },
      timeout: 15_000
    });
    const hynLoginText = await hynLogin.text();
    if (hynLogin.ok()) {
      const hynLoginBody = JSON.parse(hynLoginText);
      hynToken = hynLoginBody?.data?.token ?? hynLoginBody?.token;
    } else if (
      API_URL.startsWith('http://localhost:') &&
      JSON.parse(hynLoginText)?.errors?.email === 'notFound'
    ) {
      const createLocalHynUser = await request.post(`${API_URL}/users`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000,
        data: {
          username: USER_WAREHOUSE_HYN_NEW.username,
          email: 'warehouse_hyn_new.local-e2e@example.test',
          password: USER_WAREHOUSE_HYN_NEW.password,
          firstName: 'Warehouse',
          lastName: 'Hung Yen E2E',
          role: { id: 4 },
          status: { id: 1 },
          hub: { id: 3 }
        }
      });
      const createText = await createLocalHynUser.text();
      expect(createLocalHynUser.status(), createText).toBe(201);
      const createdUser = JSON.parse(createText);
      localHynUserId = Number((createdUser?.data ?? createdUser)?.id);
      expect(localHynUserId).toBeGreaterThan(0);
      hynToken = await getToken(request, USER_WAREHOUSE_HYN_NEW);
    } else {
      throw new Error(
        `warehouse_hyn_new login failed (${hynLogin.status()}): ${hynLoginText}`
      );
    }
    const [hynMeResponse, hcmMeResponse] = await Promise.all([
      request.get(`${API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${hynToken}` },
        timeout: 15_000
      }),
      request.get(`${API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${hcmToken}` },
        timeout: 15_000
      })
    ]);
    expect(hynMeResponse.ok(), `Read HYN account: ${hynMeResponse.status()}`).toBeTruthy();
    expect(hcmMeResponse.ok(), `Read HCM account: ${hcmMeResponse.status()}`).toBeTruthy();
    const hynMeBody = await hynMeResponse.json();
    const hcmMeBody = await hcmMeResponse.json();
    const hynHubId = Number((hynMeBody?.data ?? hynMeBody)?.hub?.id);
    const hcmHubId = Number((hcmMeBody?.data ?? hcmMeBody)?.hub?.id);
    expect(hynHubId).toBeGreaterThan(0);
    expect(hcmHubId).toBeGreaterThan(0);
    expect((hynMeBody?.data ?? hynMeBody)?.hub?.name).toBe('Polaris Hub - Hưng Yên');
    expect((hcmMeBody?.data ?? hcmMeBody)?.hub?.name).toBe('Andromeda Hub - HCM');

    const intake = await request.post(`${API_URL}/warehouse/inbound/batch-create`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        licensePlate: `51C-${unique}`,
        driverName: 'Tài xế E2E liên Hub',
        receiveDate: new Date().toISOString().slice(0, 10),
        items: originalCodes.map((orderCode) => ({
          orderCode,
          goodsDescription: 'Hàng kiểm thử nhận trung chuyển',
          totalQuantity: 1,
          totalWeight: 2,
          totalVolume: 0.1,
          pickupAddress: 'Andromeda Hub - HCM',
          deliveryAddress: 'Polaris Hub - Hưng Yên',
          province: 'Hưng Yên',
          initialStatus: 'INBOUND'
        }))
      }
    });
    expect(intake.ok(), `Create HCM stock: ${intake.status()}`).toBeTruthy();
    const intakeBody = await intake.json();
    const intakeData = intakeBody?.data ?? intakeBody;
    const sourceOrders = intakeData.orders ?? intakeData.items ?? [];
    createdOrderIds.push(
      ...sourceOrders.map((row: any) => Number(row.id)).filter((id: number) => id > 0)
    );
    expect(createdOrderIds).toHaveLength(3);

    const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        orderIds: createdOrderIds,
        items: createdOrderIds.map((orderId) => ({
          orderId,
          quantityToExport: 1,
          destinationHubId: hynHubId,
          deliveryMode: 'HUB_L1',
          deliveryAddress: 'Polaris Hub - Hưng Yên',
          province: 'Hưng Yên'
        })),
        mode: 'CUSTOMER',
        licensePlate: `51H-INTERHUB-${unique}`,
        driverName: 'Tài xế E2E liên Hub'
      }
    });
    expect(draft.ok(), `Save transfer draft: ${draft.status()}`).toBeTruthy();
    const draftBody = await draft.json();
    tripCode = (draftBody?.data ?? draftBody)?.tripCode ?? null;
    expect(tripCode).toMatch(/^SD\d+$/);

    const dispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        draftTripCode: tripCode,
        mode: 'CUSTOMER',
        licensePlate: `51H-INTERHUB-${unique}`,
        driverName: 'Tài xế E2E liên Hub',
        items: createdOrderIds.map((orderId) => ({
          orderId,
          quantityToExport: 1,
          destinationHubId: hynHubId,
          deliveryMode: 'HUB_L1',
          deliveryAddress: 'Polaris Hub - Hưng Yên',
          province: 'Hưng Yên'
        }))
      }
    });
    expect(dispatch.ok(), `Confirm HCM dispatch: ${dispatch.status()}`).toBeTruthy();
    dispatchConfirmed = true;

    const rejectedOriginReceive = await request.post(`${API_URL}/warehouse/inbound/confirm`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        tripCode,
        targetStatus: 'INBOUND',
        orders: [{ id: createdOrderIds[0], orderCode: originalCodes[0], actualQuantity: 1 }]
      }
    });
    expect([400, 403, 422]).toContain(rejectedOriginReceive.status());

    await loginAs(page, USER_WAREHOUSE_HYN_NEW, FRONTEND_URL);
    await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
      waitUntil: 'domcontentloaded'
    });
    await expect(page.getByRole('button', { name: 'Tạo đơn nhập mới' })).toBeVisible();
    await capture('01-hyn-inbound-board.png');
    await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
    await page.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
    const tripSearch = page.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
    await expect(tripSearch).toBeVisible();
    await tripSearch.fill(tripCode!);
    await tripSearch.press('Enter');
    await expect(page.getByText(tripCode!, { exact: true })).toBeVisible();
    await capture('02-chon-chuyen-trung-chuyen.png');
    const tripCard = page
      .getByText(tripCode!, { exact: true })
      .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
    await expect(tripCard.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
    await tripCard.getByRole('button', { name: 'Chọn chuyến' }).click();

    await expect(
      page.getByText(`Nhập chuyến trung chuyển tại Polaris Hub - Hưng Yên`)
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thêm 1 dòng đơn mới' })).toBeVisible();
    const grid = page.getByRole('table').last();
    const gridRows = grid.locator('tbody tr');
    await expect(gridRows).toHaveCount(3);
    await capture('03-luoi-kiem-dem-hang-ve-hub.png');
    await page.getByRole('button', { name: /Bốc thêm đơn dọc đường về Hub/ }).click();
    const appendDialog = page.getByRole('dialog');
    await expect(appendDialog.getByText(/Bốc thêm đơn dọc đường chở về nhập/)).toBeVisible();
    await capture('04-form-boc-hang-doc-duong.png');
    await appendDialog
      .getByPlaceholder('VD: Ngã 3 Trị An, Đồng Nai...')
      .fill('Quốc lộ 1A, Đồng Nai');
    await appendDialog.getByPlaceholder('Để trống hệ thống tự cấp mã').fill(roadsideCode);
    await appendDialog.getByPlaceholder('VD: Thùng linh kiện, Bạt cuộn...').fill('Sữa');
    const numberInputs = appendDialog.locator('input[type="number"]');
    await numberInputs.nth(0).fill('2');
    await numberInputs.nth(1).fill('3');
    await numberInputs.nth(2).fill('0.2');
    await appendDialog.getByPlaceholder('VD: Đà Nẵng, Khánh Hòa...').fill('Hưng Yên');
    await appendDialog.getByRole('button', { name: 'Xác nhận bốc thêm đơn về Hub' }).click();
    await expect(appendDialog).toBeHidden();
    await expect(gridRows).toHaveCount(4);
    await capture('05-da-them-don-boc-doc-duong.png');
    const enRouteManifest = await request.get(
      `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode!)}/manifest`,
      { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
    );
    expect(
      enRouteManifest.ok(),
      `Read en-route manifest: ${enRouteManifest.status()}`
    ).toBeTruthy();
    const enRouteBody = await enRouteManifest.json();
    const enRouteLines = (enRouteBody?.data ?? enRouteBody).lines;
    const roadsideEnRoute = enRouteLines.find((line: any) => line.orderCode === roadsideCode);
    expect(roadsideEnRoute).toBeDefined();
    expect(roadsideEnRoute.isReceivedHere).toBe(false);
    expect(roadsideEnRoute.inTransitQuantity).toBe(2);
    await gridRows.nth(1).getByTitle('Xóa dòng').click();
    await gridRows.nth(1).getByTitle('Xóa dòng').click();
    await expect(grid.locator('tbody tr')).toHaveCount(2);
    await capture('06-chi-con-hai-dong-du-kien-nhap.png');

    const confirmInbound = page.getByRole('button', { name: /Xác nhận nhập kho \(2 dòng\)/ });
    await expect(confirmInbound).toBeEnabled();
    await confirmInbound.click();
    const receiptDialog = page.getByRole('dialog').filter({
      has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ })
    });
    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    const receiptRows = receiptDialog.getByRole('row');
    await expect(receiptRows.filter({ hasText: originalCodes[0] })).toHaveCount(1);
    await expect(receiptRows.filter({ hasText: roadsideCode })).toHaveCount(1);
    await expect(receiptRows.filter({ hasText: originalCodes[1] })).toHaveCount(0);
    await expect(
      receiptDialog.getByRole('button', { name: /In phiếu nhập/ })
    ).toBeVisible();
    await capture('07-xac-nhan-nhap-kho.png');

    const receipt = await request.get(
      `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(tripCode!)}`,
      { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
    );
    const receiptText = await receipt.text();
    if (!receipt.ok()) await capture('08-loi-doc-phieu-nhap.png');
    expect(receipt.ok(), `Read HY receipt: ${receipt.status()} ${receiptText}`).toBeTruthy();
    const receiptBody = JSON.parse(receiptText);
    const receiptData = receiptBody?.data ?? receiptBody;
    const receivedCodes = (receiptData.items ?? []).map((item: any) => item.orderCode).sort();
    expect(receivedCodes).toEqual([originalCodes[0], roadsideCode].sort());

    const manifestResponse = await request.get(
      `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode!)}/manifest`,
      { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
    );
    expect(manifestResponse.ok(), `Read HY manifest: ${manifestResponse.status()}`).toBeTruthy();
    const manifestBody = await manifestResponse.json();
    const manifest = manifestBody?.data ?? manifestBody;
    const receivedAtHy = manifest.lines.filter((line: any) => line.isReceivedHere);
    expect(receivedAtHy.map((line: any) => line.orderCode).sort()).toEqual(receivedCodes);
    expect(receivedAtHy.every((line: any) => line.hubStatus === 'INBOUND')).toBe(true);
    const roadsideOrderId = Number(
      manifest.lines.find((line: any) => line.orderCode === roadsideCode)?.id
    );
    if (roadsideOrderId > 0) createdOrderIds.push(roadsideOrderId);
    const skippedLine = manifest.lines.find((line: any) => line.orderCode === originalCodes[1]);
    expect(skippedLine?.isReceivedHere).toBe(false);

    await page.goto(
      `${FRONTEND_URL}/dashboard/warehouse/orders?search=${encodeURIComponent(roadsideCode)}`,
      { waitUntil: 'domcontentloaded' }
    );
    const roadsideOrderRow = page.getByRole('row').filter({ hasText: roadsideCode });
    await expect(roadsideOrderRow).toBeVisible({ timeout: 30_000 });
    await expect(roadsideOrderRow).toContainText(/LƯU KHO/i);
    await capture('08-don-boc-doc-duong-da-luu-kho.png');

    const returnDraft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
      headers: { Authorization: `Bearer ${hynToken}` },
      timeout: 15_000,
      data: {
        orderIds: [createdOrderIds[0]],
        items: [
          {
            orderId: createdOrderIds[0],
            quantityToExport: 1,
            destinationHubId: hcmHubId,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Andromeda Hub - HCM',
            province: 'Hồ Chí Minh'
          }
        ],
        mode: 'CUSTOMER',
        licensePlate: `51H-HYN-HCM-${unique}`,
        driverName: 'Tài xế E2E Hưng Yên về HCM'
      }
    });
    expect(returnDraft.ok(), `Create HY to HCM trip: ${returnDraft.status()}`).toBeTruthy();
    const returnDraftBody = await returnDraft.json();
    returnTripCode = (returnDraftBody?.data ?? returnDraftBody)?.tripCode ?? null;
    expect(returnTripCode).toMatch(/^SD\d+$/);

    const returnDispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
      headers: { Authorization: `Bearer ${hynToken}` },
      timeout: 15_000,
      data: {
        draftTripCode: returnTripCode,
        mode: 'CUSTOMER',
        licensePlate: `51H-HYN-HCM-${unique}`,
        driverName: 'Tài xế E2E Hưng Yên về HCM',
        items: [
          {
            orderId: createdOrderIds[0],
            quantityToExport: 1,
            destinationHubId: hcmHubId,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Andromeda Hub - HCM',
            province: 'Hồ Chí Minh'
          }
        ]
      }
    });
    expect(returnDispatch.ok(), `Confirm HY to HCM trip: ${returnDispatch.status()}`).toBeTruthy();
    returnDispatchConfirmed = true;

    await clearSession(page);
    await loginAs(page, USER_WAREHOUSE_HCM, FRONTEND_URL);
    await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
      waitUntil: 'domcontentloaded'
    });
    await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
    await page.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
    const hcmTripSearch = page.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
    await hcmTripSearch.fill(returnTripCode!);
    await hcmTripSearch.press('Enter');
    const returnTripCard = page
      .getByText(returnTripCode!, { exact: true })
      .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
    await expect(returnTripCard.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
    await capture('15-chuyen-hung-yen-ve-hcm-cho-nhap.png');
    await returnTripCard.getByRole('button', { name: 'Chọn chuyến' }).click();
    await expect(page.getByRole('heading', { name: /Andromeda Hub - HCM/ })).toBeVisible();
    await expect(page.locator(`input[value="${originalCodes[0]}"]`)).toBeVisible();
    const hcmReceive = page.getByRole('button', { name: /Xác nhận nhập kho \(1 dòng\)/ });
    await expect(hcmReceive).toBeEnabled();
    await hcmReceive.click();
    const hcmReceiptDialog = page.getByRole('dialog').filter({
      has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ })
    });
    await expect(hcmReceiptDialog).toBeVisible({ timeout: 15_000 });
    await expect(hcmReceiptDialog.getByRole('row').filter({ hasText: originalCodes[0] })).toHaveCount(1);
    await capture('16-phieu-nhap-hcm-tu-chuyen-hung-yen.png');

    const hcmReceipt = await request.get(
      `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(returnTripCode!)}`,
      { headers: { Authorization: `Bearer ${hcmToken}` }, timeout: 15_000 }
    );
    expect(hcmReceipt.ok(), `Read HCM return receipt: ${hcmReceipt.status()}`).toBeTruthy();
    const hcmReceiptBody = await hcmReceipt.json();
    const hcmReceiptData = hcmReceiptBody?.data ?? hcmReceiptBody;
    expect((hcmReceiptData.items ?? []).map((item: any) => item.orderCode)).toContain(originalCodes[0]);
    await page.goto(
      `${FRONTEND_URL}/dashboard/warehouse/orders?search=${encodeURIComponent(originalCodes[0])}`,
      { waitUntil: 'domcontentloaded' }
    );
    const hcmStoredRow = page.getByRole('row').filter({ hasText: originalCodes[0] });
    await expect(hcmStoredRow).toBeVisible({ timeout: 30_000 });
    await expect(hcmStoredRow).toContainText(/LƯU KHO/i);
    await capture('17-don-nhap-lai-hcm-luu-kho.png');
  } finally {
    if (returnTripCode) {
      if (returnDispatchConfirmed) {
        const rollbackReturn = await request.post(
          `${API_URL}/warehouse/trips/${encodeURIComponent(returnTripCode)}/rollback`,
          {
            headers: { Authorization: `Bearer ${adminToken}` },
            timeout: 15_000,
            data: { reason: 'Dọn dữ liệu E2E luồng Hưng Yên về HCM' }
          }
        );
        expect(rollbackReturn.ok(), `Rollback HY to HCM trip: ${rollbackReturn.status()}`).toBeTruthy();
      } else {
        const removeReturnDraft = await request.delete(
          `${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(returnTripCode)}`,
          { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
        );
        expect(removeReturnDraft.ok(), `Delete HY to HCM draft: ${removeReturnDraft.status()}`).toBeTruthy();
      }
    }
    if (tripCode) {
      const manifest = await request.get(
        `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/manifest`,
        { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
      );
      if (manifest.ok()) {
        const manifestBody = await manifest.json();
        const lines = (manifestBody?.data ?? manifestBody).lines ?? [];
        const roadsideId = Number(
          lines.find((line: any) => line.orderCode === roadsideCode)?.id
        );
        if (roadsideId > 0) createdOrderIds.push(roadsideId);
      }
    }
    if (tripCode && dispatchConfirmed) {
      const rollback = await request.post(
        `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
          timeout: 15_000,
          data: { reason: 'Dọn dữ liệu E2E task 169' }
        }
      );
      expect(rollback.ok(), `Rollback E2E trip: ${rollback.status()}`).toBeTruthy();
    }
    for (const orderId of new Set(createdOrderIds)) {
      const removeOrder = await request.delete(`${API_URL}/orders/${orderId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeOrder.status() === 204 || removeOrder.ok()).toBeTruthy();
    }
    if (localHynUserId) {
      const removeLocalHynUser = await request.delete(`${API_URL}/users/${localHynUserId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeLocalHynUser.status() === 204 || removeLocalHynUser.ok()).toBeTruthy();
    }
  }
});

test('Xe Bo Phú Yên chỉ thấy chuyến dự kiến sau khi HCM xuất và được bốc thêm hàng dọc đường', async ({
  page,
  request
}) => {
  test.setTimeout(240_000);
  const adminToken = await getToken(request, USER_ADMIN);
  const hcmToken = await getToken(request, USER_WAREHOUSE_HCM);
  const unique = Date.now().toString().slice(-8);
  const sourceCodes = [`E2E-169-PY-${unique}`, `E2E-169-HYN-${unique}`];
  const roadsideCode = `E2E-169-PY-ROAD-${unique}`;
  const pyUser: LoginCredentials = {
    username: `e2e_py_${unique}`,
    email: `e2e-py-${unique}@example.test`,
    password: `PyTest-${unique}!`,
    role: 'WAREHOUSE_MANAGER',
    hubName: 'Xe Bo Phú Yên'
  };
  let pyUserId: number | null = null;
  let tripCode: string | null = null;
  let roadsideOrderId: number | null = null;
  const sourceOrderIds: number[] = [];
  let tripDispatched = false;
  const evidenceDir = process.env.E2E_EVIDENCE_DIR;
  const capture = async (fileName: string) => {
    if (!evidenceDir) return;
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({
      path: path.join(evidenceDir, fileName),
      fullPage: true,
      animations: 'disabled'
    });
  };

  try {
    const createUser = await request.post(`${API_URL}/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      timeout: 15_000,
      data: {
        username: pyUser.username,
        email: pyUser.email,
        password: pyUser.password,
        firstName: 'E2E',
        lastName: 'Phu Yen',
        role: { id: 4 },
        status: { id: 1 },
        hub: { id: 39 }
      }
    });
    const createUserText = await createUser.text();
    expect(createUser.status(), createUserText).toBe(201);
    const userBody = JSON.parse(createUserText);
    pyUserId = Number((userBody?.data ?? userBody)?.id);
    expect(pyUserId).toBeGreaterThan(0);

    const intake = await request.post(`${API_URL}/warehouse/inbound/batch-create`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        licensePlate: `51C-PY-${unique}`,
        driverName: 'Tài xế E2E Phú Yên',
        receiveDate: new Date().toISOString().slice(0, 10),
        items: sourceCodes.map((orderCode, index) => ({
          orderCode,
          goodsDescription: 'Hàng luân chuyển liên Hub',
          totalQuantity: 2,
          totalWeight: 4,
          totalVolume: 0.2,
          pickupAddress: 'Andromeda Hub - HCM',
          deliveryAddress: index === 0 ? 'Xe Bo Phú Yên' : 'Polaris Hub - Hưng Yên',
          destinationHubId: index === 0 ? 39 : 3,
          province: index === 0 ? 'Phú Yên' : 'Hưng Yên',
          initialStatus: 'INBOUND'
        }))
      }
    });
    expect(intake.ok(), `Create source order: ${intake.status()}`).toBeTruthy();
    const intakeBody = await intake.json();
    const sourceRows = (intakeBody?.data ?? intakeBody).orders ?? [];
    sourceOrderIds.push(...sourceRows.map((row: any) => Number(row.id)).filter((id: number) => id > 0));
    expect(sourceOrderIds).toHaveLength(2);

    const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        orderIds: sourceOrderIds,
        items: sourceOrderIds.map((orderId, index) => ({
          orderId,
          quantityToExport: 2,
          destinationHubId: index === 0 ? 39 : 3,
          deliveryMode: index === 0 ? 'XE_BO' : 'HUB_L1',
          deliveryAddress: index === 0 ? 'Xe Bo Phú Yên' : 'Polaris Hub - Hưng Yên',
          province: index === 0 ? 'Phú Yên' : 'Hưng Yên'
        })),
        mode: 'CUSTOMER',
        licensePlate: `51H-PY-${unique}`,
        driverName: 'Tài xế E2E Phú Yên'
      }
    });
    expect(draft.ok(), `Create planned outbound trip: ${draft.status()}`).toBeTruthy();
    const draftBody = await draft.json();
    tripCode = (draftBody?.data ?? draftBody)?.tripCode ?? null;
    expect(tripCode).toMatch(/^SD\d+$/);

    const pyToken = await getToken(request, pyUser);
    const pendingTrips = await request.get(
      `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
      { headers: { Authorization: `Bearer ${pyToken}` }, timeout: 15_000 }
    );
    expect(pendingTrips.ok(), `Read planned inbound trips: ${pendingTrips.status()}`).toBeTruthy();
    const pendingBody = await pendingTrips.json();
    const pendingRows = (pendingBody?.data ?? pendingBody).data ?? (pendingBody?.data ?? pendingBody);
    expect(pendingRows).toHaveLength(0);

    const dispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        draftTripCode: tripCode,
        mode: 'CUSTOMER',
        licensePlate: `51H-PY-${unique}`,
        driverName: 'Tài xế E2E Phú Yên',
        items: sourceOrderIds.map((orderId, index) => ({
          orderId,
          quantityToExport: 2,
          destinationHubId: index === 0 ? 39 : 3,
          deliveryMode: index === 0 ? 'XE_BO' : 'HUB_L1',
          deliveryAddress: index === 0 ? 'Xe Bo Phú Yên' : 'Polaris Hub - Hưng Yên',
          province: index === 0 ? 'Phú Yên' : 'Hưng Yên'
        }))
      }
    });
    expect(dispatch.ok(), `Dispatch trip to Phu Yen: ${dispatch.status()}`).toBeTruthy();
    tripDispatched = true;

    const expectedTrips = await request.get(
      `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
      { headers: { Authorization: `Bearer ${pyToken}` }, timeout: 15_000 }
    );
    expect(expectedTrips.ok(), `Read expected inbound trip: ${expectedTrips.status()}`).toBeTruthy();
    const expectedBody = await expectedTrips.json();
    const expectedEnvelope = expectedBody?.data ?? expectedBody;
    const expectedRows = expectedEnvelope.data ?? expectedEnvelope;
    expect(expectedRows).toHaveLength(1);
    expect(expectedRows[0].tripCode).toBe(tripCode);
    expect(expectedRows[0].ordersForHubCount ?? expectedRows[0].ordersCount).toBeGreaterThan(0);

    await loginAs(page, pyUser, FRONTEND_URL);
    await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
      waitUntil: 'domcontentloaded'
    });
    await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
    await page.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
    const tripSearch = page.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
    await expect(tripSearch).toBeVisible();
    await tripSearch.fill(tripCode!);
    await tripSearch.press('Enter');
    const tripCard = page
      .getByText(tripCode!, { exact: true })
      .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
    await expect(tripCard.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
    await capture('09-xe-bo-phu-yen-thay-chuyen-du-kien-nhap.png');
    await tripCard.getByRole('button', { name: 'Chọn chuyến' }).click();

    await expect(page.getByRole('heading', { name: /Nhập kho · Xe Bo Phú Yên/ })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: sourceCodes[1] })).toBeVisible();
    const roadPickupButton = page.getByRole('button', {
      name: /Bốc thêm đơn dọc đường về Hub/
    });
    await expect(roadPickupButton).toBeVisible();
    await capture('10-bang-nhap-chuyen-du-kien-phu-yen.png');
    await roadPickupButton.click();

    const appendDialog = page.getByRole('dialog');
    await expect(appendDialog.getByText(/Bốc thêm đơn dọc đường chở về nhập/)).toBeVisible();
    await capture('11-form-boc-doc-duong-phu-yen.png');
    await appendDialog
      .getByPlaceholder('VD: Ngã 3 Trị An, Đồng Nai...')
      .fill('Quốc lộ 1A, Phú Yên');
    await appendDialog.getByPlaceholder('Để trống hệ thống tự cấp mã').fill(roadsideCode);
    await appendDialog.getByPlaceholder('VD: Thùng linh kiện, Bạt cuộn...').fill('Hàng giao dọc đường');
    await appendDialog.locator('input[type="number"]').nth(0).fill('1');
    await appendDialog.getByPlaceholder('VD: Đà Nẵng, Khánh Hòa...').fill('Phú Yên');
    await appendDialog.getByRole('button', { name: 'Xác nhận bốc thêm đơn về Hub' }).click();
    await expect(appendDialog).toBeHidden();

    const manifestResponse = await request.get(
      `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode!)}/manifest`,
      { headers: { Authorization: `Bearer ${pyToken}` }, timeout: 15_000 }
    );
    expect(manifestResponse.ok(), `Read Phu Yen trip manifest: ${manifestResponse.status()}`).toBeTruthy();
    const manifestBody = await manifestResponse.json();
    const manifest = manifestBody?.data ?? manifestBody;
    const roadsideLine = manifest.lines.find((line: any) => line.orderCode === roadsideCode);
    expect(roadsideLine).toBeDefined();
    roadsideOrderId = Number(roadsideLine.id);
    expect(roadsideOrderId).toBeGreaterThan(0);
    expect(roadsideLine.isForCurrentHub).toBe(true);
    expect(roadsideLine.isReceivedHere).toBe(false);
    expect(roadsideLine.inTransitQuantity).toBe(1);
    await capture('12-don-boc-doc-duong-gan-vao-chuyen-phu-yen.png');

    const receiveButton = page.getByRole('button', { name: /Xác nhận nhập kho \(\d+ dòng\)/ });
    await expect(receiveButton).toBeEnabled();
    await receiveButton.click();
    const receiptDialog = page.getByRole('dialog').filter({
      has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ })
    });
    await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
    const receiptRows = receiptDialog.getByRole('row');
    await expect(receiptRows.filter({ hasText: sourceCodes[0] })).toHaveCount(1);
    await expect(receiptRows.filter({ hasText: roadsideCode })).toHaveCount(1);
    await expect(receiptRows.filter({ hasText: sourceCodes[1] })).toHaveCount(0);
    await capture('13-phieu-nhap-du-kien-phu-yen.png');

    const receipt = await request.get(
      `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(tripCode!)}`,
      { headers: { Authorization: `Bearer ${pyToken}` }, timeout: 15_000 }
    );
    expect(receipt.ok(), `Read Phu Yen receipt: ${receipt.status()}`).toBeTruthy();
    const receiptBody = await receipt.json();
    const receiptData = receiptBody?.data ?? receiptBody;
    expect((receiptData.items ?? []).map((item: any) => item.orderCode).sort()).toEqual(
      [sourceCodes[0], roadsideCode].sort()
    );

    const receivedManifestResponse = await request.get(
      `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode!)}/manifest`,
      { headers: { Authorization: `Bearer ${pyToken}` }, timeout: 15_000 }
    );
    expect(receivedManifestResponse.ok()).toBeTruthy();
    const receivedManifestBody = await receivedManifestResponse.json();
    const receivedManifest = receivedManifestBody?.data ?? receivedManifestBody;
    const receivedRoadsideLine = receivedManifest.lines.find(
      (line: any) => line.orderCode === roadsideCode
    );
    expect(receivedRoadsideLine.isReceivedHere).toBe(true);
    expect(receivedRoadsideLine.hubStatus).toBe('INBOUND');

    await page.goto(
      `${FRONTEND_URL}/dashboard/warehouse/orders?search=${encodeURIComponent(roadsideCode)}`,
      { waitUntil: 'domcontentloaded' }
    );
    const roadsideOrderRow = page.getByRole('row').filter({ hasText: roadsideCode });
    await expect(roadsideOrderRow).toBeVisible({ timeout: 30_000 });
    await expect(roadsideOrderRow).toContainText(/LƯU KHO/i);
    await capture('14-don-doc-duong-luu-kho-phu-yen.png');
  } finally {
    if (tripCode) {
      if (tripDispatched) {
        const rollback = await request.post(
          `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`,
          {
            headers: { Authorization: `Bearer ${adminToken}` },
            timeout: 15_000,
            data: { reason: 'Dọn dữ liệu E2E chuyến dự kiến Xe Bo Phú Yên' }
          }
        );
        expect(rollback.ok(), `Rollback Phu Yen test trip: ${rollback.status()}`).toBeTruthy();
      } else {
        const removeDraft = await request.delete(
          `${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(tripCode)}`,
          { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
        );
        expect(removeDraft.ok(), `Delete Phu Yen test draft: ${removeDraft.status()}`).toBeTruthy();
      }
    }
    for (const sourceOrderId of sourceOrderIds) {
      const removeSource = await request.delete(`${API_URL}/orders/${sourceOrderId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeSource.status() === 204 || removeSource.ok()).toBeTruthy();
    }
    if (roadsideOrderId) {
      const removeRoadside = await request.delete(`${API_URL}/orders/${roadsideOrderId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeRoadside.status() === 204 || removeRoadside.ok()).toBeTruthy();
    }
    if (pyUserId) {
      const removeUser = await request.delete(`${API_URL}/users/${pyUserId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        timeout: 15_000
      });
      expect(removeUser.status() === 204 || removeUser.ok()).toBeTruthy();
    }
  }
});
