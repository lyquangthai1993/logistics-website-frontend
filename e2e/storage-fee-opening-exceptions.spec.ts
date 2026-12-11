import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { loginAs, USER_ADMIN } from './helpers/auth';

const base = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4000';
const api = process.env.API_URL || 'http://localhost:4001/api/v1';
const backendDir = path.resolve(process.cwd(), '../backend');
const backendRequire = createRequire(path.join(backendDir, 'package.json'));

test('activation separates invalid opening balances and exports them for reconciliation', async ({ page }) => {
  test.setTimeout(120000);
  const vars = backendRequire('dotenv').parse(backendRequire('node:fs').readFileSync(path.join(backendDir, '.env')));
  expect(['localhost', '127.0.0.1']).toContain(vars.DATABASE_HOST);
  expect(vars.DATABASE_NAME).toMatch(/devcopy|test/i);
  const client = new (backendRequire('pg').Client)({host:vars.DATABASE_HOST,port:Number(vars.DATABASE_PORT),user:vars.DATABASE_USERNAME,password:vars.DATABASE_PASSWORD,database:vars.DATABASE_NAME});
  await client.connect();
  const suffix = String(Date.now());
  const badCode = `E2E-BAD-${suffix}`;
  const goodCode = `E2E-GOOD-${suffix}`;
  let hubId = 0;
  try {
    const hub = await client.query(`INSERT INTO hub (code,name,city,"isActive") VALUES ($1,$2,'Đà Nẵng',true) RETURNING id`, [`E2EH${suffix}`, `Hub đối soát ${suffix}`]);
    hubId = Number(hub.rows[0].id);
    await client.query(`INSERT INTO warehouse_storage_fee_config_version ("hubId","feePerTonDay","freeDays","effectiveFrom","source") VALUES ($1,7000,7,CURRENT_DATE,'SYSTEM_DEFAULT')`,[hubId]);
    const orders = await client.query(`INSERT INTO "order" ("orderCode","originHubId","currentHubId",status,"totalQuantity","totalWeight") VALUES ($1,$3,$3,'INBOUND',1,1000),($2,$3,$3,'INBOUND',1,1) RETURNING id,"orderCode"`,[goodCode,badCode,hubId]);
    const good = orders.rows.find((r: any) => r.orderCode === goodCode).id;
    const bad = orders.rows.find((r: any) => r.orderCode === badCode).id;
    await client.query(`INSERT INTO order_inventory_transaction ("hubId","orderId",type,quantity,weight) VALUES ($1,$2,'INBOUND',1,1000),($1,$3,'INBOUND',1,1),($1,$3,'OUTBOUND',1,1.0005)`,[hubId,good,bad]);
    await loginAs(page, USER_ADMIN, base);
    const token = await page.evaluate(() => localStorage.getItem('access_token') || '');
    await page.goto(`${base}/dashboard/admin/storage-fees`);
    await page.getByLabel('Hub', { exact: true }).selectOption(String(hubId));
    page.once('dialog', dialog => dialog.accept());
    const activation = page.waitForResponse(response => response.url().includes(`/warehouse/storage-fees/hubs/${hubId}/activate`));
    await page.getByRole('button', { name: 'Bật theo dõi phí' }).click();
    const activationResponse = await activation;
    expect(activationResponse.status(), await activationResponse.text()).toBe(201);
    const data = (await activationResponse.json()).data;
    expect(data).toMatchObject({ openingOrderCount: 1, exceptionCount: 1 });
    await expect(page.getByText(badCode)).toBeVisible();
    const report = await page.request.get(`${api}/warehouse/storage-fees/export?hubId=${hubId}`, { headers: { Authorization: `Bearer ${token}` } });
    expect(report.status(), await report.text()).toBe(200);
    const reportData = (await report.json()).data;
    expect(reportData.rows.some((r: any) => r.orderCode === goodCode)).toBe(true);
    expect(reportData.rows.some((r: any) => r.orderCode === badCode)).toBe(false);
    expect(reportData.warnings.some((r: any) => r.orderCode === badCode)).toBe(true);
    await page.goto(`${base}/dashboard/warehouse/storage-fees`);
    await page.getByLabel('Hub', { exact: true }).selectOption(String(hubId));
    await expect(page.getByLabel('Dữ liệu cần đối soát')).toContainText(badCode);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /xuất excel/i }).click();
    const file = await download;
    const book = XLSX.readFile((await file.path())!);
    expect(book.SheetNames).toContain('Can_doi_soat');
    expect(JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets.Can_doi_soat))).toContain(badCode);
    const ordersLoaded = page.waitForResponse((response) => response.url().includes('/warehouse/orders?') && response.status() === 200);
    await page.goto(`${base}/dashboard/warehouse/orders?hubId=${hubId}`);
    await ordersLoaded;
    await page.getByTestId('warehouse-tab-inbound').click();
    await expect(page.getByTestId('export-stored-orders-excel-btn')).toContainText('lưu kho');
    await page.getByTestId('export-stored-orders-excel-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Chọn khoảng thời gian tính phí lưu kho' });
    await expect(dialog).toBeVisible();
    const warehouseDownload = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Xuất Excel', exact: true }).click();
    const workbook = XLSX.readFile((await (await warehouseDownload).path())!);
    expect(workbook.SheetNames).toContain('Cần đối soát');
    expect(JSON.stringify(XLSX.utils.sheet_to_json(workbook.Sheets['Cần đối soát']))).toContain(badCode);
  } finally {
    if (hubId) {
      await client.query('BEGIN');
      try {
        for (const table of ['warehouse_storage_fee_daily_rollup','warehouse_storage_fee_rollup_dirty','warehouse_storage_fee_opening_exception','warehouse_storage_fee_opening_lot','warehouse_storage_fee_activation','warehouse_storage_fee_config_version','order_inventory_transaction']) await client.query(`DELETE FROM "${table}" WHERE "hubId"=$1`,[hubId]);
        await client.query(`DELETE FROM "order" WHERE "orderCode" IN ($1,$2) AND "originHubId"=$3`,[goodCode,badCode,hubId]);
        await client.query(`DELETE FROM hub WHERE id=$1 AND code=$2`,[hubId,`E2EH${suffix}`]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
    }
    await client.end();
  }
});
