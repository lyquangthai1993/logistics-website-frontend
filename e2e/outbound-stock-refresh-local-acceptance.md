# Local acceptance scenario: refresh stock on outbound confirmation

## Purpose

Verify that an outbound note created from a stale stock lookup can recover after inbound stock changes, while preserving the operator's quantity whenever the refreshed stock is still sufficient.

## Local setup

1. Start both local services from the repository root with `npm run dev:ensure` and confirm the frontend is available at `http://localhost:4000` and the API at `http://localhost:4001`.
2. Use a local database and a warehouse account scoped to **Andromeda Hub - HCM** (`warehouse_hcm`, configured by `E2E_WAREHOUSE_MANAGER_HCM_EMAIL` / `E2E_WAREHOUSE_MANAGER_HCM_PASSWORD`, or the local seed credentials).
3. Open two tabs in the same browser and sign in as that account in both. Tab A is **Nhập kho**; Tab B is **Xuất kho**.
4. Use a new, unique waybill code for each case. Do not use production or Dev cloud data.

## Case A — stale quantity 50, refreshed stock 13

1. In Tab A, create an inbound draft for a new waybill with **50 kiện** and save it as a draft.
2. In Tab B, create an outbound note, enter its vehicle plate, look up that waybill, and confirm the row shows **Tồn: 50** and **Số kiện: 50**. Leave this note open.
3. Return to Tab A and edit/receive the inbound draft so the final actual received quantity is **13 kiện**. Complete the inbound operation so the updated stock is visible to the API.
4. Return to Tab B and click **Xác nhận xuất kho** while the note still contains 50.
5. Verify the confirmation is rejected; the displayed error explains that the available stock is now 13 and instructs the operator to click **Làm mới tồn kho**. Verify that button pulses briefly.
6. Click **Làm mới tồn kho**. Verify the row shows **Tồn: 13**, **Số kiện: 13**, and kg/m³ are recalculated for 13 kiện. The pulse stops when clicked.
7. Verify the outbound form remains open and the row is ready for the operator to review. Do not confirm the corrected note unless the test explicitly intends to consume the test stock.

**Pass criteria:** The stale 50 kiện is not silently confirmed; refresh changes it to 13, and the error points to the refresh action.

## Case B — stale quantity 50, refreshed stock 55

1. Repeat the setup with a different new waybill. Prepare inbound stock of **55 kiện**.
2. In Tab B, look it up and set the outbound quantity to **50 kiện**. Leave the note open.
3. In Tab A, complete the inbound receipt so current stock is **55 kiện**.
4. Return to Tab B and click **Làm mới tồn kho**.

**Pass criteria:** The row displays **Tồn: 55** while the operator's requested **Số kiện: 50** remains unchanged. The kg/m³ values remain consistent with the 50 kiện outbound request.

## Additional checks

- Trigger the frontend stale-stock validation (enter an amount above the currently displayed `Tồn`). Verify its message also instructs the operator to click **Làm mới tồn kho** and the button pulses.
- In browser DevTools, simulate a failed refresh request. Verify the form quantities and metrics remain unchanged and a localized error is shown.
- Check the same pulse behavior with the operating system's reduced-motion preference enabled; the control must not repeatedly animate.

## Evidence to record

For each case, record the unique waybill code, before/after stock and outbound quantity, the confirmation response status/message, and screenshots of the error guidance and refreshed row. Use only screenshots captured from the local application.
