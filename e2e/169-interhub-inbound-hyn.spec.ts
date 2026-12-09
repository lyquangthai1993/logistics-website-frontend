import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import {
  clearSession,
  loginAs,
  USER_ADMIN,
  USER_WAREHOUSE_HCM,
  USER_WAREHOUSE_DAD,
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

type NewCompletelyOrderLine = {
  orderCode: string;
  goodsDescription: string;
  totalQuantity: number;
  totalWeight: number;
  totalVolume: number;
  deliveryAddress: string;
  province: string;
};

async function createSourceStockViaNewCompletely(
  page: Page,
  accessToken: string,
  lines: NewCompletelyOrderLine[],
  licensePlate: string
) {
  await clearSession(page);
  await page.context().addCookies([
    {
      name: 'access_token',
      value: accessToken,
      url: FRONTEND_URL,
      httpOnly: false,
      secure: FRONTEND_URL.startsWith('https://'),
      sameSite: 'Lax'
    }
  ]);
  await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
    waitUntil: 'domcontentloaded'
  });
  await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
  const newCompletelyTab = page.getByRole('button', { name: 'Mới hoàn toàn' });
  await expect(newCompletelyTab).toBeVisible();
  await newCompletelyTab.click();
  await expect(page.getByPlaceholder('VD: 29C-123.45')).toBeVisible();
  await page.getByPlaceholder('VD: 29C-123.45').fill(licensePlate);

  const rows = page.getByRole('table').last().locator('tbody tr');
  for (let index = 1; index < lines.length; index += 1) {
    await page.getByRole('button', { name: 'Thêm 1 dòng đơn mới' }).click();
  }
  await expect(rows).toHaveCount(lines.length);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const row = rows.nth(index);
    await row.getByPlaceholder('Mã vận đơn').fill(line.orderCode);
    await row.locator('input').nth(1).fill(line.goodsDescription);
    await row.getByTestId(`input-quantity-${index}`).fill(String(line.totalQuantity));
    await row.getByTestId(`input-weight-${index}`).fill(String(line.totalWeight));
    await row.getByTestId(`input-volume-${index}`).fill(String(line.totalVolume));
    await row.locator('textarea').nth(1).fill(line.deliveryAddress);
    const province = row.getByPlaceholder('Tìm tỉnh/thành...');
    await province.fill(line.province);
    await province.press('Tab');
  }

  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/warehouse/inbound/batch-create') &&
      response.request().method() === 'POST',
    { timeout: 15_000 }
  );
  await page.getByRole('button', { name: 'Xác nhận nhập kho' }).click();
  const response = await responsePromise;
  const responseText = await response.text();
  expect(
    response.ok(),
    `Create stock through Mới hoàn toàn: ${response.status()} ${responseText}`
  ).toBeTruthy();
  const envelope = JSON.parse(responseText);
  const createdOrders = (envelope?.data ?? envelope)?.orders ?? [];
  expect(createdOrders).toHaveLength(lines.length);
  for (const line of lines) {
    expect(
      createdOrders.some((order: { orderCode?: string }) => order.orderCode === line.orderCode)
    ).toBeTruthy();
  }

  const receiptDialog = page.getByRole('dialog');
  await expect(receiptDialog).toBeVisible();
  await receiptDialog.getByRole('button', { name: 'Đóng' }).click();
  await clearSession(page);
  return createdOrders as Array<{ id: number; orderCode: string }>;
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

    const sourceOrders = await createSourceStockViaNewCompletely(
      page,
      hcmToken,
      originalCodes.map((orderCode) => ({
        orderCode,
        goodsDescription: 'Hàng kiểm thử nhận trung chuyển',
        totalQuantity: 1,
        totalWeight: 2,
        totalVolume: 0.1,
        deliveryAddress: 'Polaris Hub - Hưng Yên',
        province: 'Hưng Yên'
      })),
      `51C-${unique}`
    );
    createdOrderIds.push(...sourceOrders.map((order) => Number(order.id)));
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
    await appendDialog.getByRole('button', { name: 'Khác' }).click();
    await capture('04b-chi-tiet-hang-boc-doc-duong.png');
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

test('Thủ kho Hưng Yên nhận đúng nhiều chuyến trung chuyển riêng từ HCM', async ({
  page,
  request
}) => {
  test.setTimeout(300_000);
  const unique = Date.now().toString().slice(-8);
  const [hcmToken, adminToken] = await Promise.all([
    getToken(request, USER_WAREHOUSE_HCM),
    getToken(request, USER_ADMIN)
  ]);
  const trips: Array<{
    tripCode: string;
    orderCodes: string[];
    orderIds: number[];
    dispatched: boolean;
  }> = [];
  const allOrderIds: number[] = [];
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
      const body = JSON.parse(hynLoginText);
      hynToken = body?.data?.token ?? body?.token;
    } else if (
      API_URL.startsWith('http://localhost:') &&
      JSON.parse(hynLoginText)?.errors?.email === 'notFound'
    ) {
      const createLocalUser = await request.post(`${API_URL}/users`, {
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
      const createText = await createLocalUser.text();
      expect(createLocalUser.status(), createText).toBe(201);
      const body = JSON.parse(createText);
      localHynUserId = Number((body?.data ?? body)?.id);
      expect(localHynUserId).toBeGreaterThan(0);
      hynToken = await getToken(request, USER_WAREHOUSE_HYN_NEW);
    } else {
      throw new Error(`warehouse_hyn_new login failed (${hynLogin.status()})`);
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
    expect(hynMeResponse.ok()).toBeTruthy();
    expect(hcmMeResponse.ok()).toBeTruthy();
    const hynMeBody = await hynMeResponse.json();
    const hcmMeBody = await hcmMeResponse.json();
    const hynHubId = Number((hynMeBody?.data ?? hynMeBody)?.hub?.id);
    const hcmHubName = (hcmMeBody?.data ?? hcmMeBody)?.hub?.name;
    expect(hynHubId).toBeGreaterThan(0);
    expect((hynMeBody?.data ?? hynMeBody)?.hub?.name).toBe('Polaris Hub - Hưng Yên');
    expect(hcmHubName).toBe('Andromeda Hub - HCM');

    // HCM creates three separate trips. Each trip contains two distinct orders,
    // and every outbound row is addressed to the same receiving Hub in Hưng Yên.
    for (let tripIndex = 1; tripIndex <= 3; tripIndex += 1) {
      const licensePlate = `51H-MULTI-${unique}-${tripIndex}`;
      const orderCodes = [1, 2].map(
        (rowIndex) => `E2E-169-MULTI-${unique}-${tripIndex}-${rowIndex}`
      );
      const sourceOrders = await createSourceStockViaNewCompletely(
        page,
        hcmToken,
        orderCodes.map((orderCode) => ({
          orderCode,
          goodsDescription: `Hàng kiểm thử chuyến trung chuyển ${tripIndex}`,
          totalQuantity: 1,
          totalWeight: 1.5,
          totalVolume: 0.05,
          deliveryAddress: 'Polaris Hub - Hưng Yên',
          province: 'Hưng Yên'
        })),
        `51C-MULTI-${unique}-${tripIndex}`
      );
      const orderIds = sourceOrders.map((order) => Number(order.id));
      expect(orderIds).toHaveLength(2);
      allOrderIds.push(...orderIds);

      const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
        headers: { Authorization: `Bearer ${hcmToken}` },
        timeout: 15_000,
        data: {
          orderIds,
          items: orderIds.map((orderId) => ({
            orderId,
            quantityToExport: 1,
            destinationHubId: hynHubId,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên'
          })),
          mode: 'CUSTOMER',
          licensePlate,
          driverName: 'Tài xế E2E nhiều chuyến trung chuyển'
        }
      });
      expect(draft.ok(), `Create HCM transfer trip ${tripIndex}: ${draft.status()}`).toBeTruthy();
      const draftBody = await draft.json();
      const tripCode = (draftBody?.data ?? draftBody)?.tripCode as string;
      expect(tripCode).toMatch(/^SD\d+$/);
      const trip = { tripCode, orderCodes, orderIds, dispatched: false };
      trips.push(trip);

      const hiddenBeforeDispatch = await request.get(
        `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode)}`,
        { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
      );
      expect(hiddenBeforeDispatch.ok()).toBeTruthy();
      const hiddenBody = await hiddenBeforeDispatch.json();
      const hiddenEnvelope = hiddenBody?.data ?? hiddenBody;
      expect(hiddenEnvelope.data ?? hiddenEnvelope).toHaveLength(0);

      const dispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
        headers: { Authorization: `Bearer ${hcmToken}` },
        timeout: 15_000,
        data: {
          draftTripCode: tripCode,
          mode: 'CUSTOMER',
          licensePlate,
          driverName: 'Tài xế E2E nhiều chuyến trung chuyển',
          items: orderIds.map((orderId) => ({
            orderId,
            quantityToExport: 1,
            destinationHubId: hynHubId,
            deliveryMode: 'HUB_L1',
            deliveryAddress: 'Polaris Hub - Hưng Yên',
            province: 'Hưng Yên'
          }))
        }
      });
      expect(dispatch.ok(), `Dispatch HCM transfer trip ${tripIndex}: ${dispatch.status()}`).toBeTruthy();
      trip.dispatched = true;

      const visibleAfterDispatch = await request.get(
        `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode)}`,
        { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
      );
      expect(visibleAfterDispatch.ok()).toBeTruthy();
      const visibleBody = await visibleAfterDispatch.json();
      const visibleEnvelope = visibleBody?.data ?? visibleBody;
      const visibleRows = visibleEnvelope.data ?? visibleEnvelope;
      expect(visibleRows).toHaveLength(1);
      expect(visibleRows[0].tripCode).toBe(tripCode);
      expect(visibleRows[0].ordersForHubCount ?? visibleRows[0].ordersCount).toBe(2);
    }

    expect(new Set(trips.map((trip) => trip.tripCode)).size).toBe(3);
    await loginAs(page, USER_WAREHOUSE_HYN_NEW, FRONTEND_URL);
    for (let tripIndex = 0; tripIndex < trips.length; tripIndex += 1) {
      const trip = trips[tripIndex];
      await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, {
        waitUntil: 'domcontentloaded'
      });
      await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
      await page.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
      const tripSearch = page.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
      await expect(tripSearch).toBeVisible();
      await tripSearch.fill(trip.tripCode);
      await tripSearch.press('Enter');
      const tripCard = page
        .getByText(trip.tripCode, { exact: true })
        .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
      await expect(tripCard.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
      await tripCard.getByRole('button', { name: 'Chọn chuyến' }).click();
      await expect(page.getByText('Nhập chuyến trung chuyển tại Polaris Hub - Hưng Yên', { exact: true })).toBeVisible();

      const gridRows = page.getByRole('table').last().locator('tbody tr');
      await expect(gridRows).toHaveCount(2);
      const visibleOrderInputs = page.getByPlaceholder('Mã vận đơn');
      await expect(visibleOrderInputs).toHaveCount(2);
      await expect(visibleOrderInputs.nth(0)).toHaveValue(trip.orderCodes[0]);
      await expect(visibleOrderInputs.nth(1)).toHaveValue(trip.orderCodes[1]);
      const receive = page.getByRole('button', { name: /Xác nhận nhập kho \(2 dòng\)/ });
      await expect(receive).toBeEnabled();
      await receive.click();
      const receiptDialog = page.getByRole('dialog').filter({
        has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ })
      });
      await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
      const receiptRows = receiptDialog.getByRole('row');
      for (const orderCode of trip.orderCodes) {
        await expect(receiptRows.filter({ hasText: orderCode })).toHaveCount(1);
      }
      const otherTripCodes = trips
        .filter((other) => other.tripCode !== trip.tripCode)
        .flatMap((other) => other.orderCodes);
      for (const orderCode of otherTripCodes) {
        await expect(receiptRows.filter({ hasText: orderCode })).toHaveCount(0);
      }

      const receipt = await request.get(
        `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(trip.tripCode)}`,
        { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
      );
      expect(receipt.ok(), `Read receipt for ${trip.tripCode}: ${receipt.status()}`).toBeTruthy();
      const receiptBody = await receipt.json();
      const receiptData = receiptBody?.data ?? receiptBody;
      expect((receiptData.items ?? []).map((item: any) => item.orderCode).sort()).toEqual(
        [...trip.orderCodes].sort()
      );
    }

    for (const trip of trips) {
      const manifestResponse = await request.get(
        `${API_URL}/warehouse/trips/${encodeURIComponent(trip.tripCode)}/manifest`,
        { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }
      );
      expect(manifestResponse.ok()).toBeTruthy();
      const manifestBody = await manifestResponse.json();
      const manifest = manifestBody?.data ?? manifestBody;
      const receivedCodes = manifest.lines
        .filter((line: any) => line.isReceivedHere && line.hubStatus === 'INBOUND')
        .map((line: any) => line.orderCode)
        .sort();
      expect(receivedCodes).toEqual([...trip.orderCodes].sort());
    }
  } finally {
    const cleanupErrors: string[] = [];
    for (const trip of [...trips].reverse()) {
      try {
        if (trip.dispatched) {
          const rollback = await request.post(
            `${API_URL}/warehouse/trips/${encodeURIComponent(trip.tripCode)}/rollback`,
            {
              headers: { Authorization: `Bearer ${adminToken}` },
              timeout: 15_000,
              data: { reason: 'Dọn dữ liệu E2E nhiều chuyến HCM - Hưng Yên' }
            }
          );
          if (!rollback.ok()) cleanupErrors.push(`rollback ${trip.tripCode}: ${rollback.status()}`);
        } else {
          const removeDraft = await request.delete(
            `${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(trip.tripCode)}`,
            { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
          );
          if (!removeDraft.ok()) cleanupErrors.push(`draft ${trip.tripCode}: ${removeDraft.status()}`);
        }
      } catch (error) {
        cleanupErrors.push(`trip ${trip.tripCode}: ${String(error)}`);
      }
    }
    for (const orderId of new Set(allOrderIds)) {
      try {
        const removeOrder = await request.delete(`${API_URL}/orders/${orderId}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          timeout: 15_000
        });
        if (!removeOrder.ok() && removeOrder.status() !== 204) {
          cleanupErrors.push(`order ${orderId}: ${removeOrder.status()}`);
        }
      } catch (error) {
        cleanupErrors.push(`order ${orderId}: ${String(error)}`);
      }
    }
    if (localHynUserId) {
      try {
        const removeUser = await request.delete(`${API_URL}/users/${localHynUserId}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
          timeout: 15_000
        });
        if (!removeUser.ok() && removeUser.status() !== 204) {
          cleanupErrors.push(`temporary HYN user: ${removeUser.status()}`);
        }
      } catch (error) {
        cleanupErrors.push(`temporary HYN user: ${String(error)}`);
      }
    }
    expect(cleanupErrors, 'E2E cleanup must remove all generated trips, orders, and local user').toEqual([]);
  }
});

test('Một chuyến HCM giao hai Hub: Hưng Yên và Đà Nẵng chỉ nhận đúng hàng của mình', async ({
  page,
  request
}) => {
  test.setTimeout(300_000);
  const unique = Date.now().toString().slice(-8);
  const [hcmToken, adminToken, dadToken] = await Promise.all([
    getToken(request, USER_WAREHOUSE_HCM),
    getToken(request, USER_ADMIN),
    getToken(request, USER_WAREHOUSE_DAD)
  ]);
  const orderCodes = {
    hyn: [1, 2].map((line) => `E2E-169-CROSS-${unique}-HYN-${line}`),
    dad: [1, 2].map((line) => `E2E-169-CROSS-${unique}-DAD-${line}`)
  };
  const orderIds: number[] = [];
  let tripCode: string | null = null;
  let dispatched = false;
  let localHynUserId: number | null = null;

  try {
    let hynToken: string;
    const hynLogin = await request.post(`${API_URL}/auth/email/login`, {
      data: { email: USER_WAREHOUSE_HYN_NEW.username, password: USER_WAREHOUSE_HYN_NEW.password },
      timeout: 15_000
    });
    const hynLoginText = await hynLogin.text();
    if (hynLogin.ok()) {
      const body = JSON.parse(hynLoginText);
      hynToken = body?.data?.token ?? body?.token;
    } else if (
      API_URL.startsWith('http://localhost:') &&
      JSON.parse(hynLoginText)?.errors?.email === 'notFound'
    ) {
      const createLocalUser = await request.post(`${API_URL}/users`, {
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
      const createBody = await createLocalUser.json();
      expect(createLocalUser.status()).toBe(201);
      localHynUserId = Number((createBody?.data ?? createBody)?.id);
      expect(localHynUserId).toBeGreaterThan(0);
      hynToken = await getToken(request, USER_WAREHOUSE_HYN_NEW);
    } else {
      throw new Error(`warehouse_hyn_new login failed (${hynLogin.status()}): ${hynLoginText}`);
    }

    const [hcmMeResponse, hynMeResponse, dadMeResponse] = await Promise.all([
      request.get(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${hcmToken}` }, timeout: 15_000 }),
      request.get(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${hynToken}` }, timeout: 15_000 }),
      request.get(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${dadToken}` }, timeout: 15_000 })
    ]);
    expect(hcmMeResponse.ok()).toBeTruthy();
    expect(hynMeResponse.ok()).toBeTruthy();
    expect(dadMeResponse.ok()).toBeTruthy();
    const [hcmMeBody, hynMeBody, dadMeBody] = await Promise.all([
      hcmMeResponse.json(), hynMeResponse.json(), dadMeResponse.json()
    ]);
    const hcmHubName = (hcmMeBody?.data ?? hcmMeBody)?.hub?.name;
    const hynHub = (hynMeBody?.data ?? hynMeBody)?.hub;
    const dadHub = (dadMeBody?.data ?? dadMeBody)?.hub;
    const hynHubId = Number(hynHub?.id);
    const dadHubId = Number(dadHub?.id);
    expect(hcmHubName).toBe('Andromeda Hub - HCM');
    expect(hynHub?.name).toBe('Polaris Hub - Hưng Yên');
    expect(dadHub?.name).toBe('Magellan Hub - Đà Nẵng');
    expect(hynHubId).toBeGreaterThan(0);
    expect(dadHubId).toBeGreaterThan(0);
    expect(dadHubId).not.toBe(hynHubId);

    const sourceOrders = await createSourceStockViaNewCompletely(
      page,
      hcmToken,
      [
        ...orderCodes.hyn.map((orderCode) => ({
          orderCode,
          goodsDescription: 'Hàng kiểm thử chuyến giao nhiều Hub',
          totalQuantity: 1,
          totalWeight: 2,
          totalVolume: 0.1,
          deliveryAddress: 'Polaris Hub - Hưng Yên',
          province: 'Hưng Yên'
        })),
        ...orderCodes.dad.map((orderCode) => ({
          orderCode,
          goodsDescription: 'Hàng kiểm thử chuyến giao nhiều Hub',
          totalQuantity: 1,
          totalWeight: 2,
          totalVolume: 0.1,
          deliveryAddress: 'Magellan Hub - Đà Nẵng',
          province: 'Đà Nẵng'
        }))
      ],
      `51C-CROSS-${unique}`
    );
    const orderByCode = new Map<string, number>(sourceOrders.map((row: any): [string, number] => [String(row.orderCode), Number(row.id)]));
    expect(orderByCode.size).toBe(4);
    for (const code of [...orderCodes.hyn, ...orderCodes.dad]) {
      const id = orderByCode.get(code);
      expect(id, `HCM stock order ${code}`).toBeGreaterThan(0);
      orderIds.push(id!);
    }

    const items = orderIds.map((orderId, index) => {
      const isHynOrder = index < orderCodes.hyn.length;
      return {
        orderId,
        quantityToExport: 1,
        destinationHubId: isHynOrder ? hynHubId : dadHubId,
        deliveryMode: 'HUB_L1',
        deliveryAddress: isHynOrder ? 'Polaris Hub - Hưng Yên' : 'Magellan Hub - Đà Nẵng',
        province: isHynOrder ? 'Hưng Yên' : 'Đà Nẵng'
      };
    });
    const licensePlate = `51H-CROSS-${unique}`;
    const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: { orderIds, items, mode: 'CUSTOMER', licensePlate, driverName: 'Tài xế E2E chuyến hai Hub' }
    });
    expect(draft.ok(), `Draft mixed-destination trip: ${draft.status()}`).toBeTruthy();
    const draftBody = await draft.json();
    tripCode = (draftBody?.data ?? draftBody)?.tripCode;
    expect(tripCode).toMatch(/^SD\d+$/);

    for (const recipient of [
      { name: 'Hưng Yên', token: hynToken },
      { name: 'Đà Nẵng', token: dadToken }
    ]) {
      const pending = await request.get(
        `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
        { headers: { Authorization: `Bearer ${recipient.token}` }, timeout: 15_000 }
      );
      expect(pending.ok(), `Read ${recipient.name} pending trips: ${pending.status()}`).toBeTruthy();
      const body = await pending.json();
      const envelope = body?.data ?? body;
      expect(envelope.data ?? envelope, `${recipient.name} must not see an undispatched trip`).toHaveLength(0);
    }

    const dispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        draftTripCode: tripCode,
        mode: 'CUSTOMER',
        licensePlate,
        driverName: 'Tài xế E2E chuyến hai Hub',
        items
      }
    });
    expect(dispatch.ok(), `Dispatch HCM trip to two Hubs: ${dispatch.status()}`).toBeTruthy();
    dispatched = true;

    const receivingHubs = [
      { key: 'hyn' as const, name: 'Hưng Yên', token: hynToken, user: USER_WAREHOUSE_HYN_NEW, codes: orderCodes.hyn },
      { key: 'dad' as const, name: 'Đà Nẵng', token: dadToken, user: USER_WAREHOUSE_DAD, codes: orderCodes.dad }
    ];
    for (const hub of receivingHubs) {
      const expected = await request.get(
        `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode!)}`,
        { headers: { Authorization: `Bearer ${hub.token}` }, timeout: 15_000 }
      );
      expect(expected.ok(), `Read ${hub.name} expected trip: ${expected.status()}`).toBeTruthy();
      const expectedBody = await expected.json();
      const expectedEnvelope = expectedBody?.data ?? expectedBody;
      const expectedRows = expectedEnvelope.data ?? expectedEnvelope;
      expect(expectedRows).toHaveLength(1);
      expect(expectedRows[0].tripCode).toBe(tripCode);
      if (expectedRows[0].ordersForHubCount !== undefined) {
        expect(expectedRows[0].ordersForHubCount).toBe(2);
      }

      await clearSession(page);
      await loginAs(page, hub.user, FRONTEND_URL);
      await page.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
      await page.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
      const search = page.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
      await expect(search).toBeVisible();
      await search.fill(tripCode!);
      await search.press('Enter');
      const card = page.getByText(tripCode!, { exact: true })
        .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
      await expect(card.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
      await card.getByRole('button', { name: 'Chọn chuyến' }).click();
      const fullHubName = hub.name === 'Đà Nẵng' ? 'Magellan Hub - Đà Nẵng' : 'Polaris Hub - Hưng Yên';
      await expect(page.getByRole('heading', { name: `Nhập kho · ${fullHubName}` })).toBeVisible();
      const lineTable = page.getByRole('table').last();
      const lineRows = lineTable.locator('tbody tr');
      await expect(lineRows).toHaveCount(4);
      const hideOtherHubRows = page.getByRole('switch', { name: 'Ẩn các dòng không thuộc kho này' });
      await hideOtherHubRows.click();
      await expect(hideOtherHubRows).toHaveAttribute('aria-checked', 'true');
      await expect(lineRows).toHaveCount(2);
      for (const code of hub.codes) await expect(lineRows.filter({ hasText: code })).toHaveCount(1);
      for (const otherCode of receivingHubs.filter((other) => other.key !== hub.key).flatMap((other) => other.codes)) {
        await expect(lineRows.filter({ hasText: otherCode })).toHaveCount(0);
      }
      if (process.env.E2E_EVIDENCE_DIR) {
        await mkdir(process.env.E2E_EVIDENCE_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(process.env.E2E_EVIDENCE_DIR, `mixed-trip-${hub.key}-inbound.png`),
          fullPage: true,
          animations: 'disabled'
        });
      }

      const receive = page.getByRole('button', { name: /Xác nhận nhập kho \(2 dòng\)/ });
      await expect(receive).toBeEnabled();
      await receive.click();
      const receiptDialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ }) });
      await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
      const receiptRows = receiptDialog.getByRole('row');
      for (const code of hub.codes) await expect(receiptRows.filter({ hasText: code })).toHaveCount(1);
      for (const otherCode of receivingHubs.filter((other) => other.key !== hub.key).flatMap((other) => other.codes)) {
        await expect(receiptRows.filter({ hasText: otherCode })).toHaveCount(0);
      }
      if (process.env.E2E_EVIDENCE_DIR) {
        await mkdir(process.env.E2E_EVIDENCE_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(process.env.E2E_EVIDENCE_DIR, `mixed-trip-${hub.key}-receipt.png`),
          fullPage: true,
          animations: 'disabled'
        });
      }

      const receipt = await request.get(
        `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(tripCode!)}`,
        { headers: { Authorization: `Bearer ${hub.token}` }, timeout: 15_000 }
      );
      expect(receipt.ok(), `Read ${hub.name} receipt: ${receipt.status()}`).toBeTruthy();
      const receiptBody = await receipt.json();
      const receiptData = receiptBody?.data ?? receiptBody;
      expect((receiptData.items ?? []).map((item: any) => item.orderCode).sort()).toEqual([...hub.codes].sort());

      const manifestResponse = await request.get(
        `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode!)}/manifest`,
        { headers: { Authorization: `Bearer ${hub.token}` }, timeout: 15_000 }
      );
      expect(manifestResponse.ok()).toBeTruthy();
      const manifestBody = await manifestResponse.json();
      const manifest = manifestBody?.data ?? manifestBody;
      const receivedCodes = manifest.lines
        .filter((line: any) => line.isReceivedHere && line.hubStatus === 'INBOUND')
        .map((line: any) => line.orderCode)
        .sort();
      expect(receivedCodes).toEqual([...hub.codes].sort());
    }
  } finally {
    const cleanupErrors: string[] = [];
    if (tripCode) {
      try {
        const cleanup = dispatched
          ? await request.post(`${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/rollback`, {
              headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000,
              data: { reason: 'Dọn E2E chuyến HCM giao nhiều Hub' }
            })
          : await request.delete(`${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(tripCode)}`, {
              headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
            });
        if (!cleanup.ok()) cleanupErrors.push(`trip ${tripCode}: ${cleanup.status()}`);
      } catch (error) { cleanupErrors.push(`trip ${tripCode}: ${String(error)}`); }
    }
    for (const orderId of orderIds) {
      try {
        const remove = await request.delete(`${API_URL}/orders/${orderId}`, {
          headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
        });
        if (!remove.ok() && remove.status() !== 204) cleanupErrors.push(`order ${orderId}: ${remove.status()}`);
      } catch (error) { cleanupErrors.push(`order ${orderId}: ${String(error)}`); }
    }
    if (localHynUserId) {
      try {
        const remove = await request.delete(`${API_URL}/users/${localHynUserId}`, {
          headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
        });
        if (!remove.ok() && remove.status() !== 204) cleanupErrors.push(`local HYN user: ${remove.status()}`);
      } catch (error) { cleanupErrors.push(`local HYN user: ${String(error)}`); }
    }
    expect(cleanupErrors, 'Cleanup mixed-destination test data').toEqual([]);
  }
});

test('Nhiều chuyến liên Hub: mỗi thủ kho bốc dọc đường và nhập đúng phần hàng', async ({
  page,
  request
}) => {
  test.setTimeout(600_000);
  type HubKey = 'hcm' | 'hyn' | 'dad';
  const stopPages: Partial<Record<HubKey, Page>> = {};
  const extraContexts: BrowserContext[] = [];
  let activePage: Page = page;
  const captureStopStep = async (tripNumber: number, hub: HubKey, step: string) => {
    const evidenceDir = process.env.E2E_EVIDENCE_DIR;
    if (!evidenceDir) return;
    await mkdir(evidenceDir, { recursive: true });
    await activePage.screenshot({
      path: path.join(evidenceDir, `trip-${tripNumber}-${hub}-${step}.png`),
      fullPage: true,
      animations: 'disabled'
    });
  };
  const unique = Date.now().toString().slice(-8);
  const adminToken = await getToken(request, USER_ADMIN);
  const hubs: Record<HubKey, {
    name: string;
    province: string;
    address: string;
    user: LoginCredentials;
    token?: string;
    id?: number;
  }> = {
    hcm: { name: 'Andromeda Hub - HCM', province: 'Hồ Chí Minh', address: 'Andromeda Hub - HCM', user: USER_WAREHOUSE_HCM },
    hyn: { name: 'Polaris Hub - Hưng Yên', province: 'Hưng Yên', address: 'Polaris Hub - Hưng Yên', user: USER_WAREHOUSE_HYN_NEW },
    dad: { name: 'Magellan Hub - Đà Nẵng', province: 'Đà Nẵng', address: 'Magellan Hub - Đà Nẵng', user: USER_WAREHOUSE_DAD }
  };
  const sourcePlans: Array<{ origin: HubKey; destinations: Array<{ key: HubKey; count: number }> }> = [
    { origin: 'hcm', destinations: [{ key: 'dad', count: 3 }, { key: 'hyn', count: 5 }] },
    { origin: 'dad', destinations: [{ key: 'hcm', count: 2 }, { key: 'hyn', count: 4 }] },
    { origin: 'hyn', destinations: [{ key: 'hcm', count: 1 }, { key: 'dad', count: 2 }] },
    // Exact user-requested edge case: HCM -> 3 lines for Hub B (DAD), 2 for Hub C (HYN).
    { origin: 'hcm', destinations: [{ key: 'dad', count: 3 }, { key: 'hyn', count: 2 }] }
  ];
  const trips: Array<{
    tripCode: string;
    origin: HubKey;
    orderIds: number[];
    orderCodes: string[];
    dispatched: boolean;
  }> = [];
  const allOrderIds: number[] = [];
  const roadsideOrderIds: number[] = [];
  let localHynUserId: number | null = null;

  try {
    for (const key of ['hcm', 'hyn', 'dad'] as HubKey[]) {
      if (key === 'hyn') {
        const login = await request.post(`${API_URL}/auth/email/login`, {
          data: { email: USER_WAREHOUSE_HYN_NEW.username, password: USER_WAREHOUSE_HYN_NEW.password },
          timeout: 15_000
        });
        const loginText = await login.text();
        if (login.ok()) {
          const body = JSON.parse(loginText);
          hubs.hyn.token = body?.data?.token ?? body?.token;
        } else if (
          API_URL.startsWith('http://localhost:') &&
          JSON.parse(loginText)?.errors?.email === 'notFound'
        ) {
          const create = await request.post(`${API_URL}/users`, {
            headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000,
            data: {
              username: USER_WAREHOUSE_HYN_NEW.username,
              email: 'warehouse_hyn_new.local-e2e@example.test',
              password: USER_WAREHOUSE_HYN_NEW.password,
              firstName: 'Warehouse', lastName: 'Hung Yen E2E',
              role: { id: 4 }, status: { id: 1 }, hub: { id: 3 }
            }
          });
          const createText = await create.text();
          expect(create.status(), createText).toBe(201);
          const createBody = JSON.parse(createText);
          localHynUserId = Number((createBody?.data ?? createBody)?.id);
          expect(localHynUserId).toBeGreaterThan(0);
          hubs.hyn.token = await getToken(request, USER_WAREHOUSE_HYN_NEW);
        } else {
          throw new Error(`Hưng Yên login failed (${login.status()}): ${loginText}`);
        }
      } else {
        hubs[key].token = await getToken(request, hubs[key].user);
      }
      const me = await request.get(`${API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${hubs[key].token}` }, timeout: 15_000
      });
      expect(me.ok(), `Read ${hubs[key].name} profile: ${me.status()}`).toBeTruthy();
      const meBody = await me.json();
      const meData = meBody?.data ?? meBody;
      expect(meData?.hub?.name).toBe(hubs[key].name);
      hubs[key].id = Number(meData?.hub?.id);
      expect(hubs[key].id).toBeGreaterThan(0);
    }

    for (let tripIndex = 0; tripIndex < sourcePlans.length; tripIndex += 1) {
      const plan = sourcePlans[tripIndex];
      const origin = hubs[plan.origin];
      const orderPlans = plan.destinations.flatMap((destination) =>
        Array.from({ length: destination.count }, (_, line) => ({
          destination: destination.key,
          code: `E2E-169-ROAD-TRIP-${unique}-${tripIndex + 1}-${destination.key.toUpperCase()}-${line + 1}`
        }))
      );
      const sourceOrders = await createSourceStockViaNewCompletely(
        page,
        origin.token!,
        orderPlans.map((order) => ({
          orderCode: order.code,
          goodsDescription: `Hàng đi ${hubs[order.destination].name}`,
          totalQuantity: 1,
          totalWeight: 2,
          totalVolume: 0.1,
          deliveryAddress: hubs[order.destination].address,
          province: hubs[order.destination].province
        })),
        `51C-ROAD-${unique}-${tripIndex + 1}`
      );
      const idByCode = new Map<string, number>(sourceOrders.map((row: any): [string, number] => [String(row.orderCode), Number(row.id)]));
      expect(idByCode.size).toBe(orderPlans.length);
      const orderIds = orderPlans.map((order) => {
        const id = idByCode.get(order.code);
        expect(id, `Created source order ${order.code}`).toBeGreaterThan(0);
        return id!;
      });
      allOrderIds.push(...orderIds);
      const items = orderPlans.map((order, index) => ({
        orderId: orderIds[index], quantityToExport: 1,
        destinationHubId: hubs[order.destination].id,
        deliveryMode: 'HUB_L1',
        deliveryAddress: hubs[order.destination].address,
        province: hubs[order.destination].province
      }));
      const licensePlate = `51H-ROAD-${unique}-${tripIndex + 1}`;
      const draft = await request.post(`${API_URL}/warehouse/outbound/draft`, {
        headers: { Authorization: `Bearer ${origin.token}` }, timeout: 15_000,
        data: { orderIds, items, mode: 'CUSTOMER', licensePlate, driverName: `Tài xế E2E chuyến ${tripIndex + 1}` }
      });
      expect(draft.ok(), `Draft trip from ${origin.name}: ${draft.status()}`).toBeTruthy();
      const draftBody = await draft.json();
      const tripCode = (draftBody?.data ?? draftBody)?.tripCode as string;
      expect(tripCode).toMatch(/^SD\d+$/);
      const trip = { tripCode, origin: plan.origin, orderIds, orderCodes: orderPlans.map((order) => order.code), dispatched: false };
      trips.push(trip);
      for (const destination of plan.destinations) {
        const pending = await request.get(
          `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode)}`,
          { headers: { Authorization: `Bearer ${hubs[destination.key].token}` }, timeout: 15_000 }
        );
        expect(pending.ok()).toBeTruthy();
        const body = await pending.json();
        const envelope = body?.data ?? body;
        expect(envelope.data ?? envelope).toHaveLength(0);
      }
      const dispatch = await request.post(`${API_URL}/warehouse/outbound/confirm`, {
        headers: { Authorization: `Bearer ${origin.token}` }, timeout: 15_000,
        data: { draftTripCode: tripCode, mode: 'CUSTOMER', licensePlate, driverName: `Tài xế E2E chuyến ${tripIndex + 1}`, items }
      });
      expect(dispatch.ok(), `Dispatch ${tripCode} from ${origin.name}: ${dispatch.status()}`).toBeTruthy();
      trip.dispatched = true;

      const previousRoadsideCodes: string[] = [];
      for (let stopIndex = 0; stopIndex < plan.destinations.length; stopIndex += 1) {
        const destinationPlan = plan.destinations[stopIndex];
        const destination = hubs[destinationPlan.key];
        const stopCodes = orderPlans.filter((order) => order.destination === destinationPlan.key).map((order) => order.code);
        const otherCodes = orderPlans.filter((order) => order.destination !== destinationPlan.key).map((order) => order.code);
        const expected = await request.get(
          `${API_URL}/warehouse/inbound-trips?search=${encodeURIComponent(tripCode)}`,
          { headers: { Authorization: `Bearer ${destination.token}` }, timeout: 15_000 }
        );
        expect(expected.ok(), `${destination.name} expected-trip API: ${expected.status()}`).toBeTruthy();
        const expectedBody = await expected.json();
        const expectedEnvelope = expectedBody?.data ?? expectedBody;
        const expectedRows = expectedEnvelope.data ?? expectedEnvelope;
        expect(expectedRows).toHaveLength(1);
        expect(expectedRows[0].tripCode).toBe(tripCode);

        let stopPage = stopPages[destinationPlan.key];
        if (!stopPage) {
          if (Object.keys(stopPages).length === 0) {
            stopPage = page;
          } else {
            const browser = page.context().browser();
            if (!browser) throw new Error('Playwright browser context is unavailable');
            const context = await browser.newContext();
            extraContexts.push(context);
            stopPage = await context.newPage();
          }
          await loginAs(stopPage, destination.user, FRONTEND_URL);
          stopPages[destinationPlan.key] = stopPage;
          activePage = stopPage;
          await captureStopStep(tripIndex + 1, destinationPlan.key, 'login');
        }
        activePage = stopPage;
        await activePage.goto(`${FRONTEND_URL}/dashboard/warehouse/inbound`, { waitUntil: 'domcontentloaded' });
        await expect(activePage.getByRole('heading', { name: `Nhập kho · ${destination.name}` })).toBeVisible();
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'inbound-home');
        await activePage.getByRole('button', { name: 'Tạo đơn nhập mới' }).click();
        await expect(activePage.getByRole('button', { name: /Luân chuyển nội bộ/ })).toBeVisible();
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'create-inbound');
        await activePage.getByRole('button', { name: /Luân chuyển nội bộ/ }).click();
        const search = activePage.getByPlaceholder('Tìm mã chuyến (SD...), biển số xe, tài xế...');
        await expect(search).toBeVisible();
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'transfer-list');
        await search.fill(tripCode);
        await search.press('Enter');
        const card = activePage.getByText(tripCode, { exact: true })
          .locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
        await expect(card.getByRole('button', { name: 'Chọn chuyến' })).toBeVisible();
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'trip-search-result');
        await card.getByRole('button', { name: 'Chọn chuyến' }).click();
        await expect(activePage.getByRole('heading', { name: `Nhập kho · ${destination.name}` })).toBeVisible();
        const rows = activePage.getByRole('table').last().locator('tbody tr');
        await expect(rows).toHaveCount(orderPlans.length + previousRoadsideCodes.length);
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'manifest-all-rows');
        const hideOtherRows = activePage.getByRole('switch', { name: 'Ẩn các dòng không thuộc kho này' });
        await hideOtherRows.click();
        await expect(hideOtherRows).toHaveAttribute('aria-checked', 'true');
        await expect(rows).toHaveCount(destinationPlan.count);
        for (const code of stopCodes) await expect(rows.filter({ hasText: code })).toHaveCount(1);
        for (const code of otherCodes) await expect(rows.filter({ hasText: code })).toHaveCount(0);
        for (const code of previousRoadsideCodes) await expect(rows.filter({ hasText: code })).toHaveCount(0);
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'hub-filtered-rows');

        const roadsideCode = `E2E-169-ROAD-ADD-${unique}-${tripIndex + 1}-${destinationPlan.key.toUpperCase()}`;
        await activePage.getByRole('button', { name: /Bốc thêm đơn dọc đường về Hub/ }).click();
        const dialog = activePage.getByRole('dialog');
        await expect(dialog.getByText(/Bốc thêm đơn dọc đường chở về nhập/)).toBeVisible();
        await captureStopStep(tripIndex + 1, destinationPlan.key, 'roadside-form-open');
        await dialog.getByPlaceholder('VD: Ngã 3 Trị An, Đồng Nai...')
          .fill(`Điểm dọc đường E2E ${origin.name} đến ${destination.name}`);
        await dialog.getByPlaceholder('Để trống hệ thống tự cấp mã').fill(roadsideCode);
        await dialog.getByPlaceholder('VD: Thùng linh kiện, Bạt cuộn...')
          .fill(`Hàng bốc thêm tại tuyến ${tripIndex + 1}`);
        await dialog.locator('input[type="number"]').nth(0).fill('1');
        await dialog.getByPlaceholder('VD: Đà Nẵng, Khánh Hòa...').fill(destination.province);
        if (process.env.E2E_EVIDENCE_DIR) {
          await mkdir(process.env.E2E_EVIDENCE_DIR, { recursive: true });
          await activePage.screenshot({ path: path.join(process.env.E2E_EVIDENCE_DIR, `trip-${tripIndex + 1}-${destinationPlan.key}-roadside-form.png`), fullPage: true, animations: 'disabled' });
        }
        await dialog.getByRole('button', { name: 'Xác nhận bốc thêm đơn về Hub' }).click();
        await expect(dialog).toBeHidden();
        await expect(activePage.getByRole('row').filter({ hasText: roadsideCode })).toBeVisible();

        const manifestBefore = await request.get(
          `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/manifest`,
          { headers: { Authorization: `Bearer ${destination.token}` }, timeout: 15_000 }
        );
        expect(manifestBefore.ok()).toBeTruthy();
        const manifestBeforeBody = await manifestBefore.json();
        const manifestBeforeData = manifestBeforeBody?.data ?? manifestBeforeBody;
        const roadsideLine = manifestBeforeData.lines.find((line: any) => line.orderCode === roadsideCode);
        expect(roadsideLine).toBeDefined();
        expect(roadsideLine.isForCurrentHub).toBe(true);
        expect(roadsideLine.isReceivedHere).toBe(false);
        expect(roadsideLine.inTransitQuantity).toBe(1);
        roadsideOrderIds.push(Number(roadsideLine.id));

        const receive = activePage.getByRole('button', { name: new RegExp(`Xác nhận nhập kho \\(${destinationPlan.count + 1} dòng\\)`) });
        await expect(receive).toBeEnabled();
        if (process.env.E2E_EVIDENCE_DIR) {
          await activePage.screenshot({ path: path.join(process.env.E2E_EVIDENCE_DIR, `trip-${tripIndex + 1}-${destinationPlan.key}-inbound.png`), fullPage: true, animations: 'disabled' });
        }
        await receive.click();
        const receiptDialog = activePage.getByRole('dialog').filter({ has: activePage.getByRole('heading', { name: /Phiếu Nhập Kho/ }) });
        await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
        const receiptRows = receiptDialog.getByRole('row');
        for (const code of [...stopCodes, roadsideCode]) await expect(receiptRows.filter({ hasText: code })).toHaveCount(1);
        for (const code of [...otherCodes, ...previousRoadsideCodes]) {
          await expect(receiptRows.filter({ hasText: code })).toHaveCount(0);
        }
        if (process.env.E2E_EVIDENCE_DIR) {
          await activePage.screenshot({ path: path.join(process.env.E2E_EVIDENCE_DIR, `trip-${tripIndex + 1}-${destinationPlan.key}-receipt.png`), fullPage: true, animations: 'disabled' });
        }

        const receipt = await request.get(
          `${API_URL}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(tripCode)}`,
          { headers: { Authorization: `Bearer ${destination.token}` }, timeout: 15_000 }
        );
        expect(receipt.ok(), `${destination.name} receipt API: ${receipt.status()}`).toBeTruthy();
        const receiptBody = await receipt.json();
        const receiptData = receiptBody?.data ?? receiptBody;
        expect((receiptData.items ?? []).map((item: any) => item.orderCode).sort())
          .toEqual([...stopCodes, roadsideCode].sort());
        const manifestAfter = await request.get(
          `${API_URL}/warehouse/trips/${encodeURIComponent(tripCode)}/manifest`,
          { headers: { Authorization: `Bearer ${destination.token}` }, timeout: 15_000 }
        );
        expect(manifestAfter.ok()).toBeTruthy();
        const manifestAfterBody = await manifestAfter.json();
        const manifestAfterData = manifestAfterBody?.data ?? manifestAfterBody;
        const receivedAtStop = manifestAfterData.lines
          .filter((line: any) => line.isReceivedHere && line.hubStatus === 'INBOUND')
          .map((line: any) => line.orderCode).sort();
        expect(receivedAtStop).toEqual([...stopCodes, roadsideCode].sort());
        previousRoadsideCodes.push(roadsideCode);
      }
    }
  } finally {
    for (const context of extraContexts) await context.close();
    const cleanupErrors: string[] = [];
    for (const trip of [...trips].reverse()) {
      try {
        const cleanup = trip.dispatched
          ? await request.post(`${API_URL}/warehouse/trips/${encodeURIComponent(trip.tripCode)}/rollback`, {
              headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000,
              data: { reason: 'Dọn E2E ba chuyến đa Hub có bốc dọc đường' }
            })
          : await request.delete(`${API_URL}/warehouse/outbound/drafts/${encodeURIComponent(trip.tripCode)}`, {
              headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
            });
        if (!cleanup.ok()) cleanupErrors.push(`trip ${trip.tripCode}: ${cleanup.status()}`);
      } catch (error) { cleanupErrors.push(`trip ${trip.tripCode}: ${String(error)}`); }
    }
    for (const orderId of [...roadsideOrderIds, ...allOrderIds]) {
      if (!orderId || orderId <= 0) continue;
      try {
        const remove = await request.delete(`${API_URL}/orders/${orderId}`, {
          headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
        });
        if (!remove.ok() && remove.status() !== 204) cleanupErrors.push(`order ${orderId}: ${remove.status()}`);
      } catch (error) { cleanupErrors.push(`order ${orderId}: ${String(error)}`); }
    }
    if (localHynUserId) {
      try {
        const remove = await request.delete(`${API_URL}/users/${localHynUserId}`, {
          headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000
        });
        if (!remove.ok() && remove.status() !== 204) cleanupErrors.push(`temporary HYN account: ${remove.status()}`);
      } catch (error) { cleanupErrors.push(`temporary HYN account: ${String(error)}`); }
    }
    expect(cleanupErrors, 'Clean up all three trips, source orders, roadside orders and temporary account').toEqual([]);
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

    const sourceRows = await createSourceStockViaNewCompletely(
      page,
      hcmToken,
      sourceCodes.map((orderCode, index) => ({
        orderCode,
        goodsDescription: 'Hàng luân chuyển liên Hub',
        totalQuantity: 2,
        totalWeight: 4,
        totalVolume: 0.2,
        deliveryAddress: index === 0 ? 'Xe Bo Phú Yên' : 'Polaris Hub - Hưng Yên',
        province: index === 0 ? 'Phú Yên' : 'Hưng Yên'
      })),
      `51C-PY-${unique}`
    );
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
