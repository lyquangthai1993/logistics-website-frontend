import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  clearSession,
  loginAs,
  USER_ADMIN,
  USER_WAREHOUSE_HCM,
  USER_WAREHOUSE_HYN,
  USER_WAREHOUSE_DAD,
  type LoginCredentials
} from './helpers/auth';

const WEB = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4000';
const API = (process.env.API_URL ?? 'http://localhost:4001/api/v1').replace(/\/$/, '');
const USER_WAREHOUSE_HYN_CLOUD: LoginCredentials = {
  username: 'warehouse_hyn_new',
  email: 'warehouse_hyn_new',
  password: USER_ADMIN.password,
  role: 'WAREHOUSE_MANAGER',
  hubName: 'Polaris Hub - Hưng Yên'
};
const USER_WAREHOUSE_HYN_TARGET = API.startsWith('http://localhost:')
  ? USER_WAREHOUSE_HYN
  : USER_WAREHOUSE_HYN_CLOUD;

test('HCM: tab Mới hoàn toàn tạo hàng rồi xuất nhiều dòng tới Hưng Yên và Đà Nẵng', async ({
  page,
  request
}, testInfo) => {
  test.setTimeout(240_000);
  const evidence = process.env.E2E_EVIDENCE_DIR ?? testInfo.outputPath('evidence');
  await mkdir(evidence, { recursive: true });
  const shot = async (name: string) =>
    page.screenshot({ path: path.join(evidence, name), fullPage: true, animations: 'disabled' });
  const suffix = `${Date.now().toString().slice(-8)}${testInfo.retry}`;
  const codes = Array.from({ length: 5 }, (_, i) => `E2E169N-${suffix}-${i + 1}`);
  const destinations = ['Hưng Yên', 'Hưng Yên', 'Hưng Yên', 'Đà Nẵng', 'Đà Nẵng'];
  let intakeTrip: string | null = null;
  let outboundTrip: string | null = null;
  const orderIds: number[] = [];
  const roadsideCodes: string[] = [];
  const receivedRoadsideLines: any[] = [];
  let adminToken: string | null = null;
  let hcmToken: string | null = null;
  let outboundConfirmed = false;
  let intakeConfirmed = false;

  try {
    const login = await request.post(`${API}/auth/email/login`, {
      data: { email: USER_ADMIN.email, password: USER_ADMIN.password },
      timeout: 15_000
    });
    expect(login.ok(), `Admin login ${login.status()}`).toBeTruthy();
    const loginBody = await login.json();
    adminToken = loginBody?.data?.token ?? loginBody?.token;
    const hcmLogin = await request.post(`${API}/auth/email/login`, {
      data: { email: USER_WAREHOUSE_HCM.email, password: USER_WAREHOUSE_HCM.password },
      timeout: 15_000
    });
    expect(hcmLogin.ok(), `HCM login ${hcmLogin.status()}`).toBeTruthy();
    const hcmLoginBody = await hcmLogin.json();
    hcmToken = hcmLoginBody?.data?.token ?? hcmLoginBody?.token;

    await clearSession(page);
    await page.setViewportSize({ width: 1600, height: 1100 });
    await loginAs(page, USER_WAREHOUSE_HCM, WEB);
    await page.goto(`${WEB}/dashboard/warehouse/inbound`, { waitUntil: 'domcontentloaded' });
    const createInboundButton = page.getByRole('button', { name: 'Tạo đơn nhập mới' });
    await expect(createInboundButton).toBeVisible();
    await createInboundButton.click();
    const newCompletely = page.getByRole('button', { name: 'Mới hoàn toàn', exact: true });
    await expect(newCompletely).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Luân chuyển nội bộ', exact: true })
    ).toBeVisible();
    await newCompletely.click();
    await page.getByPlaceholder('VD: 29C-123.45').fill(`51H-E2E-${suffix}`);
    await page.getByPlaceholder('VD: Nguyễn Văn A').fill('Tài xế kiểm thử Cloud Dev');
    for (let i = 1; i < codes.length; i++)
      await page.getByRole('button', { name: 'Thêm 1 dòng đơn mới' }).click();
    await shot('01-hcm-mo-tab-moi-hoan-toan-5-dong.png');

    const rows = page.locator('table tbody tr');
    await expect(rows).toHaveCount(5);
    for (let i = 0; i < codes.length; i++) {
      const row = rows.nth(i);
      await row.getByPlaceholder('Mã vận đơn').fill(codes[i]);
      await row.locator('input').nth(1).fill(`Hàng E2E giao ${destinations[i]}`);
      await row.getByTestId(`input-quantity-${i}`).fill('2');
      await row.getByTestId(`input-weight-${i}`).fill('10');
      await row.getByTestId(`input-volume-${i}`).fill('0.1');
      await row.locator('textarea').nth(1).fill(`Hub ${destinations[i]}`);
      const province = row.getByPlaceholder('Tìm tỉnh/thành...');
      await province.fill(destinations[i]);
      await province.press('Tab');
      await expect(row.locator('textarea').nth(1)).toHaveValue(`Hub ${destinations[i]}`);
    }
    await shot('02-nhap-5-dong-3-kho-b-2-kho-c.png');
    const createPromise = page.waitForResponse(
      (r) => r.url().includes('/warehouse/inbound/batch-create') && r.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Xác nhận nhập kho' }).click();
    const createResponse = await createPromise;
    expect(
      createResponse.ok(),
      `Mới hoàn toàn inbound: ${createResponse.status()} ${await createResponse.text()}`
    ).toBeTruthy();
    const createdBody = await createResponse.json();
    const created = createdBody?.data ?? createdBody;
    intakeTrip = created?.tripCode ?? created?.trip?.tripCode ?? null;
    const orders = created?.orders ?? [];
    for (const code of codes) {
      const order = orders.find((o: any) => o.orderCode === code);
      expect(order, `API phải trả lại đơn ${code}`).toBeTruthy();
      orderIds.push(Number(order.id));
    }
    intakeConfirmed = true;
    const receiptDialog = page.getByRole('dialog');
    await expect(receiptDialog).toBeVisible();
    for (const code of codes) {
      await expect(receiptDialog.getByRole('row').filter({ hasText: code })).toHaveCount(1);
    }
    await shot('03-phieu-nhap-sau-khi-xac-nhan.png');
    await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();

    await shot('04-hoan-tat-nhap-moi-hoan-toan-tai-hcm.png');
    const [hcmMeResponse, dadLoginResponse] = await Promise.all([
      request.get(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${hcmToken}` },
        timeout: 15_000
      }),
      request.post(`${API}/auth/email/login`, {
        data: { email: USER_WAREHOUSE_DAD.email, password: USER_WAREHOUSE_DAD.password },
        timeout: 15_000
      })
    ]);
    expect(hcmMeResponse.ok()).toBeTruthy();
    expect(dadLoginResponse.ok()).toBeTruthy();
    const hcmMeBody = await hcmMeResponse.json();
    const dadLoginBody = await dadLoginResponse.json();
    const dadToken = dadLoginBody?.data?.token ?? dadLoginBody?.token;
    const hcmHubId = Number((hcmMeBody?.data ?? hcmMeBody)?.hub?.id);
    expect(hcmHubId).toBeGreaterThan(0);
    const dadMeResponse2 = await request.get(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${dadToken}` },
      timeout: 15_000
    });
    expect(dadMeResponse2.ok()).toBeTruthy();
    const dadMeBody = await dadMeResponse2.json();
    const dadHubId = Number((dadMeBody?.data ?? dadMeBody)?.hub?.id);
    const hynLogin = await request.post(`${API}/auth/email/login`, {
      data: {
        email: USER_WAREHOUSE_HYN_TARGET.email,
        password: USER_WAREHOUSE_HYN_TARGET.password
      },
      timeout: 15_000
    });
    expect(hynLogin.ok()).toBeTruthy();
    const hynLoginBody = await hynLogin.json();
    const hynToken = hynLoginBody?.data?.token ?? hynLoginBody?.token;
    const hynMe = await request.get(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${hynToken}` },
      timeout: 15_000
    });
    expect(hynMe.ok()).toBeTruthy();
    const hynMeBody = await hynMe.json();
    const hynHubId = Number((hynMeBody?.data ?? hynMeBody)?.hub?.id);
    expect(dadHubId).toBeGreaterThan(0);
    expect(hynHubId).toBeGreaterThan(0);
    const items = orderIds.map((orderId, i) => ({
      orderId,
      quantityToExport: 2,
      destinationHubId: destinations[i] === 'Hưng Yên' ? hynHubId : dadHubId,
      deliveryMode: 'HUB_L1',
      deliveryAddress:
        destinations[i] === 'Hưng Yên' ? 'Polaris Hub - Hưng Yên' : 'Magellan Hub - Đà Nẵng',
      province: destinations[i]
    }));
    const plate = `51H-OUT-${suffix}`;
    const draft = await request.post(`${API}/warehouse/outbound/draft`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        orderIds,
        items,
        mode: 'CUSTOMER',
        licensePlate: plate,
        driverName: 'Tài xế kiểm thử hai Hub'
      }
    });
    expect(
      draft.ok(),
      `Tạo nháp xuất chuyến hai Hub: ${draft.status()} ${await draft.text()}`
    ).toBeTruthy();
    const draftBody = await draft.json();
    const draftResult = draftBody?.data ?? draftBody;
    outboundTrip = draftResult?.tripCode ?? draftResult?.trip?.tripCode ?? null;
    expect(outboundTrip).toMatch(/^SD\d+$/);
    console.info(
      `Mới hoàn toàn intake=${intakeTrip}; trip hai Hub=${outboundTrip}; 3 dòng Hưng Yên, 2 dòng Đà Nẵng`
    );
    const dispatchResponse = await request.post(`${API}/warehouse/outbound/confirm`, {
      headers: { Authorization: `Bearer ${hcmToken}` },
      timeout: 15_000,
      data: {
        draftTripCode: outboundTrip,
        mode: 'CUSTOMER',
        licensePlate: plate,
        driverName: 'Tài xế kiểm thử hai Hub',
        items
      }
    });
    expect(
      dispatchResponse.ok(),
      `Xác nhận xuất chuyến hai Hub: ${dispatchResponse.status()} ${await dispatchResponse.text()}`
    ).toBeTruthy();
    outboundConfirmed = true;

    const manifestResponse = await request.get(
      `${API}/warehouse/trips/${encodeURIComponent(outboundTrip!)}/manifest`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
    );
    expect(manifestResponse.ok(), `Manifest ${manifestResponse.status()}`).toBeTruthy();
    const manifestBody = await manifestResponse.json();
    const manifest = manifestBody?.data ?? manifestBody;
    const lines = manifest.lines ?? manifest.items ?? [];
    expect(lines).toHaveLength(5);
    for (let i = 0; i < codes.length; i++) {
      const matching = lines.filter((line: any) => line.orderCode === codes[i]);
      expect(matching, `Manifest phải có một dòng ${codes[i]}`).toHaveLength(1);
      expect(Number(matching[0].destinationHubId), `Điểm đến ${codes[i]}`).toBe(
        destinations[i] === 'Hưng Yên' ? hynHubId : dadHubId
      );
    }
    const hynLines = lines.filter((line: any) => Number(line.destinationHubId) === hynHubId);
    const dadLines = lines.filter((line: any) => Number(line.destinationHubId) === dadHubId);
    expect(hynLines).toHaveLength(3);
    expect(dadLines).toHaveLength(2);

    const receivingHubs = [
      {
        key: 'hyn',
        name: 'Polaris Hub - Hưng Yên',
        user: USER_WAREHOUSE_HYN_TARGET,
        token: hynToken,
        id: hynHubId,
        codes: codes.filter((_, i) => destinations[i] === 'Hưng Yên'),
        province: 'Hưng Yên'
      },
      {
        key: 'dad',
        name: 'Magellan Hub - Đà Nẵng',
        user: USER_WAREHOUSE_DAD,
        token: dadToken,
        id: dadHubId,
        codes: codes.filter((_, i) => destinations[i] === 'Đà Nẵng'),
        province: 'Đà Nẵng'
      }
    ];
    for (const hub of receivingHubs) {
      await clearSession(page);
      await loginAs(page, hub.user, WEB);
      await page.goto(`${WEB}/dashboard/warehouse/inbound`, { waitUntil: 'domcontentloaded' });
      const expectedTripRow = page.getByRole('row').filter({ hasText: outboundTrip! });
      await expect(expectedTripRow).toHaveCount(1, { timeout: 30_000 });
      await expect(expectedTripRow).toContainText('Dự kiến');
      await shot(`05-${hub.key}-bang-nhap-chuyen-du-kien.png`);
      await expectedTripRow.getByRole('button', { name: 'Tiếp tục' }).click();
      await expect(
        page.getByText(`Kiểm đếm dỡ hàng tại ${hub.name}`, { exact: true })
      ).toBeVisible();
      const lineRows = page.getByRole('table').last().locator('tbody tr');
      await expect(lineRows.first()).toBeVisible();
      const hideOtherHubRows = page.getByRole('switch', {
        name: 'Ẩn các dòng không thuộc kho này'
      });
      await hideOtherHubRows.click();
      await expect(hideOtherHubRows).toHaveAttribute('aria-checked', 'true');
      await expect(lineRows).toHaveCount(hub.codes.length);
      await expect(page.getByText('Dỡ tại kho này:', { exact: true })).toHaveCount(1);
      for (const code of hub.codes) await expect(lineRows.filter({ hasText: code })).toHaveCount(1);
      await shot(`06-${hub.key}-kiem-dem-${hub.codes.length}-dong-du-kien.png`);

      const roadsideCode = `E2E169N-ROAD-${suffix}-${hub.key.toUpperCase()}`;
      roadsideCodes.push(roadsideCode);
      await page.getByRole('button', { name: /Bốc thêm đơn dọc đường về Hub/ }).click();
      const appendDialog = page
        .getByRole('dialog')
        .filter({ hasText: /Thêm hàng bốc dọc đường vào phiếu nhập/ });
      await expect(appendDialog.getByText(/Thêm hàng bốc dọc đường vào phiếu nhập/)).toBeVisible();
      const appendTable = appendDialog.getByRole('table');
      await expect(appendTable.getByRole('columnheader', { name: /ĐIỂM BỐC/ })).toBeVisible();
      await appendDialog.getByRole('button', { name: /Thêm dòng hàng/ }).click();
      await expect(appendTable.getByRole('row')).toHaveCount(3);
      await appendDialog.getByRole('button', { name: 'Xóa dòng 2' }).click();
      await expect(appendTable.getByRole('row')).toHaveCount(2);
      await shot(`07-${hub.key}-form-boc-hang-doc-duong.png`);
      await appendDialog
        .getByPlaceholder('VD: Ngã 3 Trị An, Đồng Nai...')
        .fill(`Điểm gom kiểm thử ${hub.province}`);
      await appendDialog.getByPlaceholder('Để trống hệ thống tự cấp mã').fill(roadsideCode);
      await appendDialog
        .getByPlaceholder('VD: Thùng linh kiện, Bạt cuộn...')
        .fill(`Hàng kiểm thử ${hub.province}`);
      const quantityInputs = appendDialog.locator('input[type="number"]');
      await quantityInputs.nth(0).fill('1');
      await quantityInputs.nth(1).fill('3');
      await quantityInputs.nth(2).fill('0.2');
      await appendDialog.getByPlaceholder('VD: Đà Nẵng, Khánh Hòa...').fill(hub.province);
      await appendDialog.getByRole('button', { name: 'Xác nhận bốc thêm đơn về Hub' }).click();
      await expect(appendDialog).toBeHidden();
      await expect(lineRows).toHaveCount(hub.codes.length + 1);
      await expect(lineRows.filter({ hasText: roadsideCode })).toHaveCount(1);
      await shot(`08-${hub.key}-da-boc-them-don.png`);

      const confirmInbound = page.getByRole('button', {
        name: new RegExp(`Xác nhận nhập kho \\(${hub.codes.length + 1} dòng\\)`)
      });
      await expect(confirmInbound).toBeEnabled();
      await confirmInbound.click();
      const receiptDialog = page
        .getByRole('dialog')
        .filter({ has: page.getByRole('heading', { name: /Phiếu Nhập Kho/ }) });
      await expect(receiptDialog).toBeVisible({ timeout: 15_000 });
      for (const code of hub.codes)
        await expect(receiptDialog.getByRole('row').filter({ hasText: code })).toHaveCount(1);
      await expect(receiptDialog.getByRole('row').filter({ hasText: roadsideCode })).toHaveCount(1);
      const otherHubCodes = receivingHubs
        .filter((other) => other.key !== hub.key)
        .flatMap((other) => other.codes);
      for (const code of otherHubCodes)
        await expect(receiptDialog.getByRole('row').filter({ hasText: code })).toHaveCount(0);
      for (const code of roadsideCodes.filter((_, index) => receivingHubs[index].key !== hub.key))
        await expect(receiptDialog.getByRole('row').filter({ hasText: code })).toHaveCount(0);
      await shot(`09-${hub.key}-phieu-nhap-gom-hang-boc-doc-duong.png`);

      const receiptResponse = await request.get(
        `${API}/warehouse/inbound/receipt-data?tripCode=${encodeURIComponent(outboundTrip!)}`,
        { headers: { Authorization: `Bearer ${hub.token}` }, timeout: 15_000 }
      );
      expect(
        receiptResponse.ok(),
        `Phiếu nhập ${hub.name}: ${receiptResponse.status()}`
      ).toBeTruthy();
      const receiptBody = await receiptResponse.json();
      const receiptData = receiptBody?.data ?? receiptBody;
      for (const code of [...hub.codes, roadsideCode])
        expect(
          (receiptData.items ?? []).filter((item: any) => item.orderCode === code)
        ).toHaveLength(1);
      for (const code of otherHubCodes)
        expect(
          (receiptData.items ?? []).filter((item: any) => item.orderCode === code)
        ).toHaveLength(0);
      for (const code of roadsideCodes.filter((_, index) => receivingHubs[index].key !== hub.key))
        expect(
          (receiptData.items ?? []).filter((item: any) => item.orderCode === code)
        ).toHaveLength(0);
      await receiptDialog.getByRole('button', { name: 'Đóng' }).click();
      await page.goto(
        `${WEB}/dashboard/warehouse/orders?search=${encodeURIComponent(roadsideCode)}`,
        { waitUntil: 'domcontentloaded' }
      );
      const storedOrderRow = page.getByRole('row').filter({ hasText: roadsideCode });
      await expect(storedOrderRow).toBeVisible({ timeout: 20_000 });
      await expect(storedOrderRow).toContainText(/LƯU KHO/i);
      await shot(`10-${hub.key}-don-boc-them-da-luu-kho.png`);

      const currentManifestResponse = await request.get(
        `${API}/warehouse/trips/${encodeURIComponent(outboundTrip!)}/manifest`,
        { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 15_000 }
      );
      expect(currentManifestResponse.ok()).toBeTruthy();
      const currentManifestBody = await currentManifestResponse.json();
      const currentLines = (currentManifestBody?.data ?? currentManifestBody).lines;
      const roadsideLine = currentLines.find((line: any) => line.orderCode === roadsideCode);
      expect(roadsideLine).toBeTruthy();
      expect(Number(roadsideLine.destinationHubId)).toBe(hub.id);
      expect(roadsideLine.isReceivedHere).toBe(true);
      expect(['INBOUND', 'COMPLETED_INBOUND']).toContain(roadsideLine.hubStatus);
      if (Number(roadsideLine.id) > 0) orderIds.push(Number(roadsideLine.id));
      receivedRoadsideLines.push(roadsideLine);
    }

    const allVerifiedLines = [...lines, ...receivedRoadsideLines];
    const finalHynLines = allVerifiedLines.filter(
      (line: any) => Number(line.destinationHubId) === hynHubId
    );
    const finalDadLines = allVerifiedLines.filter(
      (line: any) => Number(line.destinationHubId) === dadHubId
    );
    expect(finalHynLines).toHaveLength(4);
    expect(finalDadLines).toHaveLength(3);
    const summary = {
      intakeTrip,
      outboundTrip,
      lines: allVerifiedLines.map((line: any) => ({
        orderCode: line.orderCode,
        destinationHubId: Number(line.destinationHubId),
        expectedHub: Number(line.destinationHubId) === hynHubId ? 'Hưng Yên' : 'Đà Nẵng',
        ...(roadsideCodes.includes(line.orderCode)
          ? { receivedHere: Boolean(line.isReceivedHere), hubStatus: line.hubStatus }
          : { verifiedInHubReceipt: true })
      })),
      countByHub: { hyn: finalHynLines.length, dad: finalDadLines.length },
      roadsideCodes
    };
    await testInfo.attach('manifest-routing-summary.json', {
      body: Buffer.from(JSON.stringify(summary, null, 2)),
      contentType: 'application/json'
    });
    await writeFile(
      path.join(evidence, 'manifest-routing-summary.json'),
      JSON.stringify(summary, null, 2),
      'utf8'
    );
  } finally {
    const cleanupErrors: string[] = [];
    const cleanup = await fetch(`${API}/auth/email/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: USER_ADMIN.email, password: USER_ADMIN.password }),
      signal: AbortSignal.timeout(15_000)
    });
    const cleanupBody = cleanup.ok ? await cleanup.json() : null;
    const cleanupToken = cleanupBody?.data?.token ?? cleanupBody?.token;
    if (!cleanupToken) cleanupErrors.push(`cleanup login: ${cleanup.status}`);
    if (adminToken && outboundTrip) {
      const manifest = await fetch(
        `${API}/warehouse/trips/${encodeURIComponent(outboundTrip)}/manifest`,
        {
          headers: { Authorization: `Bearer ${cleanupToken}` },
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (manifest.ok) {
        const body = await manifest.json();
        for (const line of (body?.data ?? body).lines ?? [])
          if (roadsideCodes.includes(line.orderCode) && Number(line.id) > 0)
            orderIds.push(Number(line.id));
      } else cleanupErrors.push(`read cleanup manifest ${outboundTrip}: ${manifest.status}`);
    }
    if (adminToken && outboundTrip && outboundConfirmed) {
      const rollback = await fetch(
        `${API}/warehouse/trips/${encodeURIComponent(outboundTrip)}/rollback`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cleanupToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Dọn dữ liệu E2E Mới hoàn toàn giao hai Hub' }),
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (!rollback.ok) cleanupErrors.push(`rollback outbound ${outboundTrip}: ${rollback.status}`);
    } else if (adminToken && outboundTrip) {
      const removeDraft = await fetch(
        `${API}/warehouse/outbound/drafts/${encodeURIComponent(outboundTrip)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${cleanupToken}` },
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (!removeDraft.ok)
        cleanupErrors.push(`delete outbound draft ${outboundTrip}: ${removeDraft.status}`);
    }
    if (adminToken && intakeTrip && intakeConfirmed) {
      const rollback = await fetch(
        `${API}/warehouse/trips/${encodeURIComponent(intakeTrip)}/rollback`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cleanupToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Dọn dữ liệu E2E Mới hoàn toàn giao hai Hub' }),
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (!rollback.ok) cleanupErrors.push(`rollback intake ${intakeTrip}: ${rollback.status}`);
      const removeInbound = await fetch(
        `${API}/warehouse/inbound/drafts/${encodeURIComponent(intakeTrip)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${cleanupToken}` },
          signal: AbortSignal.timeout(15_000)
        }
      );
      if (!removeInbound.ok)
        cleanupErrors.push(`delete inbound ${intakeTrip}: ${removeInbound.status}`);
    }
    for (const id of orderIds) {
      if (!adminToken) break;
      const remove = await fetch(`${API}/orders/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${cleanupToken}` },
        signal: AbortSignal.timeout(15_000)
      });
      if (!remove.ok && remove.status !== 204 && remove.status !== 404)
        cleanupErrors.push(`delete order ${id}: ${remove.status}`);
    }
    expect(cleanupErrors, 'Cloud test cleanup must complete').toEqual([]);
  }
});
