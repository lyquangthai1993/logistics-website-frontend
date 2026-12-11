'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import { IconDownload, IconRefresh, IconSettings } from '@tabler/icons-react';
import PageContainer from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/stores/use-auth-store';
import { showApiErrorToast, showErrorToast } from '@/lib/api-error';
import {
  getActiveHubs,
  getStorageFeeReport,
  type StorageFeeReport,
  type StorageFeeReportQuery
} from '@/features/warehouse/api/storage-fees';

const moneyFormat = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0
});
const numberFormat = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 3
});

function businessToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`;
}

function excelSafeText(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /^[=+-@]/.test(text) ? `'${text}` : text;
}

function numericCell(value: string | number) {
  const number = Number(value);
  return Number.isFinite(number) ? number : '';
}

export function StorageFeeReportPage() {
  const user = useAuthStore((state) => state.user);
  const roleName = typeof user?.role === 'string' ? user.role : (user?.role as any)?.name;
  const isSuperAdmin = roleName === 'SUPER_ADMIN' || (user?.role as any)?.id === 1;
  const assignedHubId = user?.hubId ?? user?.hub?.id;
  const today = useMemo(businessToday, []);
  const [hubId, setHubId] = useState(isSuperAdmin ? '' : String(assignedHubId ?? ''));
  const [fromDate, setFromDate] = useState(monthStart(today));
  const [toDate, setToDate] = useState(today);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<StorageFeeReport | null>(null);
  const [hubs, setHubs] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reportRequestId = useRef(0);

  // The auth store can hydrate after this page's first render. Keep a
  // warehouse manager's selected Hub in sync once the authenticated user loads.
  useEffect(() => {
    if (isSuperAdmin || assignedHubId == null) return;
    setHubId(String(assignedHubId));
  }, [isSuperAdmin, assignedHubId]);

  const query = useMemo<StorageFeeReportQuery>(
    () => ({
      hubId,
      fromDate,
      toDate,
      search: appliedSearch || undefined,
      page,
      limit: 50
    }),
    [hubId, fromDate, toDate, appliedSearch, page]
  );
  const queryKey = JSON.stringify(query);
  const selectedQueryKey = useRef(queryKey);
  selectedQueryKey.current = queryKey;

  useEffect(() => {
    if (!isSuperAdmin) return;
    getActiveHubs()
      .then((rows) => setHubs(rows))
      .catch((error) => showApiErrorToast(error, 'Không thể tải danh sách Hub.'));
  }, [isSuperAdmin]);

  const loadReport = useCallback(async () => {
    const requestId = ++reportRequestId.current;
    const requestedQueryKey = queryKey;
    if (!hubId) {
      setReport(null);
      setLoading(false);
      return;
    }
    setReport(null);
    setLoading(true);
    try {
      const nextReport = await getStorageFeeReport(query);
      if (requestId === reportRequestId.current && selectedQueryKey.current === requestedQueryKey)
        setReport(nextReport);
    } catch (error) {
      if (requestId === reportRequestId.current && selectedQueryKey.current === requestedQueryKey) {
        setReport(null);
        showApiErrorToast(error, 'Không thể tải báo cáo phí lưu kho.');
      }
    } finally {
      if (requestId === reportRequestId.current && selectedQueryKey.current === requestedQueryKey)
        setLoading(false);
    }
  }, [hubId, query, queryKey]);

  useEffect(() => {
    void loadReport();
  }, [loadReport, reloadKey]);

  const applyFilters = () => {
    if (fromDate > toDate) {
      showErrorToast('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
      return;
    }
    setReport(null);
    setPage(1);
    setAppliedSearch(search.trim());
    setReloadKey((value) => value + 1);
  };

  const exportExcel = async () => {
    if (!hubId) return;
    setExporting(true);
    try {
      const result = await getStorageFeeReport(
        { ...query, page: undefined, limit: undefined },
        true
      );
      const workbook = XLSX.utils.book_new();
      const summaryRows = [
        ['Báo cáo phí lưu kho'],
        ['Hub', excelSafeText(`${result.hub.code} • ${result.hub.name}`)],
        ['Từ ngày', result.period.fromDate],
        ['Đến ngày', result.period.toDate],
        ['Tổng phí (VND)', result.summary.totalFeeVnd],
        ['Tồn hiện tại (kg)', numericCell(result.summary.currentStockKg)],
        ['Số dòng lô', result.summary.lotCount],
        ['Số cảnh báo', result.summary.warningCount],
        ['Thời điểm tính', result.calculatedAt],
        ['Nguồn dữ liệu', 'Sổ giao dịch trực tiếp và tồn mở đầu đã chốt'],
        [
          'Quy tắc làm tròn',
          'Cộng decimal chính xác, làm tròn half-up về VND nguyên ở từng lô; tổng bằng tổng các dòng đã làm tròn.'
        ]
      ];
      const detailRows = result.rows.map((row) => ({
        'Mã đơn': excelSafeText(row.orderCode),
        'Mặt hàng': excelSafeText(row.goodsDescription),
        Hub: excelSafeText(`${result.hub.code} • ${result.hub.name}`),
        'Ngày nhập lô': row.inboundDate,
        'Phiếu nhập': excelSafeText(row.inboundInvoiceCode),
        'Lượng nhập (kg)': numericCell(row.receivedWeightKg),
        'Lượng xuất đến ngày kết thúc (kg)': numericCell(row.exportedWeightKg),
        'Tồn đến ngày kết thúc (kg)': numericCell(row.remainingWeightKg),
        'Ngày lưu trong kỳ': row.selectedStoredDays,
        'Ngày miễn phí áp dụng': excelSafeText(row.freeDaysSummary),
        'Ngày tính phí trong kỳ': row.selectedBillableDays,
        'Đơn giá VND/tấn/ngày': excelSafeText(row.rateSummary),
        'Phí lưu kho (VND)': row.qualityStatus === 'OK' ? row.feeVnd : null,
        'Đối soát': row.qualityStatus === 'OK' ? 'Khớp' : 'Cần đối soát',
        'Ghi chú': excelSafeText(row.warning)
      }));
      const outboundRows = result.outboundAllocations.map((row) => ({
        'Mã đơn': excelSafeText(row.orderCode),
        Hub: excelSafeText(`${result.hub.code} • ${result.hub.name}`),
        'Ngày xuất': row.outboundDate,
        'Loại xuất': row.outboundType === 'TRANSFER' ? 'Chuyển Hub' : 'Xuất kho',
        'Phiếu xuất': excelSafeText(row.invoiceCode),
        'Mã chuyến': excelSafeText(row.tripCode),
        'Ngày nhập lô FIFO': row.inboundDate,
        'Khối lượng phân bổ (kg)': numericCell(row.allocatedWeightKg)
      }));
      const dailyRows = result.dailyCharges.map((row) => ({
        'Mã đơn': excelSafeText(row.orderCode),
        Hub: excelSafeText(`${result.hub.code} • ${result.hub.name}`),
        'Ngày tính phí': row.chargeDate,
        'Ngày nhập lô': row.inboundDate,
        'Tuổi lô (ngày)': row.lotAgeDays,
        'Ngày miễn phí': row.freeDays,
        'Khối lượng chịu phí (kg)': numericCell(row.weightKg),
        'Đơn giá (VND/tấn/ngày)': numericCell(row.feePerTonDay),
        'Phí chính xác trước làm tròn (VND)': numericCell(row.exactFeeVnd)
      }));
      const warnings = result.warnings.map((item) => ({
        'Mã đơn': excelSafeText(item.orderCode),
        'Nội dung cần đối soát': excelSafeText(item.message)
      }));
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), 'Tong_hop');
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(detailRows), 'Chi_tiet_lo');
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(outboundRows),
        'Lan_xuat_FIFO'
      );
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(dailyRows), 'Phi_theo_ngay');
      if (warnings.length)
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(warnings), 'Can_doi_soat');
      XLSX.writeFile(workbook, `Bao_cao_phi_luu_kho_${result.hub.code}_${fromDate}_${toDate}.xlsx`);
    } catch (error) {
      showApiErrorToast(error, 'Không thể xuất bảng tính.');
    } finally {
      setExporting(false);
    }
  };

  const pageCount = report?.pagination?.pageCount ?? 0;

  return (
    <PageContainer
      pageTitle='Báo cáo phí lưu kho'
      pageDescription='Đối soát lượng nhập, xuất, tồn và phí theo từng lô hàng tại Hub.'
      pageHeaderAction={
        isSuperAdmin ? (
          <Link
            href='/dashboard/admin/storage-fees'
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <IconSettings className='size-4' />
            Cấu hình phí
          </Link>
        ) : undefined
      }
    >
      <div className='min-w-0 space-y-2'>
        <section
          aria-label='Bộ lọc báo cáo'
          className='flex flex-wrap items-end gap-2 rounded-md border bg-card p-2'
        >
          {isSuperAdmin ? (
            <div className='min-w-56 flex-1'>
              <label htmlFor='storage-fee-hub' className='mb-1 block text-xs font-medium'>
                Hub
              </label>
              <select
                id='storage-fee-hub'
                value={hubId}
                onChange={(event) => {
                  setReport(null);
                  setHubId(event.target.value);
                  setPage(1);
                }}
                className='h-8 w-full rounded-md border bg-background px-2 text-xs'
              >
                <option value=''>Chọn Hub</option>
                {hubs.map((hub) => (
                  <option key={hub.id} value={hub.id}>
                    {hub.code} • {hub.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className='min-w-56 flex-1'>
              <label className='mb-1 block text-xs font-medium'>Phạm vi kho</label>
              <div className='flex h-8 items-center rounded-md border bg-muted/30 px-2 text-xs'>
                {user?.hub?.name
                  ? `${user.hub.code ? `${user.hub.code} • ` : ''}${user.hub.name}`
                  : 'Hub được gán cho tài khoản'}
              </div>
            </div>
          )}
          <div>
            <label htmlFor='storage-fee-from' className='mb-1 block text-xs font-medium'>
              Từ ngày tính phí
            </label>
            <Input
              id='storage-fee-from'
              type='date'
              value={fromDate}
              max={today}
              onChange={(event) => {
                setReport(null);
                setFromDate(event.target.value);
                setPage(1);
              }}
              className='h-8 w-40 text-xs'
            />
          </div>
          <div>
            <label htmlFor='storage-fee-to' className='mb-1 block text-xs font-medium'>
              Đến ngày
            </label>
            <Input
              id='storage-fee-to'
              type='date'
              value={toDate}
              max={today}
              onChange={(event) => {
                setReport(null);
                setToDate(event.target.value);
                setPage(1);
              }}
              className='h-8 w-40 text-xs'
            />
          </div>
          <div className='min-w-44 flex-1'>
            <label htmlFor='storage-fee-search' className='mb-1 block text-xs font-medium'>
              Mã đơn
            </label>
            <Input
              id='storage-fee-search'
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') applyFilters();
              }}
              placeholder='Tìm mã đơn'
              className='h-8 text-xs'
            />
          </div>
          <Button size='sm' onClick={applyFilters} disabled={loading}>
            Lọc báo cáo
          </Button>
          <Button
            size='sm'
            variant='outline'
            onClick={() => {
              setReport(null);
              setReloadKey((value) => value + 1);
            }}
            disabled={loading}
            aria-label='Làm mới báo cáo'
          >
            <IconRefresh className='size-4' />
          </Button>
          <Button
            size='sm'
            variant='outline'
            onClick={exportExcel}
            disabled={!hubId || !report || loading || exporting}
          >
            <IconDownload className='mr-1 size-4' />
            {exporting ? 'Đang xuất…' : 'Xuất Excel'}
          </Button>
        </section>

        {report && (
          <>
            <section
              aria-label='Tổng quan phí lưu kho'
              className='grid grid-cols-2 gap-2 xl:grid-cols-4'
            >
              <Metric
                label='Tổng phí trong kỳ'
                value={`${moneyFormat.format(report.summary.totalFeeVnd)} ₫`}
              />
              <Metric
                label='Tồn hiện tại'
                value={`${numberFormat.format(Number(report.summary.currentStockKg))} kg`}
              />
              <Metric
                label='Số lô trong báo cáo'
                value={numberFormat.format(report.summary.lotCount)}
              />
              <Metric
                label='Cần đối soát'
                value={numberFormat.format(report.summary.warningCount)}
                alert={report.summary.warningCount > 0}
              />
            </section>

            {report.warnings.length > 0 && (
              <section
                className='rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950'
                aria-label='Dữ liệu cần đối soát'
              >
                <h2 className='font-semibold'>Có giao dịch cần đối soát</h2>
                <ul className='mt-1 max-h-60 list-inside list-disc overflow-y-auto'>
                  {report.warnings.map((warning) => (
                    <li key={`${warning.orderId}-${warning.message}`}>
                      <span className='font-medium'>{warning.orderCode}:</span> {warning.message}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section
              aria-label='Chi tiết các lô hàng'
              className='min-w-0 overflow-hidden rounded-md border bg-card'
            >
              <div className='flex flex-wrap items-center justify-between gap-2 border-b p-2 text-xs'>
                <p className='font-medium'>
                  {report.hub.name} · {report.period.fromDate} – {report.period.toDate}
                </p>
                <p className='text-muted-foreground'>
                  Tính lúc{' '}
                  {new Date(report.calculatedAt).toLocaleString('vi-VN', {
                    timeZone: 'Asia/Ho_Chi_Minh'
                  })}
                </p>
              </div>
              {loading ? (
                <div className='p-2 text-xs text-muted-foreground' role='status'>
                  Đang tải báo cáo…
                </div>
              ) : report.rows.length === 0 ? (
                <div className='p-6 text-center text-sm text-muted-foreground'>
                  Không có lô hàng trong kỳ đã chọn.
                </div>
              ) : (
                <div className='max-w-full overflow-x-auto'>
                  <table className='w-full min-w-[1480px] border-collapse text-left text-[10px]'>
                    <thead className='sticky top-0 z-10 bg-muted text-muted-foreground'>
                      <tr>
                        {[
                          'Mã đơn',
                          'Mặt hàng',
                          'Ngày nhập',
                          'Phiếu nhập',
                          'Nhập (kg)',
                          'Xuất (kg)',
                          'Tồn (kg)',
                          'Ngày lưu',
                          'Ngày miễn phí',
                          'Ngày tính phí',
                          'Đơn giá (VND/tấn/ngày)',
                          'Phí (VND)',
                          'Đối soát'
                        ].map((label) => (
                          <th
                            key={label}
                            className='whitespace-nowrap border-b px-1.5 py-1 font-semibold'
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row) => (
                        <tr key={row.lotKey} className='border-b last:border-0 hover:bg-muted/40'>
                          <td className='whitespace-nowrap px-1.5 py-1 font-mono font-bold text-[11px]'>
                            {row.orderCode}
                          </td>
                          <td
                            className='max-w-48 truncate px-1.5 py-1'
                            title={row.goodsDescription ?? ''}
                          >
                            {row.goodsDescription || '—'}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1'>{row.inboundDate}</td>
                          <td className='whitespace-nowrap px-1.5 py-1'>
                            {row.inboundInvoiceCode ||
                              (row.lotKey.startsWith('opening-') ? 'Tồn đầu kỳ bật phí' : '—')}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right'>
                            {numberFormat.format(Number(row.receivedWeightKg))}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right'>
                            {numberFormat.format(Number(row.exportedWeightKg))}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right'>
                            {numberFormat.format(Number(row.remainingWeightKg))}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right'>
                            {row.selectedStoredDays}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1'>
                            {row.freeDaysSummary || '—'}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right'>
                            {row.selectedBillableDays}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1'>
                            {row.rateSummary || '—'}
                          </td>
                          <td className='whitespace-nowrap px-1.5 py-1 text-right font-semibold'>
                            {row.qualityStatus === 'OK' ? moneyFormat.format(row.feeVnd) : '—'}
                          </td>
                          <td className='px-1.5 py-1'>
                            {row.qualityStatus === 'OK' ? (
                              <Badge variant='outline'>Khớp</Badge>
                            ) : (
                              <Badge variant='destructive'>Cần đối soát</Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className='flex items-center justify-between border-t p-2 text-xs'>
                <span>
                  {report.pagination?.total ?? report.rows.length} lô · Tổng kỳ{' '}
                  {moneyFormat.format(report.summary.totalFeeVnd)} ₫
                </span>
                <div className='flex items-center gap-1.5'>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((value) => value - 1)}
                  >
                    Trước
                  </Button>
                  <span>
                    Trang {page} / {Math.max(1, pageCount)}
                  </span>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={pageCount === 0 || page >= pageCount || loading}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    Sau
                  </Button>
                </div>
              </div>
            </section>
            <p className='text-[10px] text-muted-foreground'>
              Dữ liệu tính trực tiếp từ sổ giao dịch và tồn mở đầu đã chốt. Phí từng lô được làm
              tròn half-up về VND nguyên; tổng là tổng các dòng lô đã làm tròn.
            </p>
          </>
        )}
      </div>
    </PageContainer>
  );
}

function Metric({
  label,
  value,
  alert = false
}: {
  label: string;
  value: string;
  alert?: boolean;
}) {
  return (
    <div className='min-w-0 rounded-md border bg-card p-2'>
      <p className='text-[10px] text-muted-foreground'>{label}</p>
      <p className={`mt-1 truncate text-base font-semibold ${alert ? 'text-amber-700' : ''}`}>
        {value}
      </p>
    </div>
  );
}
