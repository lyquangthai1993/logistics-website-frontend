'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  IconSearch,
  IconBuildingWarehouse,
  IconPrinter,
  IconLoader2,
  IconRefresh,
  IconTrash,
  IconEye,
  IconX,
  IconTruck,
  IconFileSpreadsheet,
  IconUpload
} from '@tabler/icons-react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import { useAuthStore } from '@/stores/use-auth-store';
import { tokenManager } from '@/lib/token-manager';
import {
  PalletLabelA4Modal,
  PalletLabelData
} from '@/features/warehouse/components/pallet-label-a4-modal';
import {
  WarehouseWaybillDetailModal,
  WaybillDetailData
} from '@/features/warehouse/components/warehouse-waybill-detail-modal';
import { WarehouseHubFilterSelect } from '@/features/warehouse/components/warehouse-hub-filter-select';
import { toast } from 'sonner';
import { showApiErrorToast } from '@/lib/api-error';
import PageContainer from '@/components/layout/page-container';
import { renderWarehouseOrderStatusBadge } from '@/features/warehouse/components/warehouse-tables/columns';
import { TablePaginationBar } from '@/components/ui/table/table-pagination-bar';
import { AdminOrdersMetricsSummaryRow } from '@/features/warehouse/components/admin-orders-metrics-summary-row';
import { formatNumber } from '@/lib/utils';
import { extractVietnamProvince } from '@/features/warehouse/lib/vietnam-provinces';

function getInitialOrderSearch(): string {
  if (typeof window === 'undefined') return '';
  return (new URLSearchParams(window.location.search).get('search') || '').trim();
}

function getInitialDateFilter(key: 'fromDate' | 'toDate'): string {
  if (typeof window === 'undefined') return '';
  const value = new URLSearchParams(window.location.search).get(key) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function getCurrentMonthRange(): { fromDate: string; toDate: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(year, now.getMonth() + 1, 0).getDate();
  return {
    fromDate: `${year}-${month}-01`,
    toDate: `${year}-${month}-${String(lastDay).padStart(2, '0')}`
  };
}

function getBusinessToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function getCurrentMonthToDateRange(): { fromDate: string; toDate: string } {
  const today = getBusinessToday();
  return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
}

function formatExportPeriodDate(date: string): string {
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : date;
}

function addExportPeriodHeader(sheet: XLSX.WorkSheet, label: string) {
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
  const existingMerges = sheet['!merges'] || [];
  for (let row = range.e.r; row >= range.s.r; row -= 1) {
    for (let column = range.e.c; column >= range.s.c; column -= 1) {
      const currentAddress = XLSX.utils.encode_cell({ r: row, c: column });
      const cell = sheet[currentAddress];
      if (!cell) continue;
      sheet[XLSX.utils.encode_cell({ r: row + 1, c: column })] = cell;
      delete sheet[currentAddress];
    }
  }

  const headerAddress = XLSX.utils.encode_cell({ r: range.s.r, c: range.s.c });
  sheet[headerAddress] = { t: 's', v: label };
  sheet['!ref'] = XLSX.utils.encode_range({
    s: range.s,
    e: { r: range.e.r + 1, c: range.e.c }
  });
  sheet['!merges'] = [
    ...existingMerges.map(({ s, e }) => ({
      s: { ...s, r: s.r + 1 },
      e: { ...e, r: e.r + 1 }
    })),
    { s: range.s, e: { r: range.s.r, c: range.e.c } }
  ];
  if (sheet['!autofilter']?.ref) {
    const autoFilterRange = XLSX.utils.decode_range(sheet['!autofilter'].ref);
    autoFilterRange.s.r += 1;
    autoFilterRange.e.r += 1;
    sheet['!autofilter'].ref = XLSX.utils.encode_range(autoFilterRange);
  }
}

function resolveOrderProvince(order: any): string {
  const directProvince =
    order.province || order.destinationHubEntity?.city || order.destinationProvince;
  if (directProvince) return String(directProvince).trim();

  return (
    extractVietnamProvince(
      order.originalDestination ||
        order.destinationHub ||
        order.route ||
        order.deliveryAddress ||
        ''
    ) || ''
  );
}

export default function WarehouseOrdersPage() {
  const user = useAuthStore((state) => state.user);
  const currentHubName = user?.hub?.name;
  const isAdmin =
    user?.role === 'SUPER_ADMIN' ||
    (user?.role as any)?.id === 1 ||
    (user?.role as any)?.name === 'SUPER_ADMIN';

  const [search, setSearch] = useState(getInitialOrderSearch);
  const [appliedSearch, setAppliedSearch] = useState(getInitialOrderSearch);
  const [fromDate, setFromDate] = useState(getInitialDateFilter('fromDate'));
  const [toDate, setToDate] = useState(getInitialDateFilter('toDate'));
  const [datePreset, setDatePreset] = useState('');

  const syncSearchToUrl = useCallback((value: string) => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const clean = value.trim();
    if (clean) {
      sp.set('search', clean);
    } else {
      sp.delete('search');
      sp.delete('q');
    }
    sp.delete('page');
    const qs = sp.toString();
    window.history.replaceState(
      null,
      '',
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  const handleSearchSubmit = () => {
    setPage(1);
    const clean = search.trim();
    setAppliedSearch(clean);
    syncSearchToUrl(clean);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSearchSubmit();
    }
  };

  const handleClearSearch = () => {
    setSearch('');
    setAppliedSearch('');
    setPage(1);
    syncSearchToUrl('');
  };

  const syncDateFilterToUrl = useCallback((nextFromDate: string, nextToDate: string) => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (nextFromDate) sp.set('fromDate', nextFromDate);
    else sp.delete('fromDate');
    if (nextToDate) sp.set('toDate', nextToDate);
    else sp.delete('toDate');
    sp.delete('page');
    const qs = sp.toString();
    window.history.replaceState(
      null,
      '',
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  const applyDateFilter = useCallback(
    (nextFromDate: string, nextToDate: string, preset = '') => {
      if (nextFromDate && nextToDate && nextFromDate > nextToDate) {
        toast.error('Ngày bắt đầu không được lớn hơn ngày kết thúc');
        return;
      }
      setFromDate(nextFromDate);
      setToDate(nextToDate);
      setDatePreset(preset);
      setPage(1);
      syncDateFilterToUrl(nextFromDate, nextToDate);
    },
    [syncDateFilterToUrl]
  );

  const handleDatePresetChange = (preset: string) => {
    if (preset === 'THIS_MONTH') {
      const range = getCurrentMonthRange();
      applyDateFilter(range.fromDate, range.toDate, preset);
      return;
    }
    setDatePreset('');
  };

  const effectiveSearch = appliedSearch.trim();
  const abortControllerRef = useRef<AbortController | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [hubId, setHubId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const h = new URLSearchParams(window.location.search).get('hubId');
      if (h && /^\d+$/.test(h) && Number(h) > 0) return h;
    }
    return 'ALL';
  });

  // State lưu trữ tổng số lượng, số kg, số khối theo Hub hiện tại.
  const [adminTotals, setAdminTotals] = useState<{
    quantity: number;
    weightKg: number;
    volumeCbm: number;
  }>({ quantity: 0, weightKg: 0, volumeCbm: 0 });
  const [isLoadingAdminTotals, setIsLoadingAdminTotals] = useState(false);
  const [adminTotalsUpdatedAt, setAdminTotalsUpdatedAt] = useState<Date | null>(null);

  const handleHubIdChange = useCallback((newHubId: string) => {
    const normalized = newHubId && newHubId !== 'ALL' ? String(newHubId) : 'ALL';
    setHubId(normalized);
    setPage(1);
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (normalized !== 'ALL') {
        sp.set('hubId', normalized);
      } else {
        sp.delete('hubId');
      }
      const qs = sp.toString();
      const newUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      window.history.replaceState(null, '', newUrl);
    }
  }, []);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [data, setData] = useState<any[]>([]);
  const [meta, setMeta] = useState<{
    total: number;
    totalPages: number;
    allCount?: number;
    storedCount?: number;
    draftCount?: number;
    dispatchedCount?: number;
  }>({ total: 0, totalPages: 1 });
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [storageExportRange, setStorageExportRange] = useState(getCurrentMonthToDateRange);
  const [showStorageExportRange, setShowStorageExportRange] = useState(false);
  const [printData, setPrintData] = useState<PalletLabelData | null>(null);

  // Waybill Detail Modal State
  const [selectedWaybill, setSelectedWaybill] = useState<WaybillDetailData | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  const openWaybillDetail = useCallback((target: any) => {
    setSelectedWaybill(target);
    setIsDetailModalOpen(true);
  }, []);

  // Delete draft handler
  const handleDeleteDraft = async (id: number, code: string) => {
    if (!confirm(`Bạn có chắc chắn muốn xóa đơn hàng nháp "${code}" không?`)) return;
    try {
      const token = tokenManager.getAccessToken();
      const res = await fetch(`/api/v1/orders/${id}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: res.statusText }));
        throw { response: { data: err, status: res.status } };
      }
      toast.success(`Đã xóa đơn hàng nháp ${code} thành công`);
      fetchOrders();
    } catch (err: any) {
      showApiErrorToast(err, 'Không thể xóa đơn hàng');
    }
  };

  /** Chuyển đổi tên có dấu thành không dấu và định dạng slug cho tên file */
  const normalizeNoDiacritics = (str: string) => {
    return str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
  };

  /** Xử lý xuất danh sách đơn hàng theo trạng thái Tab đang chọn ra file Excel */
  const handleExportStoredOrdersExcel = async (feePeriod?: { fromDate: string; toDate: string }) => {
    if (isExporting) return;
    setIsExporting(true);

    const getTabReportConfig = () => {
      switch (statusFilter) {
        case 'INBOUND':
          return {
            titleSuffix: 'LƯU KHO',
            fileSlug: 'luu_kho',
            sheetName: 'Đơn Hàng Lưu Kho',
            toastDesc: 'lưu kho'
          };
        case 'COMPLETED_INBOUND':
          return {
            titleSuffix: 'ĐÃ XUẤT KHO',
            fileSlug: 'da_xuat_kho',
            sheetName: 'Đơn Hàng Đã Xuất',
            toastDesc: 'đã xuất kho'
          };
        case 'DRAFT':
          return {
            titleSuffix: 'ĐƠN NHÁP',
            fileSlug: 'don_nhap',
            sheetName: 'Đơn Hàng Nháp',
            toastDesc: 'đơn nháp'
          };
        default:
          return {
            titleSuffix: 'TỔNG HỢP TẤT CẢ',
            fileSlug: 'tat_ca',
            sheetName: 'Tất Cả Đơn Hàng',
            toastDesc: 'tổng hợp'
          };
      }
    };

    const tabConfig = getTabReportConfig();
    const toastId = toast.loading(`Đang khởi tạo dữ liệu báo cáo ${tabConfig.toastDesc}...`);

    try {
      const token = tokenManager.getAccessToken();
      const query = new URLSearchParams({
        groupBy: 'orderCode',
        isExport: 'true',
        limit: '5000',
        ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
        ...(effectiveSearch ? { search: effectiveSearch } : {}),
        ...(isAdmin && fromDate ? { fromDate } : {}),
        ...(isAdmin && toDate ? { toDate } : {}),
        ...(hubId && hubId !== 'ALL' ? { hubId } : {})
      });

      const res = await fetch(`/api/v1/warehouse/orders?${query.toString()}`, {
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw { response: { data: errJson, status: res.status } };
      }

      const resData = await res.json();
      const orders: any[] = resData?.data ?? [];

      let storageFeeRows: any[][] = [];
      const storageFeeWarnings: any[][] = [['HUB', 'MÃ VẬN ĐƠN', 'LÝ DO CẦN ĐỐI SOÁT']];
      if (statusFilter === 'INBOUND' && feePeriod) {
        const feeHeaders = [
          'HUB', 'MÃ VẬN ĐƠN', 'MÃ LÔ FIFO', 'NGÀY NHẬP LÔ', 'NGÀY TÍNH PHÍ',
          'SỐ NGÀY LƯU TÍNH ĐẾN NGÀY ĐÓ', 'SỐ NGÀY MIỄN PHÍ', 'SỐ NGÀY TÍNH PHÍ',
          'KHỐI LƯỢNG TÍNH PHÍ (KG)', 'ĐƠN GIÁ (VND/TẤN/NGÀY)',
          'PHÍ CHÍNH XÁC TRƯỚC LÀM TRÒN (VND)', 'TRẠNG THÁI / GHI CHÚ'
        ];
        const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
        let hubs: Array<{ id: number; name: string }> = [];
        if (hubId && hubId !== 'ALL') {
          hubs = [{ id: Number(hubId), name: currentHubName || `Hub ${hubId}` }];
        } else if (isAdmin) {
          const hubsResponse = await fetch('/api/v1/hubs/active', { headers });
          if (!hubsResponse.ok) throw new Error('Không tải được danh sách Hub để tính phí lưu kho.');
          const hubsPayload = await hubsResponse.json();
          const activeHubs = hubsPayload?.data?.data ?? hubsPayload?.data ?? hubsPayload;
          hubs = Array.isArray(activeHubs) ? activeHubs.map((h: any) => ({ id: Number(h.id), name: String(h.name || `Hub ${h.id}`) })) : [];
        } else {
          const ownHubId = Number(user?.hubId ?? user?.hub?.id);
          if (ownHubId) hubs = [{ id: ownHubId, name: currentHubName || `Hub ${ownHubId}` }];
          else hubs = [{ id: 0, name: currentHubName || 'Hub của tôi' }];
        }

        const feeResults: Array<{ hub: any; unavailable: string; rows: any[]; dailyCharges: any[]; warnings: any[] }> = [];
        for (let offset = 0; offset < hubs.length; offset += 3) {
          const hubBatch = hubs.slice(offset, offset + 3);
          const batchResults = await Promise.all(hubBatch.map(async (hub) => {
            const feeQuery = new URLSearchParams({ fromDate: feePeriod.fromDate, toDate: feePeriod.toDate });
            if (hub.id > 0) feeQuery.set('hubId', String(hub.id));
          const feeResponse = await fetch(`/api/v1/warehouse/storage-fees/export?${feeQuery}`, { headers });
          if (!feeResponse.ok) {
            const errorPayload = await feeResponse.json().catch(() => ({}));
            const detail = errorPayload?.message || errorPayload?.data?.message || '';
            if (feeResponse.status === 409) {
              return { hub, unavailable: detail || 'Hub chưa bật theo dõi phí lưu kho.', rows: [] as any[], dailyCharges: [] as any[], warnings: [] as any[] };
            }
            throw new Error(detail || `Không thể tải dữ liệu phí lưu kho của ${hub.name}.`);
          }
          const payload = await feeResponse.json();
          const report = payload?.data?.data ?? payload?.data ?? payload;
          return {
            hub: report.hub || hub,
            unavailable: '',
            rows: Array.isArray(report.rows) ? report.rows : [],
            dailyCharges: Array.isArray(report.dailyCharges) ? report.dailyCharges : [],
            warnings: Array.isArray(report.warnings) ? report.warnings : []
          };
          }));
          feeResults.push(...batchResults);
        }
        storageFeeRows = [feeHeaders];
        for (const result of feeResults) {
          for (const warning of result.warnings) storageFeeWarnings.push([result.hub.name, warning.orderCode, warning.message]);
          if (result.unavailable) {
            storageFeeRows.push([result.hub.name, '', '', '', '', '', '', '', '', '', '', `CHƯA KHẢ DỤNG: ${result.unavailable}`]);
            continue;
          }
          for (const charge of result.dailyCharges) {
            storageFeeRows.push([
              result.hub.name,
              charge.orderCode,
              charge.lotKey,
              charge.inboundDate,
              charge.chargeDate,
              Number(charge.lotAgeDays) || 0,
              Number(charge.freeDays) || 0,
              1,
              Number(charge.weightKg) || 0,
              Number(charge.feePerTonDay) || 0,
              Number(charge.exactFeeVnd) || 0,
              ''
            ]);
          }
        }
        const detailRows = storageFeeRows.slice(1).filter((row) => row[1]);
        const unavailableRows = storageFeeRows.slice(1).filter((row) => !row[1]);
        detailRows.sort((a, b) =>
          String(a[1]).localeCompare(String(b[1]), 'vi') ||
          String(a[4]).localeCompare(String(b[4])) ||
          String(a[3]).localeCompare(String(b[3])) ||
          String(a[2]).localeCompare(String(b[2]))
        );
        storageFeeRows = [feeHeaders, ...detailRows, ...unavailableRows];
      }

      const pad = (n: number) => String(n).padStart(2, '0');
      const now = new Date();
      const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;

      const hubTitle = currentHubName || user?.hub?.name || 'Tất cả các Hub';

      let stt = 1;
      const rows: any[][] = [];

      for (const order of orders) {
        const itemsToExport = [order];

        for (const item of itemsToExport) {
          const rawStock = Number(item.hubStock ?? item.remainingQuantity ?? 0);
          const rawTotal = Number(item.totalQuantity ?? 0);
          const total = Math.max(rawTotal, rawStock, 0);
          const stock = Math.max(0, Math.min(rawStock, total));

          if (stock <= 0 && itemsToExport.length > 1 && statusFilter === 'INBOUND') {
            continue;
          }

          const itemWeight = Number(item.totalWeight ?? 0);
          const itemVolume = Number(item.totalVolume ?? 0);

          // Inbound Vehicle License Plate (Cột D: Biển số xe nhập)
          const inboundPlateDisplay =
            item.inboundLicensePlate ||
            order.inboundLicensePlate ||
            item.vehicleLicensePlate ||
            order.vehicleLicensePlate ||
            (() => {
              const txs =
                ((item.inventoryTransactions || order.inventoryTransactions) as any[]) || [];
              const inTxs = txs
                .filter((t: any) => t.type === 'INBOUND')
                .toSorted(
                  (a: any, b: any) =>
                    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
                );
              return inTxs[0]?.licensePlate || null;
            })() ||
            (() => {
              const raw = item.inboundTripDisplay || order.inboundTripDisplay;
              if (!raw) return null;
              const m = raw.match(/\(([^)]+)\)/);
              return m ? m[1] : raw;
            })() ||
            '—';

          const inboundDateStr =
            item.inboundDate ||
            order.inboundDate ||
            item.updatedAt ||
            order.updatedAt ||
            item.createdAt ||
            order.createdAt;
          const destHubStr =
            item.originalDestination ||
            order.originalDestination ||
            item.destinationHubEntity?.name ||
            order.destinationHubEntity?.name ||
            item.destinationHub ||
            order.destinationHub ||
            item.deliveryAddress ||
            order.deliveryAddress ||
            '—';
          const provinceStr = resolveOrderProvince(item) || resolveOrderProvince(order) || '—';
          const apiRegion = item.destinationRegion || order.destinationRegion;
          const regionStr =
            apiRegion === 'N/A' ? 'CHƯA PHÂN MIỀN (N/A)' : apiRegion || 'CHƯA PHÂN MIỀN (N/A)';

          const resolvedStatus = (
            resolveDisplayStatus(item) ||
            resolveDisplayStatus(order) ||
            item.hubStatus ||
            order.hubStatus ||
            item.status ||
            order.status ||
            ''
          ).toUpperCase();

          const isDispatched =
            resolvedStatus === 'COMPLETED_INBOUND' ||
            resolvedStatus === 'DISPATCHED' ||
            resolvedStatus === 'OUT_FOR_DELIVERY' ||
            resolvedStatus === 'DELIVERED' ||
            resolvedStatus === 'COMPLETED_OUTBOUND' ||
            (stock === 0 &&
              (statusFilter === 'COMPLETED_INBOUND' ||
                Boolean(item.outboundDate || order.outboundDate)));

          let statusText = 'LƯU KHO';
          if (isDispatched) {
            statusText = 'ĐÃ XUẤT KHO';
          } else if (resolvedStatus === 'DRAFT') {
            statusText = 'ĐƠN NHÁP';
          } else if (
            resolvedStatus === 'PENDING_INBOUND' ||
            resolvedStatus === 'WAITING' ||
            resolvedStatus === 'PENDING'
          ) {
            statusText = 'CHỜ NHẬP KHO';
          } else if (resolvedStatus === 'IN_TRANSIT') {
            statusText = 'ĐANG VẬN CHUYỂN';
          }

          // RÀNG BUỘC SỐNG CÒN: Khi đơn ở trạng thái Lưu kho / Đơn nháp hoặc còn tồn kho > 0,
          // Cột M (Ngày xuất) và Cột N (Xe xuất) BẮT BUỘC ĐỂ TRỐNG ("")
          const isStored =
            !isDispatched &&
            (stock > 0 ||
              resolvedStatus === 'STORED' ||
              resolvedStatus === 'INBOUND' ||
              resolvedStatus === 'LUU_KHO' ||
              resolvedStatus === 'IN_WAREHOUSE' ||
              statusText === 'LƯU KHO' ||
              statusText === 'ĐƠN NHÁP' ||
              statusText === 'CHỜ NHẬP KHO');

          let outboundDateVal = '';
          let outboundTripVal = '';

          if (!isStored) {
            const rawOutboundDate = item.outboundDate || order.outboundDate;
            if (rawOutboundDate) {
              outboundDateVal = formatDate(rawOutboundDate);
            }

            const rawOutboundPlate =
              item.outboundLicensePlate ||
              order.outboundLicensePlate ||
              (() => {
                const txs =
                  ((item.inventoryTransactions || order.inventoryTransactions) as any[]) || [];
                const outTxs = txs
                  .filter((t: any) => t.type === 'OUTBOUND' || t.type === 'TRANSFER')
                  .toSorted(
                    (a: any, b: any) =>
                      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
                  );
                return outTxs[0]?.licensePlate || null;
              })() ||
              (() => {
                const raw = item.outboundTripDisplay || order.outboundTripDisplay;
                if (!raw) return null;
                const m = raw.match(/\(([^)]+)\)/);
                return m ? m[1] : raw;
              })() ||
              '';
            outboundTripVal = rawOutboundPlate || '';
          }

          let storageDaysVal = 0;
          if (item.storageDays !== undefined && item.storageDays !== null) {
            storageDaysVal = Number(item.storageDays);
          } else if (order.storageDays !== undefined && order.storageDays !== null) {
            storageDaysVal = Number(order.storageDays);
          } else {
            const inboundTime = inboundDateStr
              ? new Date(inboundDateStr).getTime()
              : new Date().getTime();
            if (!isStored && (item.outboundDate || order.outboundDate)) {
              const outTime = new Date(item.outboundDate || order.outboundDate).getTime();
              storageDaysVal = Math.max(
                0,
                Math.floor((outTime - inboundTime) / (1000 * 60 * 60 * 24))
              );
            } else {
              storageDaysVal = Math.max(
                0,
                Math.floor((Date.now() - inboundTime) / (1000 * 60 * 60 * 24))
              );
            }
          }
          if (isNaN(storageDaysVal) || storageDaysVal < 0) {
            storageDaysVal = 0;
          }

          rows.push([
            stt++, // Cột A: STT
            order.orderCode, // Cột B: MÃ VẬN ĐƠN
            formatDate(inboundDateStr), // Cột C: NGÀY NHẬP KHO
            inboundPlateDisplay || '—', // Cột D: BIỂN SỐ XE NHẬP HÀNG
            item.goodsDescription || order.goodsDescription || 'Hàng hóa tổng hợp', // Cột E: TÊN HÀNG HÓA
            stock, // Cột F: SỐ KIỆN TỒN KHO
            total, // Cột G: TỔNG KIỆN ĐƠN
            itemWeight, // Cột H: KHỐI LƯỢNG (KG)
            itemVolume, // Cột I: THỂ TÍCH (M³)
            destHubStr, // Cột J: ĐÍCH ĐẾN / ĐỊA CHỈ GIAO
            provinceStr, // Cột K: TỈNH / THÀNH PHỐ
            regionStr, // Cột L: KHU VỰC
            statusText, // Cột M: TRẠNG THÁI
            outboundDateVal, // Cột N: NGÀY XUẤT KHO
            outboundTripVal, // Cột O: CHUYẾN XE / BIỂN SỐ XE XUẤT HÀNG
            storageDaysVal // Cột P: SỐ NGÀY LƯU KHO
          ]);
        }
      }

      const totalOrdersCount = orders.length;

      const wsData: any[][] = [
        [
          'STT', // Cột A
          'MÃ VẬN ĐƠN', // Cột B
          'NGÀY NHẬP KHO', // Cột C
          'BIỂN SỐ XE NHẬP HÀNG', // Cột D
          'TÊN HÀNG HÓA', // Cột E
          'SỐ KIỆN TỒN KHO', // Cột F
          'TỔNG KIỆN ĐƠN', // Cột G
          'KHỐI LƯỢNG (KG)', // Cột H
          'THỂ TÍCH (M³)', // Cột I
          'ĐÍCH ĐẾN / ĐỊA CHỈ GIAO', // Cột J
          'TỈNH / THÀNH PHỐ', // Cột K
          'KHU VỰC', // Cột L
          'TRẠNG THÁI', // Cột M
          'NGÀY XUẤT KHO', // Cột N
          'BIỂN SỐ XE XUẤT HÀNG', // Cột O
          'SỐ NGÀY LƯU KHO' // Cột P
        ],
        ...rows
      ];

      const ws = XLSX.utils.aoa_to_sheet(wsData);
      ws['!cols'] = [
        { wch: 6 }, // A: STT
        { wch: 18 }, // B: MÃ VẬN ĐƠN
        { wch: 18 }, // C: NGÀY NHẬP KHO
        { wch: 20 }, // D: BIỂN SỐ XE NHẬP HÀNG
        { wch: 28 }, // E: TÊN HÀNG HÓA
        { wch: 14 }, // F: SỐ KIỆN TỒN KHO
        { wch: 14 }, // G: TỔNG KIỆN ĐƠN
        { wch: 15 }, // H: KHỐI LƯỢNG (KG)
        { wch: 15 }, // I: THỂ TÍCH (M³)
        { wch: 32 }, // J: ĐÍCH ĐẾN / ĐỊA CHỈ GIAO
        { wch: 18 }, // K: TỈNH / THÀNH PHỐ
        { wch: 22 }, // L: KHU VỰC
        { wch: 16 }, // M: TRẠNG THÁI
        { wch: 18 }, // N: NGÀY XUẤT KHO
        { wch: 20 }, // O: BIỂN SỐ XE XUẤT HÀNG
        { wch: 16 } // P: SỐ NGÀY LƯU KHO
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, tabConfig.sheetName);

      // ── Sheet 2 & Sheet 3: Thống kê theo ngày (Tương ứng Slide 2 & Slide 3 Báo cáo KPI) ──
      type DailyBucket = {
        dateLabel: string;
        sortKey: string;
        dayOfMonth: string;
        monthLabel: string;
        orderCodes: Set<string>;
        totalPackages: number;
        totalWeightKg: number;
        totalVolumeCbm: number;
      };
      const dailyMap = new Map<string, DailyBucket>();

      const parseDdMmYyyy = (rawDateCell: string) => {
        const clean = String(rawDateCell || '').trim();
        const m = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (m) {
          const dd = m[1].padStart(2, '0');
          const mm = m[2].padStart(2, '0');
          const yyyy = m[3];
          return {
            dateLabel: `${dd}/${mm}/${yyyy}`,
            sortKey: `${yyyy}-${mm}-${dd}`,
            dayOfMonth: `Ngày ${dd}/${mm}`,
            monthLabel: `Tháng ${mm}/${yyyy}`
          };
        }
        return {
          dateLabel: clean || 'Chưa xác định',
          sortKey: '9999-99-99',
          dayOfMonth: clean || '—',
          monthLabel: 'Khác'
        };
      };

      for (const r of rows) {
        const orderCodeCell = String(r[1] || '');
        const inboundDateCell = String(r[2] || '');
        const outboundDateCell = String(r[13] || '');
        const effectiveDateCell =
          statusFilter === 'COMPLETED_INBOUND' && outboundDateCell
            ? outboundDateCell
            : inboundDateCell || outboundDateCell;
        const parsedDate = parseDdMmYyyy(effectiveDateCell);
        const key = parsedDate.sortKey + '|' + parsedDate.dateLabel;
        let bucket = dailyMap.get(key);
        if (!bucket) {
          bucket = {
            dateLabel: parsedDate.dateLabel,
            sortKey: parsedDate.sortKey,
            dayOfMonth: parsedDate.dayOfMonth,
            monthLabel: parsedDate.monthLabel,
            orderCodes: new Set<string>(),
            totalPackages: 0,
            totalWeightKg: 0,
            totalVolumeCbm: 0
          };
          dailyMap.set(key, bucket);
        }
        if (orderCodeCell) {
          bucket.orderCodes.add(orderCodeCell);
        }
        bucket.totalPackages += Number(r[6]) || 0;
        bucket.totalWeightKg += Number(r[7]) || 0;
        bucket.totalVolumeCbm += Number(r[8]) || 0;
      }

      const sortedDaily = Array.from(dailyMap.values()).toSorted((a, b) =>
        a.sortKey.localeCompare(b.sortKey)
      );

      const totalDailyOrders = sortedDaily.reduce((s, d) => s + d.orderCodes.size, 0);
      const totalDailyPackages = sortedDaily.reduce((s, d) => s + d.totalPackages, 0);
      const totalDailyCbm =
        Math.round(sortedDaily.reduce((s, d) => s + d.totalVolumeCbm, 0) * 100) / 100;
      const totalDailyKg =
        Math.round(sortedDaily.reduce((s, d) => s + d.totalWeightKg, 0) * 100) / 100;
      const totalDailyTons = Math.round((totalDailyKg / 1000) * 1000) / 1000;
      const daysCount = sortedDaily.length || 1;
      const avgDailyCbm = Math.round((totalDailyCbm / daysCount) * 100) / 100;
      const avgDailyKg = Math.round((totalDailyKg / daysCount) * 100) / 100;

      // Sheet 2: Slide 2 - Thống kê Sản lượng CBM theo ngày
      const slide2Rows: any[][] = sortedDaily.map((d, idx) => [
        idx + 1,
        d.dateLabel,
        d.dayOfMonth,
        d.orderCodes.size,
        d.totalPackages,
        Math.round(d.totalVolumeCbm * 100) / 100,
        Math.round(d.totalWeightKg * 100) / 100
      ]);

      const wsSlide2Data: any[][] = [
        [
          'STT',
          'NGÀY CẬP NHẬT',
          'NGÀY TRONG THÁNG',
          'SỐ ĐƠN HÀNG',
          'TỔNG SỐ KIỆN',
          'SẢN LƯỢNG CBM (M³)',
          'KHỐI LƯỢNG (KG)'
        ],
        ...slide2Rows,
        [
          '',
          'TỔNG SẢN LƯỢNG (CBM)',
          `${sortedDaily.length} ngày`,
          totalDailyOrders,
          totalDailyPackages,
          totalDailyCbm,
          totalDailyKg
        ],
        ['', 'TRUNG BÌNH CBM/NGÀY', '', '', '', avgDailyCbm, avgDailyKg]
      ];
      const wsSlide2 = XLSX.utils.aoa_to_sheet(wsSlide2Data);
      wsSlide2['!cols'] = [
        { wch: 6 },
        { wch: 22 },
        { wch: 18 },
        { wch: 15 },
        { wch: 16 },
        { wch: 20 },
        { wch: 18 }
      ];
      XLSX.utils.book_append_sheet(wb, wsSlide2, 'Slide 2 - CBM Theo Ngày');

      // Sheet 3: Slide 3 - Thống kê Số Khối (CBM) & Số Tấn theo ngày / tháng
      const monthlyMap = new Map<
        string,
        {
          monthLabel: string;
          days: number;
          ordersCount: number;
          totalPackages: number;
          totalCbm: number;
          totalKg: number;
        }
      >();
      for (const d of sortedDaily) {
        const mBucket = monthlyMap.get(d.monthLabel) || {
          monthLabel: d.monthLabel,
          days: 0,
          ordersCount: 0,
          totalPackages: 0,
          totalCbm: 0,
          totalKg: 0
        };
        mBucket.days += 1;
        mBucket.ordersCount += d.orderCodes.size;
        mBucket.totalPackages += d.totalPackages;
        mBucket.totalCbm += d.totalVolumeCbm;
        mBucket.totalKg += d.totalWeightKg;
        monthlyMap.set(d.monthLabel, mBucket);
      }

      const slide3DailyRows: any[][] = sortedDaily.map((d, idx) => [
        idx + 1,
        d.dateLabel,
        d.monthLabel,
        d.orderCodes.size,
        d.totalPackages,
        Math.round(d.totalVolumeCbm * 100) / 100,
        Math.round((d.totalWeightKg / 1000) * 1000) / 1000,
        Math.round(d.totalWeightKg * 100) / 100
      ]);

      const slide3MonthlyRows: any[][] = Array.from(monthlyMap.values()).map((m, idx) => [
        idx + 1,
        m.monthLabel,
        m.days,
        m.ordersCount,
        m.totalPackages,
        Math.round(m.totalCbm * 100) / 100,
        Math.round((m.totalKg / 1000) * 1000) / 1000,
        Math.round(m.totalKg * 100) / 100
      ]);

      const wsSlide3Data: any[][] = [
        [
          'STT',
          'NGÀY CẬP NHẬT',
          'THÁNG',
          'SỐ ĐƠN HÀNG',
          'TỔNG SỐ KIỆN',
          'SỐ KHỐI (CBM)',
          'SỐ TẤN (TẤN)',
          'KHỐI LƯỢNG (KG)'
        ],
        ...slide3DailyRows,
        [
          '',
          'TỔNG CỘNG THEO NGÀY',
          `${sortedDaily.length} ngày`,
          totalDailyOrders,
          totalDailyPackages,
          totalDailyCbm,
          totalDailyTons,
          totalDailyKg
        ],
        [],
        [
          'STT',
          'THÁNG',
          'SỐ NGÀY PHÁT SINH',
          'SỐ ĐƠN HÀNG',
          'TỔNG SỐ KIỆN',
          'SỐ KHỐI (CBM)',
          'SỐ TẤN (TẤN)',
          'KHỐI LƯỢNG (KG)'
        ],
        ...slide3MonthlyRows
      ];
      const wsSlide3 = XLSX.utils.aoa_to_sheet(wsSlide3Data);
      wsSlide3['!cols'] = [
        { wch: 6 },
        { wch: 22 },
        { wch: 18 },
        { wch: 15 },
        { wch: 16 },
        { wch: 18 },
        { wch: 16 },
        { wch: 18 }
      ];
      XLSX.utils.book_append_sheet(wb, wsSlide3, 'Slide 3 - Khối & Tấn Theo Ngày');

      if (statusFilter === 'INBOUND' && feePeriod) {
        const feeSheet = XLSX.utils.aoa_to_sheet(storageFeeRows);
        feeSheet['!cols'] = [
          { wch: 24 }, { wch: 22 }, { wch: 24 }, { wch: 16 }, { wch: 16 },
          { wch: 28 }, { wch: 18 }, { wch: 18 }, { wch: 24 }, { wch: 26 }, { wch: 38 }, { wch: 48 }
        ];
        XLSX.utils.book_append_sheet(wb, feeSheet, 'Tạm tính phí lưu kho');
        if (storageFeeWarnings.length > 1) {
          const warningSheet = XLSX.utils.aoa_to_sheet(storageFeeWarnings);
          warningSheet['!cols'] = [{ wch: 24 }, { wch: 24 }, { wch: 80 }];
          XLSX.utils.book_append_sheet(wb, warningSheet, 'Cần đối soát');
        }
      }

      const periodFrom = feePeriod?.fromDate ?? fromDate;
      const periodTo = feePeriod?.toDate ?? toDate;
      const periodLabel = periodFrom && periodTo
        ? `Khoảng thời gian xuất: ${formatExportPeriodDate(periodFrom)} → ${formatExportPeriodDate(periodTo)}`
        : periodFrom
          ? `Khoảng thời gian xuất: từ ${formatExportPeriodDate(periodFrom)}`
          : periodTo
            ? `Khoảng thời gian xuất: đến ${formatExportPeriodDate(periodTo)}`
            : 'Khoảng thời gian xuất: Toàn bộ dữ liệu';
      for (const sheetName of wb.SheetNames) {
        addExportPeriodHeader(wb.Sheets[sheetName], periodLabel);
      }

      const hubFileSlug = normalizeNoDiacritics(hubTitle);
      const fileName = `Bao_cao_don_hang_${tabConfig.fileSlug}_${hubFileSlug}_${dateStr}.xlsx`;

      // Xuất file tương thích đa nền tảng và kích hoạt sự kiện browser download
      const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      setTimeout(() => {
        document.body.removeChild(anchor);
        URL.revokeObjectURL(downloadUrl);
      }, 1000);

      toast.dismiss(toastId);
      toast.success(
        `Đã xuất thành công báo cáo ${tabConfig.toastDesc} (${totalOrdersCount} đơn hàng)!`
      );
    } catch (err: any) {
      toast.dismiss(toastId);
      showApiErrorToast(err, `Lỗi xuất báo cáo Excel ${tabConfig.toastDesc}`);
    } finally {
      setIsExporting(false);
    }
  };

  const fetchOrders = useCallback(() => {
    // Tự động hủy bỏ request in-flight trước đó để triệt tiêu race condition và nghẽn mạng
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    const token = tokenManager.getAccessToken();
    const query = new URLSearchParams({
      page: page.toString(),
      limit: pageSize.toString(),
      // One row per order code; lines sharing a code are returned in `items`
      groupBy: 'orderCode',
      ...(effectiveSearch ? { search: effectiveSearch } : {}),
      ...(isAdmin && fromDate ? { fromDate } : {}),
      ...(isAdmin && toDate ? { toDate } : {}),
      ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
      ...(hubId && hubId !== 'ALL' ? { hubId } : {})
    });

    fetch(`/api/v1/warehouse/orders?${query.toString()}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      signal: controller.signal
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((resData) => {
        setData(resData?.data ?? []);
        setMeta({
          total: resData?.meta?.total ?? 0,
          totalPages: resData?.meta?.totalPages || 1,
          allCount: resData?.meta?.allCount,
          storedCount: resData?.meta?.storedCount,
          draftCount: resData?.meta?.draftCount,
          dispatchedCount: resData?.meta?.dispatchedCount
        });
      })
      .catch((err) => {
        // Nếu request bị hủy chủ động khi người dùng gõ tiếp hoặc đổi tab, không hiển thị lỗi và không xóa dữ liệu
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        setData([]);
        toast.error('Không tải được danh sách đơn hàng kho. Vui lòng thử lại.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
  }, [page, pageSize, effectiveSearch, statusFilter, hubId, isAdmin, fromDate, toDate]);

  useEffect(() => {
    fetchOrders();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchOrders]);

  // Đọc 3 ô tổng (Số lượng, Số kg, CBM) từ snapshot cron theo từng Hub.
  useEffect(() => {
    let isCancelled = false;
    setIsLoadingAdminTotals(true);
    setAdminTotalsUpdatedAt(null);
    const token = tokenManager.getAccessToken();

    const query = new URLSearchParams();
    if (hubId && hubId !== 'ALL') query.set('hubId', hubId);
    if (statusFilter !== 'ALL') query.set('status', statusFilter);

    fetch(`/api/v1/warehouse/orders/summary?${query.toString()}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((resData) => {
        if (isCancelled) return;
        // The local Next proxy may wrap the Nest response one extra time:
        // { data: { data: { quantity, weightKg, volumeCbm } } }.
        const summary = resData?.data?.data ?? resData?.data ?? {};
        setAdminTotals({
          quantity: Number(summary.quantity ?? 0),
          weightKg: Number(summary.weightKg ?? 0),
          volumeCbm: Number(summary.volumeCbm ?? 0)
        });
        setAdminTotalsUpdatedAt(summary.calculatedAt ? new Date(summary.calculatedAt) : null);
      })
      .catch(() => {
        if (!isCancelled) {
          setAdminTotals({ quantity: 0, weightKg: 0, volumeCbm: 0 });
          setAdminTotalsUpdatedAt(null);
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoadingAdminTotals(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [isAdmin, hubId, statusFilter]);

  const COLUMN_COUNT = 12;

  /** Date formatting helper: chỉ hiển thị ngày (dd/MM/yyyy), bỏ giờ */
  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return '—';
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    } catch {
      return '—';
    }
  };

  /** Outbound date render guard: strictly empty (—) if stored, draft, or has stock */
  const renderOutboundDate = (r: any) => {
    const rawStock = Number(r.hubStock ?? r.remainingQuantity ?? 0);
    const rawTotal = Number(r.totalQuantity ?? 0);
    const total = Math.max(rawTotal, rawStock, 0);
    const stock = Math.max(0, Math.min(rawStock, total));
    const status = (resolveDisplayStatus(r) || '').toUpperCase();
    const storedStatuses = [
      'INBOUND',
      'STORED',
      'LUU_KHO',
      'IN_WAREHOUSE',
      'DRAFT',
      'PENDING',
      'PENDING_INBOUND',
      'WAITING'
    ];

    if (stock > 0 || storedStatuses.includes(status) || !r.outboundDate) {
      return <span className='text-slate-400 font-semibold text-[10px]'>—</span>;
    }

    return (
      <span className='font-mono text-slate-700 dark:text-slate-300 text-[10px]'>
        {formatDate(r.outboundDate)}
      </span>
    );
  };

  /** Stock held at the viewer's hub (ledger) — falls back to remainingQuantity without hub scope. */
  const renderStock = (r: any) => {
    const rawStock = Number(r.hubStock ?? r.remainingQuantity ?? 0);
    const rawTotal = Number(r.totalQuantity ?? 0);
    const total = Math.max(rawTotal, rawStock, 0);
    const stock = Math.max(0, Math.min(rawStock, total));
    return (
      <>
        <span className='font-bold text-emerald-600 dark:text-emerald-400'>{stock}</span>
        <span className='text-slate-400'> / {total}</span>
      </>
    );
  };

  /** Status display guard: Never display "LƯU KHO" when stock at this hub is 0. */
  const resolveDisplayStatus = (r: any) => {
    const rawStock = Number(r.hubStock ?? r.remainingQuantity ?? 0);
    const rawTotal = Number(r.totalQuantity ?? 0);
    const total = Math.max(rawTotal, rawStock, 0);
    const stock = Math.max(0, Math.min(rawStock, total));
    const rawStatus = (r.hubStatus ?? r.status ?? '').toUpperCase();
    if (
      stock === 0 &&
      (rawStatus === 'INBOUND' ||
        rawStatus === 'STORED' ||
        rawStatus === 'LUU_KHO' ||
        rawStatus === 'IN_WAREHOUSE')
    ) {
      return 'COMPLETED_INBOUND';
    }
    return r.hubStatus ?? r.status;
  };

  const renderTripCell = (r: any) => {
    const allTrips: any[] = Array.isArray(r.trips) && r.trips.length > 0 ? r.trips : [];
    const activeTrip = allTrips[0];
    const tripCode = activeTrip?.tripCode || (activeTrip?.id ? `TRIP-${activeTrip.id}` : null);
    const plate = activeTrip?.licensePlate || r.vehicleLicensePlate;
    const driver = activeTrip?.driverName || r.driverName;

    if (!tripCode && !plate && allTrips.length === 0) {
      return <span className='text-gray-400 italic text-[10px]'>—</span>;
    }

    const multiTruckCount = allTrips.length;
    const hasMultiTrucks = multiTruckCount > 1;
    const multiTruckTooltip = allTrips
      .map(
        (t: any, i: number) =>
          `Xe ${i + 1}: ${t.licensePlate || 'Chưa có BKS'} (${t.tripCode || 'Chưa có mã trip'})${
            t.driverName ? ` - ${t.driverName}` : ''
          }`
      )
      .join('\n');

    return (
      <div
        className='text-[10px] space-y-0.5'
        title={hasMultiTrucks ? multiTruckTooltip : undefined}
      >
        {tripCode && (
          <div className='font-mono font-bold text-indigo-600 dark:text-indigo-400 text-[10px] flex items-center gap-1'>
            <span>{tripCode}</span>
            {hasMultiTrucks && (
              <Badge
                variant='outline'
                className='text-[9px] font-bold px-1 py-0 h-3.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800'
                title={`Đơn hàng gồm ${multiTruckCount} chuyến xe tiếp nhận`}
              >
                +{multiTruckCount - 1} trip
              </Badge>
            )}
          </div>
        )}
        {plate && (
          <div className='font-mono font-semibold text-slate-800 dark:text-slate-200 text-[10px] flex items-center gap-1 flex-wrap'>
            <IconTruck className='h-3 w-3 text-slate-400 shrink-0' />
            <span>{plate}</span>
            {hasMultiTrucks && (
              <Badge
                className='text-[9px] font-bold px-1 py-0 h-3.5 bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-0'
                title={`Vận chuyển bởi ${multiTruckCount} phương tiện:\n${multiTruckTooltip}`}
              >
                +{multiTruckCount - 1} xe
              </Badge>
            )}
          </div>
        )}
        {driver && (
          <div className='text-[9px] text-gray-400 truncate max-w-30' title={driver}>
            {driver}
          </div>
        )}
      </div>
    );
  };

  /** Actions for one physical cargo line (detail, label, delete draft). */
  const renderActions = (m: any, openDetail: (target: any) => void) => (
    <div className='flex items-center justify-center gap-1'>
      <Button
        size='sm'
        variant='ghost'
        onClick={() => openDetail(m)}
        className='h-7 w-7 p-0 text-slate-600 hover:text-blue-600 hover:bg-blue-50'
        title='Xem chi tiết vận đơn'
      >
        <IconEye className='h-4 w-4' />
      </Button>
      <Button
        size='sm'
        variant='ghost'
        onClick={() =>
          setPrintData({
            orderCode: m.orderCode,
            goodsDescription: m.goodsDescription || '',
            totalQuantity: m.totalQuantity ?? 0,
            packagesOnPallet: m.totalQuantity ?? 0,
            palletIndex: 1,
            totalPallets: 1,
            destinationHub: m.originalDestination || m.destinationHub || m.route,
            originalDestination: m.originalDestination || m.destinationHub || m.route,
            province: m.province || m.destinationHubEntity?.city || m.destinationHub,
            destinationHubEntity: m.destinationHubEntity,
            warehouseName: m.currentHubEntity?.name,
            createdAt: m.createdAt
          })
        }
        className='h-7 w-7 p-0 text-blue-600 hover:bg-blue-50'
        title='In tem nhận diện A4'
      >
        <IconPrinter className='h-4 w-4' />
      </Button>
      {resolveDisplayStatus(m) === 'DRAFT' && (
        <Button
          size='sm'
          variant='ghost'
          onClick={() => handleDeleteDraft(m.id, m.orderCode)}
          className='h-7 w-7 p-0 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30'
          title='Xóa đơn nháp'
        >
          <IconTrash className='h-4 w-4' />
        </Button>
      )}
    </div>
  );

  return (
    <PageContainer>
      <div className='space-y-2 flex-1 w-full min-w-0'>
        {/* Page Header */}
        <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2'>
          <div>
            <div className='flex flex-wrap items-center gap-2.5'>
              <h1 className='text-xl font-black tracking-tight flex items-center gap-2 text-[#0F3D62] dark:text-blue-400'>
                <IconBuildingWarehouse className='h-6 w-6' />
                <span>
                  Tổng Hợp Đơn Hàng Tại Kho
                  {currentHubName && !isAdmin ? ` · ${currentHubName}` : ''}
                </span>
              </h1>
              {isAdmin && (
                <div className='inline-flex items-center' data-testid='admin-header-hub-filter'>
                  <WarehouseHubFilterSelect value={hubId} onChange={handleHubIdChange} />
                </div>
              )}
            </div>
            <p className='text-xs text-slate-500 mt-0.5'>
              Theo dõi, tra cứu và in lại tem nhãn nhận diện A4 cho các lô hàng lưu kho và xuất kho.
            </p>
          </div>

          <div className='flex items-center gap-2'>
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                if (statusFilter === 'INBOUND') {
                  setStorageExportRange(getCurrentMonthToDateRange());
                  setShowStorageExportRange(true);
                } else {
                  void handleExportStoredOrdersExcel();
                }
              }}
              disabled={isExporting}
              className='h-8 text-xs font-bold border-emerald-600/30 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:border-emerald-500/40 dark:text-emerald-400 dark:hover:bg-emerald-950/40 shadow-sm'
              title={
                statusFilter === 'INBOUND'
                  ? 'Tải về file Excel danh sách đơn hàng đang lưu kho'
                  : statusFilter === 'COMPLETED_INBOUND'
                    ? 'Tải về file Excel danh sách đơn hàng đã xuất kho'
                    : statusFilter === 'DRAFT'
                      ? 'Tải về file Excel danh sách đơn hàng nháp'
                      : 'Tải về file Excel danh sách tất cả các đơn hàng'
              }
              data-testid='export-stored-orders-excel-btn'
            >
              {isExporting ? (
                <IconLoader2 className='mr-1.5 h-3.5 w-3.5 animate-spin text-emerald-600' />
              ) : (
                <IconFileSpreadsheet className='mr-1.5 h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400' />
              )}
              <span>
                {statusFilter === 'INBOUND'
                  ? 'Xuất Excel lưu kho'
                  : statusFilter === 'COMPLETED_INBOUND'
                    ? 'Xuất Excel đã xuất'
                    : statusFilter === 'DRAFT'
                      ? 'Xuất Excel đơn nháp'
                      : 'Xuất Excel tất cả'}
              </span>
            </Button>

            {isAdmin && (
              <Link href='/dashboard/warehouse/excel-converter'>
                <Button
                  variant='outline'
                  size='sm'
                  className='h-8 text-xs font-bold border-blue-600/30 text-blue-700 hover:bg-blue-50 hover:text-blue-800 dark:border-blue-500/40 dark:text-blue-400 dark:hover:bg-blue-950/40 shadow-xs'
                  title='Dành riêng cho Super Admin: Nhập danh sách hàng hóa từ file Excel điều hành hoặc tồn kho'
                >
                  <IconUpload className='mr-1.5 h-3.5 w-3.5 text-blue-600 dark:text-blue-400' />
                  <span>Nhập Excel</span>
                </Button>
              </Link>
            )}

            <Button
              variant='outline'
              size='sm'
              onClick={fetchOrders}
              disabled={isLoading || isExporting}
              className='h-8 text-xs font-bold border-slate-300'
              title='Làm mới dữ liệu'
            >
              <IconRefresh
                className={`mr-1.5 h-4 w-4 text-blue-600 ${isLoading ? 'animate-spin' : ''}`}
              />
              Làm mới
            </Button>
          </div>
        </div>

        {/* Main Filter & Data Table Card */}
        <Card className='bg-white dark:bg-slate-900 shadow-sm border py-0'>
          <CardContent className='p-1 space-y-1.5'>
            {/* Toolbar */}
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='relative flex-1 min-w-55 max-w-md'>
                <button
                  type='button'
                  onClick={handleSearchSubmit}
                  className='absolute left-3 top-2.5 text-gray-400 hover:text-[#0F3D62] dark:hover:text-blue-400 transition-colors'
                  title='Nhấn để tìm kiếm'
                >
                  <IconSearch className='h-4 w-4' />
                </button>
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder='Tìm kiếm theo mã đơn hoặc tên hàng... (Nhấn Enter để tìm)'
                  className='pl-9 pr-8 h-8 text-xs'
                />
                {search && (
                  <button
                    type='button'
                    onClick={handleClearSearch}
                    className='absolute right-2.5 top-2.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200'
                    title='Xóa tìm kiếm'
                  >
                    <IconX className='h-3.5 w-3.5' />
                  </button>
                )}
              </div>

              {isAdmin && (
                <div
                  className='flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800/60'
                  data-testid='admin-orders-date-filter'
                >
                  <span className='px-1 text-[10px] font-semibold text-slate-500'>Ngày</span>
                  <input
                    type='date'
                    value={fromDate}
                    onChange={(event) => applyDateFilter(event.target.value, toDate)}
                    aria-label='Từ ngày'
                    className='h-7 rounded border border-slate-300 bg-white px-1 text-[10px] dark:border-slate-600 dark:bg-slate-900'
                  />
                  <span className='text-[10px] text-slate-400'>đến</span>
                  <input
                    type='date'
                    value={toDate}
                    onChange={(event) => applyDateFilter(fromDate, event.target.value)}
                    aria-label='Đến ngày'
                    className='h-7 rounded border border-slate-300 bg-white px-1 text-[10px] dark:border-slate-600 dark:bg-slate-900'
                  />
                  <select
                    value={datePreset}
                    onChange={(event) => handleDatePresetChange(event.target.value)}
                    aria-label='Lọc nhanh theo thời gian'
                    className='h-7 rounded border border-slate-300 bg-white px-1 text-[10px] font-semibold dark:border-slate-600 dark:bg-slate-900'
                  >
                    <option value=''>Lọc nhanh</option>
                    <option value='THIS_MONTH'>Tháng này</option>
                  </select>
                  {(fromDate || toDate) && (
                    <button
                      type='button'
                      onClick={() => applyDateFilter('', '', '')}
                      className='h-7 rounded px-1.5 text-[10px] font-semibold text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-700'
                    >
                      Xóa ngày
                    </button>
                  )}
                </div>
              )}

              <div className='flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg text-xs font-semibold'>
                {['ALL', 'INBOUND', 'DRAFT', 'COMPLETED_INBOUND'].map((tab) => (
                  <button
                    key={tab}
                    data-testid={`warehouse-tab-${tab.toLowerCase()}`}
                    onClick={() => {
                      setStatusFilter(tab);
                      setPage(1);
                    }}
                    className={`px-2 py-1 rounded-md transition-all ${
                      statusFilter === tab
                        ? 'bg-white text-slate-900 shadow-sm font-bold dark:bg-slate-700 dark:text-white'
                        : 'text-gray-600 hover:text-slate-900 dark:text-gray-400'
                    }`}
                  >
                    {tab === 'ALL'
                      ? `Tất cả${meta.allCount != null ? ` (${meta.allCount})` : ''}`
                      : tab === 'INBOUND'
                        ? `LƯU KHO${meta.storedCount != null ? ` (${meta.storedCount})` : ''}`
                        : tab === 'DRAFT'
                          ? `ĐƠN NHÁP${meta.draftCount != null ? ` (${meta.draftCount})` : ''}`
                          : `ĐÃ XUẤT KHO${meta.dispatchedCount != null ? ` (${meta.dispatchedCount})` : ''}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Table */}
            <div className='border rounded-lg overflow-x-auto'>
              <table className='w-full text-[11px] text-left min-w-[1050px] border-separate border-spacing-0'>
                <thead className='bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b text-[10px] sticky top-0 z-10 uppercase'>
                  <tr>
                    <th className='hidden md:table-cell py-1 px-1 w-9 min-w-9 max-w-9 text-center md:sticky md:left-0 z-20 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700'>
                      STT
                    </th>
                    <th
                      className='py-1 px-1.5 w-24 min-w-24 max-w-24 text-center whitespace-nowrap md:sticky md:left-[36px] z-20 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700'
                      title='Ngày tiếp nhận lô hàng lần đầu vào kho'
                    >
                      NGÀY NHẬP ĐẦU
                    </th>
                    <th className='py-1 px-1.5 min-w-27.5 whitespace-nowrap md:sticky md:left-[132px] z-20 bg-slate-50 dark:bg-slate-800 md:shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] md:border-r border-b border-slate-200 dark:border-slate-700'>
                      MÃ VẬN ĐƠN
                    </th>
                    <th className='py-1 px-1.5 min-w-40 border-b border-slate-200 dark:border-slate-700'>
                      TÊN HÀNG HÓA
                    </th>
                    <th
                      className='py-1 px-1.5 w-[95px] text-right border-b border-slate-200 dark:border-slate-700'
                      title='Số lượng đang nằm tại kho / tổng số lượng của đơn'
                    >
                      SỐ LƯỢNG
                    </th>
                    <th className='py-1 px-1.5 w-[85px] text-right border-b border-slate-200 dark:border-slate-700'>
                      SỐ KG
                    </th>
                    <th className='py-1 px-1.5 w-20 text-right border-b border-slate-200 dark:border-slate-700'>
                      CBM (m³)
                    </th>
                    <th className='py-1 px-1.5 min-w-35 border-b border-slate-200 dark:border-slate-700'>
                      ĐÍCH ĐẾN
                    </th>
                    <th className='py-1 px-1.5 w-28 min-w-28 border-b border-slate-200 dark:border-slate-700'>
                      TỈNH / TP
                    </th>
                    <th className='py-1 px-1.5 w-25 text-center border-b border-slate-200 dark:border-slate-700'>
                      TRẠNG THÁI
                    </th>
                    <th className='py-1 px-1.5 w-27.5 text-center border-b border-slate-200 dark:border-slate-700'>
                      NGÀY XUẤT
                    </th>
                    <th className='py-1 px-1.5 w-20 text-center border-b border-slate-200 dark:border-slate-700'>
                      THAO TÁC
                    </th>
                  </tr>
                </thead>
                <tbody className='divide-y divide-gray-100 dark:divide-gray-800'>
                  <AdminOrdersMetricsSummaryRow
                    quantity={adminTotals.quantity}
                    weightKg={adminTotals.weightKg}
                    volumeCbm={adminTotals.volumeCbm}
                    isLoading={isLoadingAdminTotals}
                    updatedAt={adminTotalsUpdatedAt}
                    isFiltered={statusFilter !== 'ALL'}
                  />
                  {isLoading ? (
                    <tr>
                      <td colSpan={COLUMN_COUNT} className='p-2 text-center text-gray-500'>
                        <IconLoader2 className='h-6 w-6 animate-spin mx-auto mb-2 text-blue-600' />
                        Đang tải dữ liệu đơn hàng...
                      </td>
                    </tr>
                  ) : data.length === 0 ? (
                    <tr>
                      <td colSpan={COLUMN_COUNT} className='p-2 text-center text-gray-400'>
                        Không tìm thấy đơn hàng nào
                      </td>
                    </tr>
                  ) : (
                    data.map((row, idx) => {
                      return (
                        <tr
                          key={`${row.orderCode}-${row.id}`}
                          onClick={() => openWaybillDetail(row)}
                          className='group hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors'
                        >
                          <td className='hidden md:table-cell py-1 px-1 w-9 min-w-9 max-w-9 text-center font-mono text-gray-400 text-[10px] md:sticky md:left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-blue-50/60 dark:group-hover:bg-slate-800/60 border-b border-gray-100 dark:border-gray-800'>
                            {((page - 1) * pageSize + idx + 1).toString().padStart(2, '0')}
                          </td>
                          <td className='py-1 px-1.5 w-24 min-w-24 max-w-24 text-center font-mono text-slate-600 dark:text-slate-400 text-[10px] md:sticky md:left-[36px] z-10 bg-white dark:bg-slate-900 group-hover:bg-blue-50/60 dark:group-hover:bg-slate-800/60 border-b border-gray-100 dark:border-gray-800'>
                            {formatDate(row.inboundDate || row.createdAt)}
                          </td>
                          <td className='py-1 px-1.5 min-w-27.5 whitespace-nowrap md:sticky md:left-[132px] z-10 bg-white dark:bg-slate-900 group-hover:bg-blue-50/60 dark:group-hover:bg-slate-800/60 md:shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] md:border-r border-b border-gray-100 dark:border-gray-800'>
                            <div className='flex items-center gap-1'>
                              <span className='font-mono font-bold text-blue-600 dark:text-blue-400 text-[11px]'>
                                {row.orderCode}
                              </span>
                            </div>
                          </td>
                          <td
                            className='py-1 px-1.5 text-[10px] font-medium text-slate-800 dark:text-slate-200 max-w-55 truncate'
                            title={row.goodsDescription || 'Hàng tổng hợp'}
                          >
                            {row.goodsDescription || 'Hàng tổng hợp'}
                          </td>
                          <td className='py-1 px-1.5 text-right font-mono text-[10px] whitespace-nowrap'>
                            {renderStock(row)}
                          </td>
                          <td className='py-1 px-1.5 text-right font-mono text-[10px] text-slate-700 dark:text-slate-300'>
                            {formatNumber(row.totalWeight, 2)}
                          </td>
                          <td className='py-1 px-1.5 text-right font-mono text-[10px] text-slate-700 dark:text-slate-300'>
                            {formatNumber(row.totalVolume, 2)}
                          </td>
                          <td
                            className='py-1 px-1.5 text-[10px] text-slate-700 dark:text-slate-300 min-w-35 max-w-50 truncate'
                            title={`Đích đến ban đầu: ${row.originalDestination || row.destinationHub || row.destinationHubEntity?.name || row.route || 'Giao khách lẻ'}${row.outboundDestination && row.outboundDestination !== (row.originalDestination || row.destinationHub) ? ` (Chặng xuất: ${row.outboundDestination})` : ''}`}
                          >
                            <div className='flex flex-col'>
                              <span className='text-indigo-600 dark:text-indigo-400 font-medium truncate'>
                                {row.originalDestination ||
                                  row.destinationHub ||
                                  row.destinationHubEntity?.name ||
                                  row.route ||
                                  'Giao khách lẻ'}
                              </span>
                              {row.outboundDestination &&
                                row.outboundDestination !==
                                  (row.originalDestination || row.destinationHub) && (
                                  <span className='text-[9px] text-slate-400 dark:text-slate-500 truncate'>
                                    Xuất: {row.outboundDestination}
                                  </span>
                                )}
                            </div>
                          </td>
                          <td
                            className='py-1 px-1.5 w-28 min-w-28 max-w-32 truncate text-[10px] text-slate-700 dark:text-slate-300'
                            title={resolveOrderProvince(row) || 'Chưa xác định'}
                          >
                            {resolveOrderProvince(row) || 'Chưa xác định'}
                          </td>
                          <td className='py-1 px-1.5 text-center'>
                            {renderWarehouseOrderStatusBadge(resolveDisplayStatus(row))}
                          </td>
                          <td className='py-1 px-1.5 text-center'>{renderOutboundDate(row)}</td>
                          <td
                            className='py-1 px-1.5 text-center'
                            onClick={(e) => e.stopPropagation()}
                          >
                            {renderActions(row, openWaybillDetail)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Bar with Page Size Selector */}
            <div className='pt-2 border-t border-slate-100 dark:border-slate-800'>
              <TablePaginationBar
                page={page}
                totalPages={meta.totalPages}
                total={meta.total}
                pageSize={pageSize}
                pageSizeOptions={[10, 15, 20, 50, 100]}
                onPageChange={(newPage) => setPage(newPage)}
                onPageSizeChange={(newSize) => {
                  setPageSize(newSize);
                  setPage(1);
                }}
              />
            </div>
          </CardContent>
        </Card>

        {showStorageExportRange && (
          <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4' role='dialog' aria-modal='true' aria-labelledby='storage-export-range-title'>
            <div className='w-full max-w-md rounded-lg border bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900'>
              <h2 id='storage-export-range-title' className='text-base font-bold text-[#0F3D62] dark:text-blue-300'>Chọn khoảng thời gian tính phí lưu kho</h2>
              <p className='mt-1 text-xs text-slate-500'>Khoảng ngày được tính bao gồm cả ngày bắt đầu và ngày kết thúc. Mặc định là đầu tháng đến hôm nay.</p>
              <div className='mt-4 grid grid-cols-2 gap-3'>
                <label className='space-y-1 text-xs font-semibold'>Từ ngày
                  <input type='date' max={getBusinessToday()} value={storageExportRange.fromDate} onChange={(e) => setStorageExportRange((r) => ({ ...r, fromDate: e.target.value }))} className='h-9 w-full rounded border bg-white px-2 dark:border-slate-700 dark:bg-slate-800' />
                </label>
                <label className='space-y-1 text-xs font-semibold'>Đến ngày
                  <input type='date' max={getBusinessToday()} value={storageExportRange.toDate} onChange={(e) => setStorageExportRange((r) => ({ ...r, toDate: e.target.value }))} className='h-9 w-full rounded border bg-white px-2 dark:border-slate-700 dark:bg-slate-800' />
                </label>
              </div>
              <div className='mt-5 flex justify-end gap-2'>
                <Button variant='outline' size='sm' onClick={() => setShowStorageExportRange(false)}>Hủy</Button>
                <Button size='sm' disabled={!storageExportRange.fromDate || !storageExportRange.toDate || storageExportRange.fromDate > storageExportRange.toDate || storageExportRange.toDate > getBusinessToday()} onClick={() => {
                  setShowStorageExportRange(false);
                  void handleExportStoredOrdersExcel(storageExportRange);
                }}>Xuất Excel</Button>
              </div>
            </div>
          </div>
        )}

        {/* Modal In Tem A4 */}
        <PalletLabelA4Modal
          isOpen={!!printData}
          onClose={() => setPrintData(null)}
          data={printData}
        />

        {/* Modal Chi Tiết Vận Đơn & Timeline 3 Chặng Xe */}
        <WarehouseWaybillDetailModal
          isOpen={isDetailModalOpen}
          onClose={() => setIsDetailModalOpen(false)}
          waybill={selectedWaybill}
          onSuccess={(updatedOrder) => {
            void fetchOrders();
            if (updatedOrder) {
              setSelectedWaybill((current) =>
                current ? { ...current, ...updatedOrder } : current
              );
            }
          }}
          warehouseHubId={hubId !== 'ALL' ? Number(hubId) : null}
          onPrintLabel={(w) => {
            setIsDetailModalOpen(false);
            setPrintData({
              orderCode: w.orderCode,
              goodsDescription: w.goodsDescription || '',
              totalQuantity: w.totalQuantity ?? 0,
              packagesOnPallet: w.totalQuantity ?? 0,
              palletIndex: 1,
              totalPallets: 1,
              destinationHub: w.originalDestination || w.destinationHub || w.route,
              originalDestination: w.originalDestination || w.destinationHub || w.route,
              province: w.province || w.destinationHubEntity?.city || w.destinationHub,
              destinationHubEntity: w.destinationHubEntity,
              warehouseName: w.currentHubEntity?.name,
              createdAt: w.createdAt
            });
          }}
        />
      </div>
    </PageContainer>
  );
}
