'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  type Column,
  type ColumnDef,
  type ColumnPinningState,
  type CellContext,
  type RowData
} from '@tanstack/react-table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  IconPlus,
  IconPrinter,
  IconTrash,
  IconSearch,
  IconCopy,
  IconRefresh,
  IconFileSpreadsheet,
  IconChevronDown,
  IconCheck,
  IconCircleCheck,
  IconX,
  IconTruck,
  IconBuildingWarehouse,
  IconLoader2,
  IconMapPin,
  IconCalculator
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { tokenManager } from '@/lib/token-manager';
import { apiClient } from '@/lib/api-client';
import axios from 'axios';
import { useAuthStore } from '@/stores/use-auth-store';
import { PalletLabelA4Modal, PalletLabelData } from './pallet-label-a4-modal';
import { WarehouseLookupModal, WarehouseLookupItem } from './warehouse-lookup-modal';
import {
  availableOutboundStock,
  availableOutboundWeight,
  availableOutboundVolume,
  proportionalMetric
} from '@/features/warehouse/lib/outbound-stock';
import { WarehouseExcelImportModal } from './warehouse-excel-import-modal';
import { WarehouseDestinationModal } from './warehouse-destination-modal';
import { DestinationHubInfoCard, resolveHubOption } from './destination-hub-info-card';
import {
  AmbiguousLocalizedNumberError,
  detectVietnameseNumberLocale,
  parseLocalizedNumber,
  parseLocalizedQuantity
} from '../lib/dispatch-excel-converter';
import { extractVietnamProvince } from '../lib/vietnam-provinces';
import { provinceReferencesQueryOptions, type ProvinceReference } from '@/features/provinces/api';
import { ProvinceAutocomplete } from './province-autocomplete';

export interface HubOption {
  id: number;
  code: string;
  name: string;
  city: string;
  level: number;
  address?: string | null;
}

export interface WarehouseRowItem {
  id?: number | string;
  orderCode: string;
  pickupAddress: string;
  goodsDescription: string;
  totalQuantity: number;
  remainingQuantity?: number;
  inboundQuantity?: number;
  outboundQuantity?: number;
  quantityToExport?: number;
  quantityAllocated?: number;
  weightAllocated?: number;
  volumeAllocated?: number;
  baseOrderQuantity?: number;
  baseOrderWeight?: number;
  baseOrderVolume?: number;
  totalWeight: number;
  totalVolume: number;
  deliveryMode: 'DIRECT_CUSTOMER' | 'HUB_L1' | 'XE_BO';
  deliveryAddress: string;
  originalDeliveryAddress?: string;
  destinationHubId?: number | null;
  destinationHubName?: string | null;
  isForCurrentHub?: boolean;
  province?: string;
  accompanyingDocs?: string;
  notes: string;
  status?: string;
  hubStatus?: string | null;
  destinationHub?: any;
  expectedInboundLicensePlate?: string | null;
  isExistingOrder?: boolean;
  hasPendingInboundTrip?: boolean;
  pendingInboundTripCodes?: string[];
  pendingInboundQuantity?: number;
  isReceivedInTrip?: boolean;
  expectedQuantity?: number;
}

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface TableMeta<TData extends RowData> {
    updateData: (rowIndex: number, columnId: string, value: unknown) => void;
    updateRow: (rowIndex: number, row: WarehouseRowItem) => void;
    updateRowFields: (rowIndex: number, fields: Partial<WarehouseRowItem>) => void;
    duplicateRow?: (rowIndex: number) => void;
    deleteRow?: (rowIndex: number) => void;
    openPrintLabel?: (data: PalletLabelData) => void;
    openLookup?: (rowIndex: number) => void;
    level1Hubs?: HubOption[];
    level2XeBoHubs?: HubOption[];
    isOutboundMode?: boolean;
    rowsCount?: number;
    allRows?: WarehouseRowItem[];
    isInboundTripMode?: boolean;
    isAdmin?: boolean;
    provinceReferences?: ProvinceReference[];
    onInboundSingleOrder?: (rowIndex: number) => void;
    loadingRowIndex?: number | null;
  }
}

interface WarehouseEditableGridProps {
  rows: WarehouseRowItem[];
  onChange: (rows: WarehouseRowItem[]) => void;
  isOutboundMode?: boolean;
  isAdmin?: boolean;
  onRefreshMetrics?: () => void;
  isLoadingMetrics?: boolean;
  isRefreshSuggested?: boolean;
  showAddressHint?: boolean;
  isInboundTripMode?: boolean;
  onInboundSingleOrder?: (row: WarehouseRowItem, rowIndex: number) => Promise<void> | void;
  loadingRowIndex?: number | null;
}

interface SearchableHubSelectProps {
  value?: number | null;
  deliveryAddress?: string;
  options: HubOption[];
  onSelect: (hub: HubOption) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  type: 'HUB_L1' | 'XE_BO';
}

function SearchableHubSelect({
  value,
  deliveryAddress,
  options,
  onSelect,
  placeholder = 'Chọn điểm giao...',
  searchPlaceholder = 'Tìm kiếm tên, mã, tỉnh thành...',
  type
}: SearchableHubSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  // Match selected hub/xe bo
  const selected =
    options.find((o) => o.id === value) ||
    options.find(
      (o) =>
        deliveryAddress && (deliveryAddress.includes(o.name) || deliveryAddress.includes(o.code))
    ) ||
    options[0];

  const searchLower = search.toLowerCase().trim();
  const filtered = options.filter((o) => {
    if (!searchLower) return true;
    return (
      o.name.toLowerCase().includes(searchLower) ||
      o.code.toLowerCase().includes(searchLower) ||
      o.city.toLowerCase().includes(searchLower)
    );
  });

  const isXeBo = type === 'XE_BO';

  return (
    <div ref={containerRef} className='relative w-full'>
      {/* Trigger Button */}
      <button
        type='button'
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'w-full h-8 text-[10px] font-semibold rounded-md px-2 border flex items-center justify-between text-left transition-all',
          'bg-[#F8FAFC] dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800',
          isXeBo
            ? 'border-purple-300 dark:border-purple-800 text-purple-900 dark:text-purple-200 focus:ring-1 focus:ring-purple-500'
            : 'border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-200 focus:ring-1 focus:ring-blue-500',
          open && 'ring-2 ring-blue-400 dark:ring-blue-600 border-transparent shadow-sm'
        )}
      >
        <div className='flex items-center gap-1.5 truncate'>
          {isXeBo ? (
            <IconTruck className='h-3.5 w-3.5 shrink-0 text-purple-600 dark:text-purple-400' />
          ) : (
            <IconBuildingWarehouse className='h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400' />
          )}
          <span className='truncate'>
            {selected ? `${selected.name} (${selected.city})` : placeholder}
          </span>
        </div>
        <IconChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-200 ml-1',
            open && 'rotate-180 text-blue-600'
          )}
        />
      </button>

      {/* Dropdown Menu with Live Search */}
      {open && (
        <div className='absolute left-0 top-[calc(100%+4px)] w-80 max-w-[90vw] z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-2 space-y-2 animate-in fade-in-0 zoom-in-95'>
          {/* Search Bar */}
          <div className='relative'>
            <IconSearch className='absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400' />
            <input
              ref={inputRef}
              type='text'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className='w-full h-8 pl-8 pr-7 text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-800 dark:text-slate-100 placeholder:text-slate-400'
            />
            {search && (
              <button
                type='button'
                onClick={() => setSearch('')}
                className='absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded'
              >
                <IconX className='h-3 w-3' />
              </button>
            )}
          </div>

          {/* Header count info */}
          <div className='flex items-center justify-between px-1 text-[10px] text-slate-500 dark:text-slate-400 border-b pb-1.5 dark:border-slate-800'>
            <span className='font-semibold uppercase tracking-wider'>
              {isXeBo ? 'Cấp 2 • Trạm Xe Bo' : 'Cấp 1 • Hub Chính'}
            </span>
            <Badge
              variant='outline'
              className={cn(
                'text-[10px] px-1.5 py-0 h-4 font-mono font-bold',
                isXeBo
                  ? 'bg-purple-500/15 text-purple-700 border-purple-500/25 dark:text-purple-300'
                  : 'bg-blue-500/15 text-blue-700 border-blue-500/25 dark:text-blue-300'
              )}
            >
              {filtered.length} {isXeBo ? 'trạm' : 'hub'}
            </Badge>
          </div>

          {/* List Options */}
          <div className='max-h-56 overflow-y-auto space-y-1 pr-1'>
            {filtered.length === 0 ? (
              <div className='py-2.5 text-center text-xs text-slate-400'>
                Không tìm thấy {isXeBo ? 'tuyến xe bo' : 'hub'} nào với từ khóa "{search}"
              </div>
            ) : (
              filtered.map((item) => {
                const isItemActive = selected?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type='button'
                    onClick={() => {
                      onSelect(item);
                      setOpen(false);
                      setSearch('');
                    }}
                    className={cn(
                      'w-full text-left p-2 rounded-md transition-colors flex items-start justify-between text-xs',
                      isItemActive
                        ? isXeBo
                          ? 'bg-purple-50 text-purple-900 dark:bg-purple-950/50 dark:text-purple-100 font-semibold'
                          : 'bg-blue-50 text-blue-900 dark:bg-blue-950/50 dark:text-blue-100 font-semibold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    )}
                  >
                    <div className='min-w-0 pr-2 space-y-0.5'>
                      <div className='truncate font-medium flex items-center gap-1.5'>
                        <span className='truncate'>{item.name}</span>
                      </div>
                      <div className='flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400'>
                        <span
                          className={cn(
                            'rounded border px-1 py-0 font-mono font-bold',
                            isXeBo
                              ? 'border-purple-200 bg-purple-100 text-purple-800 dark:border-purple-800 dark:bg-purple-900/60 dark:text-purple-300'
                              : 'border-blue-200 bg-blue-100 text-blue-800 dark:border-blue-800 dark:bg-blue-900/60 dark:text-blue-300'
                          )}
                        >
                          {item.code}
                        </span>
                        <span>&bull;</span>
                        <span>{item.city}</span>
                      </div>
                    </div>
                    {isItemActive && (
                      <IconCheck
                        className={cn(
                          'h-4 w-4 shrink-0 mt-0.5',
                          isXeBo ? 'text-purple-600' : 'text-blue-600'
                        )}
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * RFC 4180 / Excel TSV quote-aware parser.
 * Handles multiline cell values wrapped in quotes ("...") without breaking rows.
 */
export function parseTsvWithQuotes(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === '\t') {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (char === '\r') {
        if (nextChar === '\n') {
          i++;
        }
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = '';
      } else if (char === '\n') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += char;
      }
    }
  }

  if (currentCell || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

function isNumericTsvCell(val: string | undefined): boolean {
  const s = (val || '').trim().replace(/\s+/g, '');
  if (!s) return false;
  return /^-?\d+(?:[.,]\d+)*$/.test(s);
}

function isDateLikeTsvCell(val: string | undefined): boolean {
  const s = (val || '').trim();
  if (!s) return false;
  return /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s) || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s);
}

/**
 * Checks if a parsed TSV row looks like an Excel header, sub-header, metadata, or summary row.
 */
export function isTsvHeaderRow(cols: string[]): boolean {
  if (!cols || cols.length === 0) return true;
  const normalized = cols.map((c) => (c || '').toLowerCase().trim());
  const nonEmpty = normalized.filter(Boolean);
  if (nonEmpty.length === 0) return true;

  const col0 = normalized[0] || '';
  const col1 = normalized[1] || '';
  const col2 = normalized[2] || '';
  const col3 = normalized[3] || '';
  const col6 = normalized[6] || '';
  const col7 = normalized[7] || '';
  const col8 = normalized[8] || '';
  const col9 = normalized[9] || '';

  // Primary & sub-header rows (including 2-row merged header of KẾ HOẠCH ĐÓNG HÀNG: Số thùng | Số kg | Số khối)
  if (
    col0 === 'stt' ||
    col0.includes('mã vận đơn') ||
    col0.includes('mã đơn') ||
    col1.includes('mã vận đơn') ||
    col1.includes('mã đơn') ||
    col1.includes('điều hành') ||
    col1.includes('địa chỉ nhận') ||
    col1.includes('nơi nhận') ||
    col2.includes('mã vận đơn') ||
    col2.includes('mã đơn') ||
    col2.includes('địa chỉ nhận') ||
    col2.includes('nơi nhận') ||
    col2.includes('tên hàng') ||
    col2.includes('mặt hàng') ||
    col3.includes('tên hàng') ||
    col3.includes('số kiện') ||
    col3.includes('số thùng') ||
    col6.includes('địa chỉ giao') ||
    col7.includes('địa chỉ giao') ||
    col7 === 'số thùng' ||
    col7 === 'số kiện' ||
    col8 === 'số kg' ||
    col9 === 'số khối' ||
    (nonEmpty.length <= 4 &&
      nonEmpty.some((c) => c === 'số thùng' || c === 'số kiện' || c === 'số kg' || c === 'số khối'))
  ) {
    return true;
  }

  // Summary / Total row ("Tổng cộng") or metadata / footer rows when copying an entire dispatch sheet
  const firstText = nonEmpty[0] || '';
  if (
    normalized.some((c) => c === 'tổng cộng' || c === 'tổng' || c === 'total') ||
    firstText.startsWith('bảng kê đóng hàng') ||
    firstText.startsWith('kế hoạch đóng hàng') ||
    firstText.startsWith('mã chuyến') ||
    firstText.startsWith('ngày/tháng/năm') ||
    firstText.startsWith('biển số xe') ||
    firstText.startsWith('điện thoại') ||
    firstText.startsWith('người lập biểu') ||
    firstText.startsWith('ghi chú:') ||
    (nonEmpty.length === 1 && firstText.startsWith('công ty'))
  ) {
    return true;
  }

  return false;
}

/**
 * Detects if the pasted row starts with an STT (sequence number) column.
 */
export function hasSttColumn(cols: string[]): boolean {
  if (cols.length < 2) return false;
  const first = cols[0]?.trim();
  const isFirstNumeric = /^\d{1,4}$/.test(first);
  if (!isFirstNumeric) return false;

  // 11 or more columns clearly indicates STT is included
  if (cols.length >= 11) return true;

  // In 10-column without STT: cols[3] is qty (numeric)
  // In 10-column WITH STT: cols[3] is goodsDescription (text), cols[4] is qty (numeric)
  const isCol3Qty = isNumericTsvCell(cols[3]);
  const isCol4Qty = isNumericTsvCell(cols[4]);

  if (!isCol3Qty && (isCol4Qty || (isNumericTsvCell(cols[5]) && isNumericTsvCell(cols[6])))) {
    return true;
  }

  if (cols.length >= 10 && Number(first) <= 500 && /[a-zA-Z]/.test(cols[1])) {
    return true;
  }

  return false;
}

/**
 * Maps raw TSV column array from Excel clipboard to a WarehouseRowItem.
 * Supports:
 * 1. Dispatch Sheet Layout (KẾ HOẠCH ĐÓNG HÀNG / BẢNG KÊ ĐÓNG HÀNG, 12-16 cols with STT & Điều hành, or starting from Mã đơn hàng)
 * 2. Standard Template with STT (11 columns): STT (0), Mã vận đơn (1), Địa chỉ nhận (2), Tên hàng (3), Số kiện (4), Số kg (5), Số m³ (6), Địa chỉ giao (7), Tỉnh/TP (8), Chứng từ (9), Ghi chú (10)
 * 3. Standard Template without STT (10 columns): Mã vận đơn (0), Địa chỉ nhận (1), Tên hàng (2), Số kiện (3), Số kg (4), Số m³ (5), Địa chỉ giao (6), Tỉnh/TP (7), Chứng từ (8), Ghi chú (9)
 */
export function mapPastedColsToRow(
  cols: string[],
  defaultPickup = '',
  isVietnameseLocale?: boolean
): WarehouseRowItem {
  const vnLocale = isVietnameseLocale;

  // Check if pasted row matches Dispatch Sheet Layout (with STT & Điều hành: cols[2] is Mã đơn hàng, cols[7..9] are Số thùng / Số kg / Số khối)
  const isDispatchWithStt =
    cols.length >= 12 &&
    /^\d{1,4}$/.test(cols[0]?.trim() || '') &&
    isNumericTsvCell(cols[7]) &&
    (isNumericTsvCell(cols[8]) || isNumericTsvCell(cols[9]) || isDateLikeTsvCell(cols[5]));

  // Check if pasted row matches Dispatch Sheet Layout starting from Mã đơn hàng (without STT & Điều hành: cols[0] is Mã đơn hàng, cols[3] is Ngày nhận, cols[5..7] are Số thùng / Số kg / Số khối)
  const isDispatchFromCode =
    !isDispatchWithStt &&
    cols.length >= 10 &&
    isDateLikeTsvCell(cols[3]) &&
    isNumericTsvCell(cols[5]) &&
    (isNumericTsvCell(cols[6]) || isNumericTsvCell(cols[7]));

  if (isDispatchWithStt || isDispatchFromCode) {
    const base = isDispatchWithStt ? 2 : 0;
    const rawCode = (cols[base] || '').trim().toUpperCase();
    const cleanCode =
      rawCode === '(TỰ SINH KHI LƯU)' || rawCode.startsWith('(TỰ SINH') ? '' : rawCode;
    const pickupAddress = (cols[base + 2] || '').trim() || defaultPickup;
    const goodsDescription = (cols[base + 4] || '').trim() || 'Hàng hóa tiếp nhận';
    const totalQuantity = parseLocalizedQuantity(cols[base + 5], vnLocale ?? false, 1);
    const totalWeight = parseLocalizedNumber(cols[base + 6], {
      isVietnameseLocale: vnLocale,
      isWeightKg: true
    });
    const totalVolume = parseLocalizedNumber(cols[base + 7], {
      isVietnameseLocale: vnLocale ?? false,
      isWeightKg: false
    });
    const deliveryAddress = (cols[base + 9] || '').trim();
    const col12Val = (cols[base + 10] || '').trim();
    const col12Province = extractVietnamProvince(col12Val);
    const province = col12Province || extractVietnamProvince(deliveryAddress);
    const accompanyingDocs = col12Province ? '' : col12Val;
    const notes = (cols[base + 11] || '').trim();

    return {
      orderCode: cleanCode,
      pickupAddress,
      goodsDescription,
      totalQuantity,
      totalWeight,
      totalVolume,
      deliveryMode: 'DIRECT_CUSTOMER',
      deliveryAddress,
      province,
      accompanyingDocs,
      notes
    };
  }

  const withStt = hasSttColumn(cols);
  const offset = withStt ? 1 : 0;

  const pastedCode = cols[offset]?.trim() || '';
  const cleanCode =
    pastedCode === '(Tự sinh khi lưu)' || pastedCode.startsWith('(Tự sinh') ? '' : pastedCode;

  const pickupAddress = cols[offset + 1]?.trim() || defaultPickup;
  const goodsDescription = cols[offset + 2]?.trim() || 'Hàng hóa tiếp nhận';
  const totalQuantity = parseLocalizedQuantity(cols[offset + 3], vnLocale ?? false, 1);
  const totalWeight = parseLocalizedNumber(cols[offset + 4], {
    isVietnameseLocale: vnLocale,
    isWeightKg: true
  });
  const totalVolume = parseLocalizedNumber(cols[offset + 5], {
    isVietnameseLocale: vnLocale ?? false,
    isWeightKg: false
  });
  const deliveryAddress = cols[offset + 6]?.trim() || '';

  // Province (auto-extract from deliveryAddress if blank or if cols[offset + 7] is a numeric column like hidden Giá cước)
  const rawProvinceCol = cols[offset + 7]?.trim() || '';
  const province =
    (!isNumericTsvCell(rawProvinceCol) ? rawProvinceCol : '') ||
    extractVietnamProvince(deliveryAddress);

  // Accompanying docs (Chứng từ)
  const accompanyingDocs = cols[offset + 8]?.trim() || '';

  // Notes (Ghi chú)
  const notes =
    cols.length > offset + 9
      ? cols
          .slice(offset + 9)
          .join(' ')
          .trim()
      : '';

  return {
    orderCode: cleanCode,
    pickupAddress,
    goodsDescription,
    totalQuantity,
    totalWeight,
    totalVolume,
    deliveryMode: 'DIRECT_CUSTOMER',
    deliveryAddress,
    province,
    accompanyingDocs,
    notes
  };
}

export function parsePastedRows(
  dataRows: string[][],
  defaultPickup = ''
): { rows: WarehouseRowItem[]; errors: Array<{ line: number; message: string }> } {
  const numericCells = dataRows.flatMap((cols) => {
    const isDispatchWithStt =
      cols.length >= 12 &&
      /^\d{1,4}$/.test(cols[0]?.trim() || '') &&
      isNumericTsvCell(cols[7]) &&
      (isNumericTsvCell(cols[8]) || isNumericTsvCell(cols[9]) || isDateLikeTsvCell(cols[5]));
    const isDispatchFromCode =
      !isDispatchWithStt &&
      cols.length >= 10 &&
      isDateLikeTsvCell(cols[3]) &&
      isNumericTsvCell(cols[5]) &&
      (isNumericTsvCell(cols[6]) || isNumericTsvCell(cols[7]));

    if (isDispatchWithStt || isDispatchFromCode) {
      const base = isDispatchWithStt ? 2 : 0;
      return cols.slice(base + 5, base + 8);
    }

    const offset = hasSttColumn(cols) ? 1 : 0;
    return cols.slice(offset + 3, offset + 6);
  });
  const locale = detectVietnameseNumberLocale(numericCells);
  const rows: WarehouseRowItem[] = [];
  const errors: Array<{ line: number; message: string }> = [];

  dataRows.forEach((cols, index) => {
    try {
      rows.push(mapPastedColsToRow(cols, defaultPickup, locale));
    } catch (error) {
      if (error instanceof AmbiguousLocalizedNumberError) {
        errors.push({ line: index + 1, message: error.message });
        return;
      }
      throw error;
    }
  });

  return { rows: errors.length > 0 ? [] : rows, errors };
}

// ── Stable Cell Components (Defined Outside to Prevent Unmounting & Focus Loss) ──

function isRowInboundLocked(
  row: WarehouseRowItem,
  isInboundTripMode?: boolean,
  isAdmin?: boolean,
  allowInboundEdit?: boolean,
  isOutboundMode?: boolean
): boolean {
  if (isAdmin) return false;
  if (isOutboundMode) return false;
  if (allowInboundEdit) return false;
  if (isInboundTripMode) {
    // Trong chuyến xe nhập kho (INBOUND Trip):
    // Dòng chỉ bị khóa (và coi là đã nhập kho) nếu CHÍNH DÒNG NÀY trên chuyến xe đã được tiếp nhận
    return Boolean(row?.isReceivedInTrip);
  }
  return (
    row?.status === 'INBOUND' ||
    row?.status === 'IN_WAREHOUSE' ||
    row?.status === 'COMPLETED_INBOUND'
  );
}

function isExistingInboundWaybillLocked(
  row: WarehouseRowItem,
  rowIndex: number,
  meta?: { isOutboundMode?: boolean; allRows?: WarehouseRowItem[]; isAdmin?: boolean }
): boolean {
  if (meta?.isAdmin) return false;
  if (meta?.isOutboundMode) return false;
  if (row.isExistingOrder) return true;
  const code = row.orderCode?.trim().toUpperCase();
  if (!code || code === '(TỰ SINH KHI LƯU)' || code === 'TỰ SINH') return false;
  const allRows = meta?.allRows || [];
  for (let i = 0; i < rowIndex; i++) {
    if (allRows[i]?.orderCode?.trim().toUpperCase() === code) {
      return true;
    }
  }
  return false;
}

function SttCell({ row }: CellContext<WarehouseRowItem, unknown>) {
  return (
    <span className='font-mono font-bold text-[10px] text-slate-600 dark:text-slate-300'>
      {(row.index + 1).toString().padStart(2, '0')}
    </span>
  );
}

function OrderCodeCell({ row, column, table }: CellContext<WarehouseRowItem, unknown>) {
  const r = row.original;
  const idx = row.index;
  const meta = table.options.meta;
  const isOutbound = meta?.isOutboundMode;

  const [value, setValue] = useState(
    r.orderCode && r.orderCode !== '(Tự sinh khi lưu)' ? r.orderCode : ''
  );
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = React.useRef<NodeJS.Timeout | null>(null);
  const inFlightCodeRef = React.useRef<string>('');
  const lastSearchedCodeRef = React.useRef<string>(
    r.id ? (r.orderCode || '').trim().toUpperCase() : ''
  );

  useEffect(() => {
    const fresh = r.orderCode && r.orderCode !== '(Tự sinh khi lưu)' ? r.orderCode : '';
    setValue(fresh);
    if (r.id) {
      lastSearchedCodeRef.current = fresh.trim().toUpperCase();
    }
  }, [r.orderCode, r.id]);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, []);

  const performSearch = useCallback(
    async (codeToSearch: string) => {
      const trimmed = codeToSearch.trim().toUpperCase();
      if (!trimmed) return;
      const allRows = meta?.allRows || [];
      const currentRow = allRows[idx] || r;

      if (inFlightCodeRef.current === trimmed) return;
      if (lastSearchedCodeRef.current === trimmed) return;

      inFlightCodeRef.current = trimmed;
      setIsSearching(true);
      const token = tokenManager.getAccessToken();

      try {
        let foundOrder: any = null;
        let foundInHubStock = false;
        const otherRows = (meta?.allRows || []).filter((_, otherIdx) => otherIdx !== idx);
        const usedIds = new Set(
          otherRows
            .map((o) => o.id)
            .filter((v) => v !== undefined && v !== null)
            .map(String)
        );

        // 1. Tìm trong hàng đang lưu kho tại Hub hiện tại (cùng phạm vi với modal tra cứu)
        const q = new URLSearchParams({
          page: '1',
          limit: '20',
          search: trimmed,
          flow: 'OUTBOUND_LOOKUP'
        });

        const resWarehouse = await fetch(`/api/v1/warehouse/orders?${q.toString()}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          }
        });

        if (!resWarehouse.ok) {
          throw new Error('Không thể tra cứu tồn kho khả dụng.');
        }

        const resData = await resWarehouse.json().catch(() => null);
        const items: any[] = Array.isArray(resData?.data)
          ? resData.data
          : Array.isArray(resData?.data?.data)
            ? resData.data.data
            : [];
        const matches = items.filter((it) => it.orderCode?.trim().toUpperCase() === trimmed);
        // One order code may hold several cargo lines: prefer a line not yet on the note
        // that still has stock here, then any unused line, then the first match.
        foundOrder =
          matches.find((it) => !usedIds.has(String(it.id)) && availableOutboundStock(it) > 0) ??
          matches.find((it) => !usedIds.has(String(it.id))) ??
          matches[0] ??
          null;
        foundInHubStock = !!foundOrder;

        if (foundOrder && foundOrder.orderCode) {
          lastSearchedCodeRef.current = foundOrder.orderCode.trim().toUpperCase();

          const isDraft = ['DRAFT', 'PENDING', 'WAITING'].includes(
            String(foundOrder.hubStatus ?? foundOrder.status ?? '').toUpperCase()
          );

          const hasPendingInbound = Boolean(
            foundOrder.hasPendingInboundTrip ||
            (foundOrder.pendingInboundTripCodes && foundOrder.pendingInboundTripCodes.length > 0)
          );

          // Orders outside this hub's stock (on the way, dispatched...) cannot be exported here.
          // Đối với đơn nháp / đơn có chuyến nhập nháp tại kho: tính số kiện khả dụng qua availableOutboundStock
          const availStock =
            foundInHubStock || isDraft || hasPendingInbound
              ? availableOutboundStock(foundOrder)
              : 0;

          if (isOutbound && availStock <= 0) {
            if (Number(foundOrder.pendingOutboundQuantity) > 0) {
              toast.error(
                `Đơn hàng ${foundOrder.orderCode} đã được xếp hết số kiện vào chuyến xe chờ xuất (${foundOrder.pendingOutboundTripCodes?.join(', ') || 'khác'}). Không thể thêm vào chuyến xe này!`
              );
            } else {
              toast.error(`Đơn hàng ${foundOrder.orderCode} đã hết tồn kho khả dụng tại kho này!`);
            }
            return;
          }

          // Trùng thực sự = cùng một dòng hàng (cùng id hoặc cùng mã vận đơn trên phiếu xuất)
          const usedCodes = new Set(
            otherRows.map((o) => o.orderCode?.trim().toUpperCase()).filter(Boolean)
          );
          const isDuplicate =
            usedIds.has(String(foundOrder.id)) ||
            (isOutbound && usedCodes.has(foundOrder.orderCode.trim().toUpperCase()));
          if (isDuplicate && isOutbound) {
            toast.error(
              `Đơn hàng ${foundOrder.orderCode} đã được chọn ở một dòng khác trên phiếu xuất! Vui lòng gộp số lượng vào dòng đó.`
            );
            lastSearchedCodeRef.current = '';
            setValue('');
            meta?.updateRow(idx, {
              ...currentRow,
              id: undefined,
              orderCode: '',
              goodsDescription: '',
              totalQuantity: 1,
              remainingQuantity: undefined,
              quantityToExport: 1,
              totalWeight: 0,
              totalVolume: 0
            });
            return;
          }

          const remWeight = availableOutboundWeight(foundOrder, availStock);
          const remVolume = availableOutboundVolume(foundOrder, availStock);

          const updatedRow: WarehouseRowItem = {
            ...currentRow,
            id: foundOrder.id,
            isExistingOrder: true,
            status: foundOrder.status,
            hubStatus: foundOrder.hubStatus,
            orderCode: foundOrder.orderCode,
            goodsDescription: foundOrder.goodsDescription || '',
            totalQuantity: availStock,
            remainingQuantity: availStock,
            quantityToExport: availStock,
            inboundQuantity: foundOrder.inboundQuantity,
            outboundQuantity: foundOrder.outboundQuantity,
            baseOrderQuantity: availStock,
            baseOrderWeight: remWeight,
            baseOrderVolume: remVolume,
            totalWeight: remWeight,
            totalVolume: remVolume,
            pickupAddress:
              foundOrder.originHub || foundOrder.pickupAddress || currentRow.pickupAddress,
            deliveryAddress:
              foundOrder.destinationHub ||
              foundOrder.deliveryAddress ||
              (foundOrder.route?.includes('→') ? foundOrder.route.split('→')[1]?.trim() : '') ||
              '',
            originalDeliveryAddress:
              foundOrder.destinationHub ||
              foundOrder.deliveryAddress ||
              (foundOrder.route?.includes('→') ? foundOrder.route.split('→')[1]?.trim() : '') ||
              '',
            province: foundOrder.province || currentRow.province || '',
            accompanyingDocs: foundOrder.accompanyingDocs || currentRow.accompanyingDocs || '',
            notes: foundOrder.notes || '',
            destinationHubId: foundOrder.destinationHubId || null,
            destinationHub: foundOrder.destinationHubEntity || null,
            deliveryMode: 'DIRECT_CUSTOMER',
            hasPendingInboundTrip: Boolean(foundOrder.hasPendingInboundTrip),
            pendingInboundTripCodes: foundOrder.pendingInboundTripCodes || [],
            pendingInboundQuantity: foundOrder.pendingInboundQuantity || 0
          };

          meta?.updateRow(idx, updatedRow);
          setValue(foundOrder.orderCode);
          if (isDraft) {
            toast.success(
              `Đã chọn đơn nháp ${foundOrder.orderCode} (${availStock} kiện) vào chuyến xe!`
            );
          } else if (availStock > 0) {
            toast.success(
              `Đã tìm thấy đơn hàng ${foundOrder.orderCode} (Tồn khả dụng: ${availStock} kiện)!`
            );
          } else {
            toast.warning(
              `Đơn hàng ${foundOrder.orderCode} hiện không còn tồn khả dụng tại kho này, không thể xuất.`
            );
          }
        } else {
          lastSearchedCodeRef.current = trimmed;
          meta?.updateRow(idx, {
            ...currentRow,
            id: undefined,
            orderCode: trimmed,
            goodsDescription: '',
            totalQuantity: 1,
            remainingQuantity: 0,
            quantityToExport: 1,
            totalWeight: 0,
            totalVolume: 0
          });
          toast.error(
            `Mã ${trimmed} không có tồn kho khả dụng tại Hub hiện tại. Kiểm tra lại mã hoặc tình trạng nhập kho.`
          );
        }
      } catch (err) {
        lastSearchedCodeRef.current = trimmed;
        toast.error(`Lỗi khi tìm kiếm đơn hàng "${trimmed}"`);
      } finally {
        inFlightCodeRef.current = '';
        setIsSearching(false);
      }
    },
    [idx, meta, r]
  );

  const performSearchRef = React.useRef(performSearch);
  useEffect(() => {
    performSearchRef.current = performSearch;
  }, [performSearch]);

  const performInboundSearch = useCallback(
    async (codeToSearch: string) => {
      const trimmed = codeToSearch.trim().toUpperCase();
      if (!trimmed || trimmed === '(TỰ SINH KHI LƯU)' || trimmed === 'TỰ SINH') return;
      if (inFlightCodeRef.current === trimmed || lastSearchedCodeRef.current === trimmed) return;

      inFlightCodeRef.current = trimmed;
      setIsSearching(true);
      const allRows = meta?.allRows || [];
      const currentRow = allRows[idx] || r;
      const earlierMatch = allRows
        .slice(0, idx)
        .find((rowItem) => rowItem.orderCode?.trim().toUpperCase() === trimmed);

      try {
        const res = await apiClient.get<{ data?: any }>(
          `/api/v1/orders/${encodeURIComponent(trimmed)}`
        );
        const foundOrder = res.data?.data || res.data;

        if (foundOrder && foundOrder.orderCode) {
          lastSearchedCodeRef.current = foundOrder.orderCode.trim().toUpperCase();

          const lockedDeliveryAddr =
            (foundOrder.route?.includes('→') ? foundOrder.route.split('→')[1]?.trim() : '') ||
            foundOrder.destinationHub ||
            foundOrder.deliveryAddress ||
            currentRow.deliveryAddress ||
            '';

          const updatedRow: WarehouseRowItem = {
            ...currentRow,
            orderCode: foundOrder.orderCode,
            isExistingOrder: true,
            goodsDescription: foundOrder.goodsDescription || currentRow.goodsDescription || '',
            pickupAddress:
              currentRow.pickupAddress?.trim() ||
              foundOrder.originHub ||
              foundOrder.pickupAddress ||
              '',
            deliveryAddress: lockedDeliveryAddr,
            originalDeliveryAddress: lockedDeliveryAddr,
            province: foundOrder.province || currentRow.province || '',
            accompanyingDocs: foundOrder.accompanyingDocs || currentRow.accompanyingDocs || '',
            notes: currentRow.notes?.trim() || foundOrder.notes || '',
            destinationHubId: foundOrder.destinationHubId || currentRow.destinationHubId || null,
            destinationHub: foundOrder.destinationHubEntity || currentRow.destinationHub || null,
            deliveryMode: (foundOrder.destinationHubEntity?.level === 2
              ? 'XE_BO'
              : foundOrder.destinationHubEntity?.level === 1 || foundOrder.destinationHubId
                ? 'HUB_L1'
                : currentRow.deliveryMode || 'DIRECT_CUSTOMER') as
              | 'DIRECT_CUSTOMER'
              | 'HUB_L1'
              | 'XE_BO',
            // Giữ nguyên số kiện, số kg, số m³ theo thực tế của xe hiện tại (không lấy tổng đơn cũ)
            totalQuantity:
              currentRow.totalQuantity && Number(currentRow.totalQuantity) > 0
                ? currentRow.totalQuantity
                : 1,
            totalWeight:
              currentRow.totalWeight !== undefined && Number(currentRow.totalWeight) >= 0
                ? currentRow.totalWeight
                : 0,
            totalVolume:
              currentRow.totalVolume !== undefined && Number(currentRow.totalVolume) >= 0
                ? currentRow.totalVolume
                : 0
          };

          meta?.updateRow(idx, updatedRow);
          setValue(foundOrder.orderCode);
          toast.success(
            `Đã nhận diện đơn hàng ${foundOrder.orderCode} — Khóa thông tin gốc, chỉ chỉnh sửa Điểm lấy, Số kiện, Số kg, Số khối!`
          );
        }
      } catch (err) {
        if (axios.isAxiosError(err) && err.response?.status === 404) {
          lastSearchedCodeRef.current = trimmed;
          if (earlierMatch) {
            meta?.updateRow(idx, {
              ...currentRow,
              orderCode: trimmed,
              isExistingOrder: true,
              goodsDescription: earlierMatch.goodsDescription || currentRow.goodsDescription || '',
              deliveryAddress: earlierMatch.deliveryAddress || currentRow.deliveryAddress || '',
              province: earlierMatch.province || currentRow.province || '',
              accompanyingDocs: earlierMatch.accompanyingDocs || currentRow.accompanyingDocs || '',
              destinationHubId:
                earlierMatch.destinationHubId ?? currentRow.destinationHubId ?? null,
              destinationHub: earlierMatch.destinationHub ?? currentRow.destinationHub ?? null,
              deliveryMode:
                earlierMatch.deliveryMode || currentRow.deliveryMode || 'DIRECT_CUSTOMER'
            });
            toast.info(
              `Mã vận đơn ${trimmed} trùng với dòng phía trên — Đã đồng bộ & khóa thông tin gốc!`
            );
          } else if (currentRow.isExistingOrder) {
            meta?.updateRow(idx, {
              ...currentRow,
              orderCode: trimmed,
              isExistingOrder: false
            });
          }
        }
      } finally {
        inFlightCodeRef.current = '';
        setIsSearching(false);
      }
    },
    [idx, meta, r]
  );

  const performInboundSearchRef = React.useRef(performInboundSearch);
  useEffect(() => {
    performInboundSearchRef.current = performInboundSearch;
  }, [performInboundSearch]);

  const handleOutboundChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value.toUpperCase();
    if (nextVal.trim() !== lastSearchedCodeRef.current) {
      lastSearchedCodeRef.current = '';
    }
    setValue(nextVal);
    meta?.updateData(idx, 'orderCode', nextVal);

    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  };

  const handleInboundChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value.toUpperCase();
    setValue(nextVal);
    const allRows = meta?.allRows || [];
    const currentRow = allRows[row.index] || row.original;
    if (currentRow.isExistingOrder && nextVal.trim() !== lastSearchedCodeRef.current) {
      meta?.updateRow(row.index, {
        ...currentRow,
        orderCode: nextVal,
        isExistingOrder: false
      });
    } else {
      meta?.updateData(row.index, column.id, nextVal);
    }

    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (e.key === 'Enter') {
        e.preventDefault();
      }
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (value.trim()) {
        if (isOutbound) {
          performSearch(value);
        } else {
          performInboundSearch(value);
        }
      }
    }
  };

  const handleBlur = () => {
    const trimmed = value.trim().toUpperCase();
    if (trimmed && trimmed !== lastSearchedCodeRef.current) {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
      if (isOutbound) {
        performSearch(trimmed);
      } else {
        performInboundSearch(trimmed);
      }
    }
  };

  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    false,
    table.options.meta?.isOutboundMode
  );

  if (isOutbound) {
    const isSelectedOutbound = Boolean(row.original.id || row.original.isExistingOrder);
    return (
      <div className='relative'>
        <Input
          value={value}
          onChange={handleOutboundChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          disabled={isSelectedOutbound}
          className={cn(
            'h-7 px-1 text-[10px] md:text-[10px] font-mono font-bold uppercase tracking-tight text-blue-700 dark:text-blue-300 min-w-0 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:text-slate-600 dark:disabled:text-slate-400 disabled:cursor-not-allowed',
            isSearching && 'pr-5'
          )}
          title={
            isSelectedOutbound
              ? 'Mã vận đơn đã được chọn và khóa thông tin. Để xóa hoặc đổi mã khác, vui lòng nhấn nút thùng rác ở cột Thao tác.'
              : 'Nhập mã đơn hàng (nhấn Enter hoặc Tab để tra cứu)'
          }
        />
        {isSearching && (
          <IconLoader2 className='absolute right-1.5 top-1.5 h-3.5 w-3.5 text-blue-600 animate-spin pointer-events-none' />
        )}
      </div>
    );
  }

  return (
    <div className='relative'>
      <Input
        value={value}
        onChange={handleInboundChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        disabled={isRowInbound}
        required
        placeholder='Mã vận đơn'
        title='Nhập mã vận đơn (nhấn Enter hoặc Tab để tự động nhận diện và điền thông tin).'
        className={cn(
          'h-7 px-1 text-[10px] md:text-[10px] font-mono font-bold uppercase tracking-tight text-slate-800 dark:text-slate-100 focus:ring-blue-500 focus:border-blue-500',
          isSearching && 'pr-5',
          !value.trim()
            ? 'border-red-400 bg-red-50/30 text-red-950 dark:bg-red-950/30 dark:border-red-800 dark:text-red-200'
            : 'border-slate-300 dark:border-slate-700'
        )}
      />
      {isSearching && (
        <IconLoader2 className='absolute right-1.5 top-1.5 h-3.5 w-3.5 text-blue-600 animate-spin pointer-events-none' />
      )}
    </div>
  );
}

function PickupAddressCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const isOutbound = table.options.meta?.isOutboundMode;
  const isSelectedOutbound = isOutbound && Boolean(row.original.id || row.original.isExistingOrder);
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    false,
    table.options.meta?.isOutboundMode
  );
  const initialValue = getValue() ?? '';
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setValue(nextVal);
    table.options.meta?.updateData(row.index, column.id, nextVal);
  };

  return (
    <textarea
      rows={2}
      value={value}
      onChange={handleChange}
      disabled={isRowInbound || isSelectedOutbound}
      placeholder=''
      className='w-full text-[10px] rounded-md border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-900 p-1 resize-none text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 leading-normal min-h-11.5 disabled:opacity-70 disabled:cursor-not-allowed'
    />
  );
}

function GoodsDescriptionCell({
  getValue,
  row,
  column,
  table
}: CellContext<WarehouseRowItem, any>) {
  const isOutbound = table.options.meta?.isOutboundMode;
  const isSelectedOutbound = isOutbound && Boolean(row.original.id || row.original.isExistingOrder);
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    false,
    table.options.meta?.isOutboundMode
  );
  const isLockedExistingWaybill = isExistingInboundWaybillLocked(
    row.original,
    row.index,
    table.options.meta
  );
  const initialValue = getValue() ?? '';
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setValue(nextVal);
    table.options.meta?.updateData(row.index, column.id, nextVal);
  };

  return (
    <div className='relative'>
      <Input
        value={value}
        onChange={handleChange}
        disabled={isRowInbound || isLockedExistingWaybill || isSelectedOutbound}
        title={
          isLockedExistingWaybill
            ? 'Khóa cứng tên hàng theo thông tin lần đầu nhập của mã vận đơn'
            : undefined
        }
        placeholder=''
        className='h-7 px-1.5 text-[10px] font-medium border-slate-300 dark:border-slate-700 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:opacity-75 disabled:cursor-not-allowed'
      />
    </div>
  );
}

function QuantityCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const r = row.original;
  const isOutbound = table.options.meta?.isOutboundMode;
  const initialValue = getValue() ?? 1;
  const [value, setValue] = useState<string | number>(initialValue);
  const [calculationMessage, setCalculationMessage] = useState('');
  const calculationTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  useEffect(
    () => () => {
      if (calculationTimerRef.current) clearTimeout(calculationTimerRef.current);
    },
    []
  );

  const availStock =
    r.remainingQuantity !== undefined && r.remainingQuantity !== null
      ? r.remainingQuantity
      : undefined;
  const rowIdentity = `${String(r.id ?? '')}:${r.orderCode}:${row.index}`;

  const baseQty = Number(r.baseOrderQuantity ?? availStock ?? r.inboundQuantity ?? r.totalQuantity);
  const baseWeight = Number(r.baseOrderWeight ?? r.totalWeight);
  const baseVolume = Number(r.baseOrderVolume ?? r.totalVolume);

  useEffect(() => {
    if (calculationTimerRef.current) {
      clearTimeout(calculationTimerRef.current);
      calculationTimerRef.current = null;
    }
    setCalculationMessage('');
  }, [rowIdentity]);

  function scheduleProportionalCalculation(rawQuantity: string) {
    if (!isOutbound) return;
    if (calculationTimerRef.current) clearTimeout(calculationTimerRef.current);
    setCalculationMessage('');
    calculationTimerRef.current = setTimeout(() => {
      calculationTimerRef.current = null;
      const requestedQty = Number(rawQuantity);
      let reason = '';
      if (!rawQuantity.trim() || !Number.isFinite(requestedQty) || requestedQty <= 0) {
        reason = 'Nhập số kiện lớn hơn 0 để tính kg và m³.';
      } else if (availStock === undefined || !Number.isFinite(availStock) || availStock <= 0) {
        reason = 'Không có số kiện tồn khả dụng để làm căn cứ tính.';
      } else if (requestedQty > availStock) {
        reason = `Số kiện xuất vượt tồn khả dụng (${availStock} kiện).`;
      } else if (!Number.isFinite(baseQty) || baseQty <= 0) {
        reason = 'Thiếu số kiện tồn gốc để tính tỷ lệ.';
      } else if (
        !Number.isFinite(baseWeight) ||
        baseWeight <= 0 ||
        !Number.isFinite(baseVolume) ||
        baseVolume <= 0
      ) {
        reason = 'Số kg và số m³ gốc phải lớn hơn 0 mới tính được.';
      }

      if (reason) {
        setCalculationMessage(reason);
        return;
      }

      table.options.meta?.updateRowFields(row.index, {
        totalQuantity: requestedQty,
        quantityToExport: requestedQty,
        totalWeight: proportionalMetric(baseWeight, requestedQty, baseQty),
        totalVolume: proportionalMetric(baseVolume, requestedQty, baseQty)
      });
      setCalculationMessage('Đã tự tính kg và m³ theo số kiện.');
    }, 1000);
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setValue(raw);
    const parsed = parseInt(raw, 10);
    if (!isNaN(parsed)) {
      if (isOutbound) {
        table.options.meta?.updateRow(row.index, {
          ...r,
          totalQuantity: parsed,
          quantityToExport: parsed
        });
      } else {
        table.options.meta?.updateData(row.index, column.id, parsed);
      }
    }
    scheduleProportionalCalculation(raw);
  };

  const handleBlur = () => {
    if (value === '' || isNaN(Number(value))) {
      if (isOutbound) {
        setValue('');
        table.options.meta?.updateRowFields(row.index, { totalQuantity: 0, quantityToExport: 0 });
      } else {
        setValue(1);
        table.options.meta?.updateData(row.index, column.id, 1);
      }
    }
  };

  const handleCellPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || text.includes('\t') || text.includes('\n')) return;
    e.preventDefault();
    const parsed = parseLocalizedQuantity(text, true, 0);
    setValue(parsed);
    if (isOutbound) {
      table.options.meta?.updateRow(row.index, {
        ...r,
        totalQuantity: parsed,
        quantityToExport: parsed
      });
      scheduleProportionalCalculation(String(parsed));
    } else {
      table.options.meta?.updateData(row.index, column.id, parsed);
    }
  };

  const isExceeded = isOutbound && availStock !== undefined && Number(value) > availStock;
  const isPartialExport = Boolean(
    isOutbound && availStock !== undefined && Number(value) > 0 && Number(value) < availStock
  );

  const isRowInbound = isRowInboundLocked(
    r,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    true,
    table.options.meta?.isOutboundMode
  );

  const handleApplyProportional = () => {
    if (isRowInbound) return;
    const currentQty = Math.max(1, Number(value) || 1);
    if (calculationTimerRef.current) {
      clearTimeout(calculationTimerRef.current);
      calculationTimerRef.current = null;
    }
    setCalculationMessage('');
    const calcWeight = proportionalMetric(baseWeight, currentQty, baseQty);
    const calcVolume = proportionalMetric(baseVolume, currentQty, baseQty);
    table.options.meta?.updateRow(row.index, {
      ...r,
      totalQuantity: currentQty,
      quantityToExport: currentQty,
      totalWeight: calcWeight,
      totalVolume: calcVolume
    });
    toast.success(
      `Đã áp dụng công thức tam suất (${currentQty}/${baseQty} kiện): ${calcVolume} m³ • ${calcWeight} kg`
    );
  };

  return (
    <div className='space-y-0.5'>
      <div className='flex items-center gap-0.5'>
        <Input
          type='number'
          min={isOutbound ? 0 : 1}
          max={isOutbound && availStock !== undefined ? availStock : undefined}
          value={value}
          onChange={handleChange}
          onPaste={handleCellPaste}
          onBlur={handleBlur}
          disabled={isRowInbound}
          data-testid={`input-quantity-${row.index}`}
          className={cn(
            'h-7 px-1 text-[10px] text-right font-bold flex-1 min-w-0',
            isExceeded
              ? 'border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40 dark:border-red-600 dark:text-red-300'
              : 'border-slate-300 dark:border-slate-700'
          )}
        />
        {isOutbound && (
          <button
            type='button'
            data-testid={`btn-calc-proportional-${row.index}`}
            data-active={isPartialExport ? 'true' : 'false'}
            onClick={handleApplyProportional}
            disabled={isRowInbound}
            title={
              isPartialExport
                ? 'Số kiện xuất < tồn kho: Nhấn để áp dụng công thức tam suất tính m³ và kg'
                : 'Tính tam suất m³ và kg theo số kiện xuất'
            }
            className={cn(
              'h-7 w-6 shrink-0 inline-flex items-center justify-center rounded border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
              isPartialExport
                ? 'bg-amber-500 text-white border-amber-600 shadow-xs hover:bg-amber-600 ring-2 ring-amber-400/60 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400'
                : 'bg-slate-100 text-slate-400 border-slate-300 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-300 dark:bg-slate-800 dark:text-slate-500 dark:border-slate-700'
            )}
          >
            <IconCalculator className='h-3.5 w-3.5' />
          </button>
        )}
      </div>
      {isOutbound && availStock !== undefined && (
        <div
          className={cn(
            'text-[9px] text-right font-semibold leading-tight',
            isExceeded
              ? 'text-red-600 font-bold'
              : isPartialExport
                ? 'text-amber-600 dark:text-amber-400 font-bold'
                : 'text-slate-500'
          )}
        >
          {isExceeded ? `Vượt tồn!` : `Tồn: ${availStock}`}
        </div>
      )}
      {isOutbound && calculationMessage && (
        <div
          role='status'
          data-testid={`proportional-calculation-status-${row.index}`}
          className={cn(
            'text-[9px] leading-tight',
            calculationMessage.startsWith('Đã tự tính')
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-amber-700 dark:text-amber-400'
          )}
        >
          {calculationMessage}
        </div>
      )}
    </div>
  );
}

function WeightCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    true,
    table.options.meta?.isOutboundMode
  );
  const initialValue = getValue() ?? 0;
  const [value, setValue] = useState<string | number>(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setValue(raw);
    const parsed = parseFloat(raw);
    if (!isNaN(parsed)) {
      table.options.meta?.updateData(row.index, column.id, parsed);
    }
  };

  const handleBlur = () => {
    if (value === '' || isNaN(Number(value))) {
      setValue(0);
      table.options.meta?.updateData(row.index, column.id, 0);
    }
  };

  const handleWeightPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || text.includes('\t') || text.includes('\n')) return;
    e.preventDefault();
    let parsed: number;
    try {
      parsed = parseLocalizedNumber(text, { isWeightKg: true });
    } catch (error) {
      if (error instanceof AmbiguousLocalizedNumberError) {
        toast.error('Định dạng số kg chưa rõ. Hãy nhập rõ dấu thập phân và dấu phân cách hàng nghìn.');
        return;
      }
      throw error;
    }
    setValue(parsed);
    table.options.meta?.updateData(row.index, column.id, parsed);
  };

  return (
    <Input
      type='number'
      step='any'
      min={0}
      value={value}
      onChange={handleChange}
      onPaste={handleWeightPaste}
      onBlur={handleBlur}
      disabled={isRowInbound}
      data-testid={`input-weight-${row.index}`}
      className='h-7 px-1 text-[10px] text-right font-bold border-slate-300 dark:border-slate-700'
    />
  );
}

function VolumeCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    true,
    table.options.meta?.isOutboundMode
  );
  const initialValue = getValue() ?? 0;
  const [value, setValue] = useState<string | number>(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setValue(raw);
    const parsed = parseFloat(raw);
    if (!isNaN(parsed)) {
      table.options.meta?.updateData(row.index, column.id, parsed);
    }
  };

  const handleBlur = () => {
    if (value === '' || isNaN(Number(value))) {
      setValue(0);
      table.options.meta?.updateData(row.index, column.id, 0);
    }
  };

  const handleVolumePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || text.includes('\t') || text.includes('\n')) return;
    e.preventDefault();
    const parsed = parseLocalizedNumber(text);
    setValue(parsed);
    table.options.meta?.updateData(row.index, column.id, parsed);
  };

  return (
    <Input
      type='number'
      step='0.01'
      min={0}
      value={value}
      onChange={handleChange}
      onPaste={handleVolumePaste}
      onBlur={handleBlur}
      disabled={isRowInbound}
      data-testid={`input-volume-${row.index}`}
      className='h-7 px-1 text-[10px] text-right font-bold border-slate-300 dark:border-slate-700'
    />
  );
}

function DeliveryAddressCell({ row, table }: CellContext<WarehouseRowItem, unknown>) {
  const r = row.original;
  const idx = row.index;
  const meta = table.options.meta;
  const level1Hubs = meta?.level1Hubs || [];
  const level2XeBoHubs = meta?.level2XeBoHubs || [];

  const [addressText, setAddressText] = useState(r.deliveryAddress || '');
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    setAddressText(r.deliveryAddress || '');
  }, [r.deliveryAddress]);

  const handleAddressTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setAddressText(nextVal);
    meta?.updateData(idx, 'deliveryAddress', nextVal);
  };

  const handleSelectDestination = (hub: HubOption) => {
    const isL1 =
      hub.level === 1 &&
      !hub.code?.startsWith('XB-') &&
      !hub.code?.startsWith('HUB-BO-') &&
      !hub.name?.toLowerCase().includes('xe bo');
    const mode = isL1 ? 'HUB_L1' : 'XE_BO';
    const label =
      hub.address && !hub.name.includes(hub.address) ? `${hub.name} — ${hub.address}` : hub.name;

    meta?.updateRow(idx, {
      ...r,
      deliveryMode: mode,
      destinationHubId: hub.id,
      deliveryAddress: label,
      destinationHub: hub
    });
    setModalOpen(false);
  };

  const handleResetToOriginal = () => {
    const orig = r.originalDeliveryAddress || r.deliveryAddress || '';
    meta?.updateRow(idx, {
      ...r,
      deliveryMode: 'DIRECT_CUSTOMER',
      destinationHubId: null,
      deliveryAddress: orig,
      destinationHub: null
    });
    setAddressText(orig);
    setModalOpen(false);
  };

  const isRowInbound = isRowInboundLocked(
    r,
    meta?.isInboundTripMode,
    meta?.isAdmin,
    false,
    meta?.isOutboundMode
  );
  const isLockedExistingWaybill = isExistingInboundWaybillLocked(r, idx, meta);
  const isOutbound = meta?.isOutboundMode;

  if (!isOutbound) {
    return (
      <div className='space-y-1'>
        {/* Temporarily hide the unload badge.
        {meta?.isInboundTripMode && r.isForCurrentHub !== false && (
          <div className='flex items-center gap-1'>
            <span className='inline-flex items-center text-[9px] px-1 py-0 h-4 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800 font-semibold'>
              Dỡ kho này (Luân chuyển)
            </span>
          </div>
        )} */}
        {/* Temporarily hide the stay-on-vehicle badge.
        {meta?.isInboundTripMode && r.isForCurrentHub === false && (
          <div className='flex items-center gap-1'>
            <span className='inline-flex items-center text-[9px] px-1 py-0 h-4 rounded bg-slate-100 text-slate-600 border border-slate-300 dark:bg-slate-800 dark:text-slate-400 font-medium'>
              Lưu xe (Không dỡ)
            </span>
          </div>
        )} */}
        <textarea
          rows={2}
          value={addressText}
          onChange={handleAddressTextChange}
          disabled={isRowInbound || isLockedExistingWaybill}
          title={
            isLockedExistingWaybill
              ? 'Khóa cứng địa điểm giao theo thông tin lần đầu nhập của mã vận đơn'
              : undefined
          }
          placeholder=''
          className='w-full text-[10px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 resize-none text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 leading-normal min-h-11.5 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:opacity-75 disabled:cursor-not-allowed'
        />
      </div>
    );
  }

  const isChangedHub =
    r.deliveryMode === 'HUB_L1' ||
    r.deliveryMode === 'XE_BO' ||
    (r.destinationHubId !== undefined &&
      r.destinationHubId !== null &&
      Number(r.destinationHubId) > 0);

  return (
    <div className='space-y-1'>
      {isChangedHub ? (
        (() => {
          const { hub, isXeBo } = resolveHubOption(
            r.destinationHub,
            r.destinationHubId,
            r.deliveryAddress,
            level1Hubs,
            level2XeBoHubs,
            r.deliveryMode
          );

          return (
            <DestinationHubInfoCard
              hub={hub}
              isXeBo={isXeBo}
              onResetToOriginal={handleResetToOriginal}
              onChangeDestination={() => setModalOpen(true)}
            />
          );
        })()
      ) : (
        <div className='space-y-1'>
          <textarea
            rows={2}
            value={addressText}
            onChange={handleAddressTextChange}
            disabled={isRowInbound}
            placeholder='Địa chỉ giao khách...'
            className='w-full text-[10px] rounded-md border border-slate-300 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/80 p-1 resize-none text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 leading-normal min-h-10 disabled:opacity-70 disabled:cursor-not-allowed'
          />
          <button
            type='button'
            onClick={() => setModalOpen(true)}
            disabled={isRowInbound}
            className='w-full h-6 px-1.5 rounded text-[10px] font-semibold text-[#0F3D62] dark:text-blue-300 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
          >
            <IconMapPin className='h-3 w-3 text-blue-600' />
            <span>Thay đổi địa chỉ (Điều chuyển)</span>
          </button>
        </div>
      )}

      {/* Destination Selection Modal */}
      <WarehouseDestinationModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSelect={handleSelectDestination}
        onResetToOriginal={handleResetToOriginal}
        selectedHubId={r.destinationHubId}
        orderCode={r.orderCode}
        originalAddress={r.originalDeliveryAddress}
        currentAddress={r.deliveryAddress}
        level1Hubs={level1Hubs}
        level2XeBoHubs={level2XeBoHubs}
      />
    </div>
  );
}

function ProvinceCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const isOutbound = table.options.meta?.isOutboundMode;
  const isSelectedOutbound = isOutbound && Boolean(row.original.id || row.original.isExistingOrder);
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    false,
    table.options.meta?.isOutboundMode
  );
  const isLockedExistingWaybill = isExistingInboundWaybillLocked(
    row.original,
    row.index,
    table.options.meta
  );
  const initialValue = getValue() ?? '';
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  return (
    <ProvinceAutocomplete
      value={value}
      references={table.options.meta?.provinceReferences ?? []}
      onChange={(nextValue) => {
        setValue(nextValue);
        table.options.meta?.updateData(row.index, column.id, nextValue);
      }}
      disabled={isRowInbound || isLockedExistingWaybill || isSelectedOutbound}
      required
      title={
        isLockedExistingWaybill
          ? 'Khóa cứng tỉnh/TP theo thông tin lần đầu nhập của mã vận đơn'
          : undefined
      }
      placeholder='Tìm tỉnh/thành...'
      className='w-full rounded-md border-slate-300 bg-white p-1 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:opacity-75 disabled:cursor-not-allowed'
    />
  );
}

function AccompanyingDocsCell({
  getValue,
  row,
  column,
  table
}: CellContext<WarehouseRowItem, any>) {
  const isOutbound = table.options.meta?.isOutboundMode;
  const isSelectedOutbound = isOutbound && Boolean(row.original.id || row.original.isExistingOrder);
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    false,
    table.options.meta?.isOutboundMode
  );
  const isLockedExistingWaybill = isExistingInboundWaybillLocked(
    row.original,
    row.index,
    table.options.meta
  );
  const initialValue = getValue() ?? '';
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setValue(nextVal);
    table.options.meta?.updateData(row.index, column.id, nextVal);
  };

  return (
    <Input
      type='text'
      value={value}
      onChange={handleChange}
      disabled={isRowInbound || isLockedExistingWaybill || isSelectedOutbound}
      title={
        isLockedExistingWaybill
          ? 'Khóa cứng chứng từ theo thông tin lần đầu nhập của mã vận đơn'
          : undefined
      }
      placeholder=''
      className='h-7 px-1.5 text-[10px] font-medium border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:opacity-75 disabled:cursor-not-allowed'
    />
  );
}

function NotesCell({ getValue, row, column, table }: CellContext<WarehouseRowItem, any>) {
  const isOutbound = table.options.meta?.isOutboundMode;
  const isSelectedOutbound = isOutbound && Boolean(row.original.id || row.original.isExistingOrder);
  const isRowInbound = isRowInboundLocked(
    row.original,
    table.options.meta?.isInboundTripMode,
    table.options.meta?.isAdmin,
    true,
    table.options.meta?.isOutboundMode
  );
  const initialValue = getValue() ?? '';
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    setValue(nextVal);
    table.options.meta?.updateData(row.index, column.id, nextVal);
  };

  return (
    <textarea
      rows={2}
      value={value}
      onChange={handleChange}
      disabled={isRowInbound || isSelectedOutbound}
      placeholder=''
      className='w-full text-[10px] rounded-md border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-900 p-1 resize-none text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 leading-normal min-h-11.5 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:opacity-75 disabled:cursor-not-allowed'
    />
  );
}

function ActionsCell({ row, table }: CellContext<WarehouseRowItem, unknown>) {
  const r = row.original;
  const idx = row.index;
  const meta = table.options.meta;
  const rowsCount = meta?.rowsCount ?? 1;
  const isInboundTripMode = meta?.isInboundTripMode ?? false;
  const isOrderInbound = isRowInboundLocked(
    r,
    isInboundTripMode,
    meta?.isAdmin,
    false,
    meta?.isOutboundMode
  );
  const isLoadingThisRow = meta?.loadingRowIndex === idx;

  const resolvedHubForPrint =
    r.deliveryMode === 'HUB_L1' ||
    r.deliveryMode === 'XE_BO' ||
    (r.destinationHubId !== undefined &&
      r.destinationHubId !== null &&
      Number(r.destinationHubId) > 0)
      ? resolveHubOption(
          r.destinationHub,
          r.destinationHubId,
          r.deliveryAddress,
          meta?.level1Hubs ?? [],
          meta?.level2XeBoHubs ?? [],
          r.deliveryMode
        ).hub
      : null;
  const resolvedDestForPrint = resolvedHubForPrint?.name
    ? resolvedHubForPrint.address && !resolvedHubForPrint.name.includes(resolvedHubForPrint.address)
      ? `${resolvedHubForPrint.name} — ${resolvedHubForPrint.address}`
      : resolvedHubForPrint.name
    : r.deliveryAddress;

  return (
    <div className='flex items-center justify-center gap-0.5'>
      <Button
        type='button'
        size='sm'
        variant='ghost'
        onClick={() =>
          meta?.openPrintLabel?.({
            orderCode:
              r.orderCode && r.orderCode !== '(Tự sinh khi lưu)' ? r.orderCode : 'LTV2609-0025',
            goodsDescription: r.goodsDescription || 'Hàng hóa tổng quan',
            totalQuantity: r.totalQuantity || 1,
            originHub: r.pickupAddress,
            destinationHub: resolvedDestForPrint,
            deliveryAddress: resolvedDestForPrint,
            destinationHubEntity: resolvedHubForPrint || undefined,
            province: resolvedHubForPrint?.city || r.province || undefined,
            createdAt: new Date()
          })
        }
        className='h-6 w-6 p-0 text-blue-600 hover:bg-blue-100 dark:hover:bg-slate-800'
        title='In tem nhận diện A4'
      >
        <IconPrinter className='h-3.5 w-3.5' />
      </Button>

      {isInboundTripMode ? (
        isLoadingThisRow ? (
          <Button
            type='button'
            size='sm'
            variant='ghost'
            disabled
            className='h-6 w-6 p-0 text-blue-600 cursor-wait'
            title='Đang nhập kho đơn hàng này...'
          >
            <IconLoader2 className='h-3.5 w-3.5 animate-spin text-blue-600' />
          </Button>
        ) : isOrderInbound ? (
          <Button
            type='button'
            size='sm'
            variant='ghost'
            disabled
            className='h-6 w-6 p-0 text-emerald-600 opacity-80 cursor-default'
            title='Đơn hàng đã nhập kho'
          >
            <IconCircleCheck className='h-3.5 w-3.5 text-emerald-600' />
          </Button>
        ) : (
          <Button
            type='button'
            size='sm'
            variant='ghost'
            onClick={() => meta?.onInboundSingleOrder?.(idx)}
            disabled={meta?.loadingRowIndex != null}
            className='h-6 w-6 p-0 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'
            title='Nhập kho đơn hàng này (Sẵn sàng để xuất kho ngay)'
          >
            <IconBuildingWarehouse className='h-3.5 w-3.5 text-emerald-600' />
          </Button>
        )
      ) : (
        <Button
          type='button'
          size='sm'
          variant='ghost'
          onClick={() => meta?.duplicateRow?.(idx)}
          className='h-6 w-6 p-0 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800'
          title='Nhân bản dòng'
        >
          <IconCopy className='h-3.5 w-3.5' />
        </Button>
      )}

      <Button
        type='button'
        size='sm'
        variant='ghost'
        disabled={isOrderInbound || (rowsCount <= 1 && !r.orderCode && !r.goodsDescription)}
        onClick={() => meta?.deleteRow?.(idx)}
        className='h-6 w-6 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-30'
        title={isOrderInbound ? 'Đơn hàng đã nhập kho, không thể xóa' : 'Xóa dòng'}
      >
        <IconTrash className='h-3.5 w-3.5' />
      </Button>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export function WarehouseEditableGrid({
  rows,
  onChange,
  isOutboundMode = false,
  isAdmin = false,
  onRefreshMetrics,
  isLoadingMetrics = false,
  isRefreshSuggested = false,
  showAddressHint = true,
  isInboundTripMode = false,
  onInboundSingleOrder,
  loadingRowIndex = null
}: WarehouseEditableGridProps) {
  const latestRowsRef = React.useRef(rows);
  latestRowsRef.current = rows;
  const user = useAuthStore((state) => state.user);
  const resolvedIsAdmin = Boolean(
    isAdmin || user?.role === 'SUPER_ADMIN' || (user?.role as any) === 'ADMIN'
  );
  const [printLabelData, setPrintLabelData] = useState<PalletLabelData | null>(null);
  const [lookupRowIndex, setLookupRowIndex] = useState<number | null>(null);
  const [isExcelImportModalOpen, setIsExcelImportModalOpen] = useState(false);
  const [hubs, setHubs] = useState<HubOption[]>([]);
  const { data: provinceReferences = [] } = useQuery(provinceReferencesQueryOptions());

  // Fetch active hubs for destination selection. Outbound explicitly requests each level so
  // Level 2 Xe Bo destinations are supplied by the API's canonical level filter.
  React.useEffect(() => {
    const token =
      typeof window !== 'undefined'
        ? useAuthStore.getState()?.accessToken ||
          localStorage.getItem('access_token') ||
          document.cookie.match(/(?:^|; )access_token=([^;]*)/)?.[1]
        : null;

    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
    const fetchActiveHubs = async (level?: number) => {
      const endpoint = level ? `/api/v1/hubs/active?level=${level}` : '/api/v1/hubs/active';
      const response = await fetch(endpoint, {
        headers,
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) return [];
      const payload = await response.json();
      const data = Array.isArray(payload) ? payload : payload?.data;
      return Array.isArray(data) ? data : [];
    };

    const loadActiveHubs = async () => {
      const data = isOutboundMode
        ? (await Promise.all([fetchActiveHubs(1), fetchActiveHubs(2)])).flat()
        : await fetchActiveHubs();
      if (data.length > 0) setHubs(data);
    };

    void loadActiveHubs().catch((err) => {
      console.error('Failed to fetch active hubs:', err);
    });
  }, [isOutboundMode]);

  const isXeBoHub = (h: HubOption) =>
    h.level === 2 ||
    h.code?.startsWith('XB-') ||
    h.code?.startsWith('HUB-BO-') ||
    h.name?.toLowerCase().includes('xe bo');

  const level1Hubs = hubs.filter((h) => !isXeBoHub(h));
  const level2XeBoHubs = hubs.filter(isXeBoHub);

  // Update a single field in a specific row
  const updateData = useCallback(
    (rowIndex: number, columnId: string, value: unknown) => {
      onChange(
        rows.map((row, index) => {
          if (index === rowIndex) {
            return {
              ...row,
              [columnId]: value
            };
          }
          return row;
        })
      );
    },
    [rows, onChange]
  );

  // Update an entire row object
  const updateRow = useCallback(
    (rowIndex: number, updatedRow: WarehouseRowItem) => {
      onChange(
        rows.map((row, index) => {
          if (index === rowIndex) {
            return updatedRow;
          }
          return row;
        })
      );
    },
    [rows, onChange]
  );

  const updateRowFields = useCallback(
    (rowIndex: number, fields: Partial<WarehouseRowItem>) => {
      onChange(
        latestRowsRef.current.map((row, index) =>
          index === rowIndex ? { ...row, ...fields } : row
        )
      );
    },
    [onChange]
  );

  const createBlankRow = (pickup = ''): WarehouseRowItem => ({
    orderCode: '',
    pickupAddress: pickup,
    goodsDescription: '',
    totalQuantity: 1,
    totalWeight: 0,
    totalVolume: 0,
    deliveryMode: 'DIRECT_CUSTOMER',
    deliveryAddress: '',
    province: '',
    accompanyingDocs: '',
    notes: ''
  });

  // Add new empty row
  const handleAddRow = () => {
    const defaultPickup = (rows.length > 0 ? rows[rows.length - 1]?.pickupAddress : '') || '';
    onChange([...rows, createBlankRow(defaultPickup)]);
  };

  // Delete row
  const handleDeleteRow = useCallback(
    (index: number) => {
      if (rows.length <= 1) {
        onChange([createBlankRow()]);
        return;
      }
      const updated = rows.filter((_, i) => i !== index);
      onChange(updated);
    },
    [rows, onChange]
  );

  // Duplicate row
  const handleDuplicateRow = useCallback(
    (index: number) => {
      const target = rows[index];
      const duplicated: WarehouseRowItem = {
        ...target,
        id: undefined,
        orderCode: '',
        province: target.province || '',
        accompanyingDocs: target.accompanyingDocs || ''
      };
      const updated = [...rows];
      updated.splice(index + 1, 0, duplicated);
      onChange(updated);
    },
    [rows, onChange]
  );

  // Auto-resolve outbound stock & orderId when rows are pasted or imported from Excel in Outbound mode
  const hydrateOutboundRows = useCallback(
    async (targetRows: WarehouseRowItem[]) => {
      if (!isOutboundMode) return;
      const needsLookup = targetRows.some(
        (r) =>
          r.orderCode && r.orderCode.trim() !== '' && !r.orderCode.startsWith('(Tự sinh') && !r.id
      );
      if (!needsLookup) return;

      const token = tokenManager.getAccessToken();
      const seenCodes = new Set<string>();
      const hydrated: WarehouseRowItem[] = [];
      const requestedCodes = Array.from(
        new Set(
          targetRows
            .filter(
              (row) =>
                !row.id &&
                row.orderCode?.trim() &&
                !row.orderCode.trim().toUpperCase().startsWith('(TỰ SINH')
            )
            .map((row) => row.orderCode!.trim().toUpperCase())
        )
      );
      let ordersByCode = new Map<string, any>();
      try {
        const q = new URLSearchParams({
          page: '1',
          limit: String(Math.max(requestedCodes.length, 1)),
          lookupCodes: requestedCodes.join(','),
          flow: 'OUTBOUND_LOOKUP'
        });
        const res = await fetch(`/api/v1/warehouse/orders?${q.toString()}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          }
        });
        if (res.ok) {
          const json = await res.json().catch(() => null);
          const payload = json?.meta ? json : (json?.data ?? json);
          const list: any[] = Array.isArray(payload?.data)
            ? payload.data
            : Array.isArray(payload)
              ? payload
              : [];
          ordersByCode = new Map(
            list.map((order) => [order.orderCode?.trim().toUpperCase(), order])
          );
        }
      } catch {
        // Keep pasted rows intact; outbound validation handles lookup failures.
      }

      for (const rowItem of targetRows) {
        const code = rowItem.orderCode?.trim().toUpperCase();
        if (!code || code.startsWith('(TỰ SINH')) {
          hydrated.push(rowItem);
          continue;
        }
        if (seenCodes.has(code)) {
          toast.error(
            `Đơn hàng ${code} bị trùng lặp nhiều dòng khi dán/nhập Excel! Đã tự động giữ lại 1 dòng duy nhất.`
          );
          continue;
        }
        seenCodes.add(code);

        if (rowItem.id) {
          hydrated.push(rowItem);
          continue;
        }

        const found = ordersByCode.get(code);
        if (found) {
          const availStock = availableOutboundStock(found);
          const requestedQty = Number(rowItem.totalQuantity) || 0;
          const exportQty =
            requestedQty > 0 && requestedQty <= availStock ? requestedQty : availStock;
          const remWeight = availableOutboundWeight(found, availStock);
          const remVolume = availableOutboundVolume(found, availStock);
          hydrated.push({
            ...rowItem,
            id: found.id,
            status: found.status,
            hubStatus: found.hubStatus,
            orderCode: found.orderCode,
            goodsDescription: found.goodsDescription || rowItem.goodsDescription || '',
            totalQuantity: exportQty,
            remainingQuantity: availStock,
            quantityToExport: exportQty,
            inboundQuantity: found.inboundQuantity,
            outboundQuantity: found.outboundQuantity,
            baseOrderQuantity: availStock,
            baseOrderWeight: remWeight,
            baseOrderVolume: remVolume,
            totalWeight:
              Number(rowItem.totalWeight) > 0 && exportQty < availStock
                ? Number(rowItem.totalWeight)
                : exportQty >= availStock
                  ? remWeight
                  : proportionalMetric(remWeight, exportQty, availStock),
            totalVolume:
              Number(rowItem.totalVolume) > 0 && exportQty < availStock
                ? Number(rowItem.totalVolume)
                : exportQty >= availStock
                  ? remVolume
                  : proportionalMetric(remVolume, exportQty, availStock),
            pickupAddress: found.originHub || found.pickupAddress || rowItem.pickupAddress || '',
            deliveryAddress:
              found.destinationHub || found.deliveryAddress || rowItem.deliveryAddress || '',
            originalDeliveryAddress:
              found.destinationHub || found.deliveryAddress || rowItem.deliveryAddress || '',
            province: found.province || rowItem.province || '',
            accompanyingDocs: found.accompanyingDocs || rowItem.accompanyingDocs || '',
            notes: rowItem.notes || found.notes || '',
            destinationHubId: found.destinationHubId || null,
            destinationHub: found.destinationHubEntity || null,
            hasPendingInboundTrip: Boolean(found.hasPendingInboundTrip),
            pendingInboundTripCodes: found.pendingInboundTripCodes || [],
            pendingInboundQuantity: found.pendingInboundQuantity || 0
          });
          continue;
        }
        hydrated.push(rowItem);
      }

      onChange(hydrated.length > 0 ? hydrated : targetRows);
    },
    [isOutboundMode, onChange]
  );

  // Helper to append or replace pasted rows from Excel
  const applyPastedRows = useCallback(
    (newRows: WarehouseRowItem[]) => {
      if (newRows.length === 0) return;

      const isCurrentDefaultOnly =
        rows.length === 1 &&
        (!rows[0].orderCode ||
          rows[0].orderCode === '(Tự sinh khi lưu)' ||
          rows[0].orderCode.startsWith('(Tự sinh')) &&
        !rows[0].goodsDescription?.trim() &&
        !rows[0].deliveryAddress?.trim();

      const merged = isCurrentDefaultOnly ? newRows : [...rows, ...newRows];
      onChange(merged);
      if (isCurrentDefaultOnly) {
        toast.success(`Đã dán thành công ${newRows.length} dòng hàng từ Excel`);
      } else {
        toast.success(
          `Đã dán thêm ${newRows.length} dòng hàng từ Excel (Tổng cộng: ${rows.length + newRows.length} dòng)`
        );
      }
      if (isOutboundMode) {
        void hydrateOutboundRows(merged);
      }
    },
    [rows, onChange, isOutboundMode, hydrateOutboundRows]
  );

  // Smart Paste from Excel (TSV clipboard)
  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const text = e.clipboardData.getData('text');
      if (!text || !text.includes('\t')) return;

      e.preventDefault();
      const defaultPickup = (rows.length > 0 ? rows[rows.length - 1]?.pickupAddress : '') || '';
      const parsedMatrix = parseTsvWithQuotes(text);
      const dataRows = parsedMatrix.filter(
        (cols) => !isTsvHeaderRow(cols) && cols.some((c) => c.trim() !== '')
      );
      const parsed = parsePastedRows(dataRows, defaultPickup);
      if (parsed.errors.length > 0) {
        toast.error(
          `Không thể dán dòng ${parsed.errors.map((error) => error.line).join(', ')}: định dạng số kg chưa rõ; hãy nhập dấu thập phân hoặc nhóm hàng nghìn nhất quán.`
        );
        return;
      }
      applyPastedRows(parsed.rows);
    },
    [applyPastedRows, rows]
  );

  // Trigger manual paste notification
  const handleManualPaste = () => {
    navigator.clipboard
      ?.readText()
      .then((text) => {
        if (text && text.includes('\t')) {
          const defaultPickup = (rows.length > 0 ? rows[rows.length - 1]?.pickupAddress : '') || '';
          const parsedMatrix = parseTsvWithQuotes(text);
          const dataRows = parsedMatrix.filter(
            (cols) => !isTsvHeaderRow(cols) && cols.some((c) => c.trim() !== '')
          );
          const parsed = parsePastedRows(dataRows, defaultPickup);
          if (parsed.errors.length > 0) {
            toast.error(
              `Không thể dán dòng ${parsed.errors.map((error) => error.line).join(', ')}: định dạng số kg chưa rõ; hãy nhập dấu thập phân hoặc nhóm hàng nghìn nhất quán.`
            );
            return;
          }
          applyPastedRows(parsed.rows);
        } else {
          toast.info('Clipboard không chứa dữ liệu dạng bảng từ Excel');
        }
      })
      .catch(() => {
        toast.error('Không thể đọc dữ liệu clipboard từ trình duyệt');
      });
  };

  // Handle selected order from lookup modal
  const handleSelectFromLookup = (order: WarehouseLookupItem) => {
    if (lookupRowIndex === null) return;
    const availStock = availableOutboundStock(order);
    if (isOutboundMode && availStock <= 0) {
      if (Number(order.pendingOutboundQuantity) > 0) {
        toast.error(
          `Đơn hàng ${order.orderCode} đã được xếp hết số kiện vào chuyến xe chờ xuất (${order.pendingOutboundTripCodes?.join(', ') || 'khác'}). Không thể chọn đơn này!`
        );
      } else {
        toast.error(`Đơn hàng ${order.orderCode} đã hết tồn kho khả dụng!`);
      }
      return;
    }
    if (isOutboundMode) {
      const isDup = rows.some(
        (r, idx) =>
          idx !== lookupRowIndex &&
          ((r.id !== undefined && r.id !== null && String(r.id) === String(order.id)) ||
            (r.orderCode &&
              order.orderCode &&
              r.orderCode.trim().toUpperCase() === order.orderCode.trim().toUpperCase()))
      );
      if (isDup) {
        toast.error(
          `Đơn hàng ${order.orderCode} đã được chọn ở một dòng khác trên phiếu xuất! Vui lòng gộp số lượng vào dòng đó.`
        );
        return;
      }
    }
    const updated = [...rows];
    const destHubEntity = (order as any).destinationHubEntity;
    const destHubId =
      (order as any).destinationHubId ?? (destHubEntity ? destHubEntity.id : null) ?? null;
    const isXeBo =
      destHubEntity?.level === 2 ||
      destHubEntity?.code?.startsWith('XB-') ||
      destHubEntity?.code?.startsWith('HUB-BO-') ||
      (order.destinationHub && order.destinationHub.toLowerCase().includes('xe bo')) ||
      order.deliveryMode === 'XE_BO';
    const resolvedMode = isXeBo
      ? 'XE_BO'
      : destHubId || (destHubEntity && destHubEntity.level === 1)
        ? 'HUB_L1'
        : order.deliveryMode || 'DIRECT_CUSTOMER';

    const remWeight = availableOutboundWeight(order, availStock);
    const remVolume = availableOutboundVolume(order, availStock);

    updated[lookupRowIndex] = {
      ...updated[lookupRowIndex],
      id: order.id,
      isExistingOrder: true,
      status: order.status,
      hubStatus: order.hubStatus,
      orderCode: order.orderCode,
      goodsDescription: order.goodsDescription || '',
      totalQuantity: availStock,
      inboundQuantity: order.inboundQuantity,
      outboundQuantity: order.outboundQuantity,
      remainingQuantity: availStock,
      quantityToExport: availStock,
      baseOrderQuantity: availStock,
      baseOrderWeight: remWeight,
      baseOrderVolume: remVolume,
      totalWeight: remWeight,
      totalVolume: remVolume,
      pickupAddress: order.originHub || updated[lookupRowIndex].pickupAddress,
      deliveryAddress: order.destinationHub || order.deliveryAddress || '',
      originalDeliveryAddress: order.destinationHub || order.deliveryAddress || '',
      deliveryMode: resolvedMode,
      destinationHubId: destHubId,
      destinationHub: destHubEntity || order.destinationHub || null,
      province: (order as any).province || updated[lookupRowIndex].province || '',
      accompanyingDocs:
        (order as any).accompanyingDocs || updated[lookupRowIndex].accompanyingDocs || '',
      notes: order.notes || ''
    };
    onChange(updated);
    setLookupRowIndex(null);
  };

  // Handle import rows from Excel
  const handleImportExcelRows = (importedRows: WarehouseRowItem[], mode: 'REPLACE' | 'APPEND') => {
    let merged: WarehouseRowItem[];
    if (mode === 'REPLACE') {
      merged = importedRows;
    } else {
      const currentIsDefaultOnly =
        rows.length === 1 && !rows[0].goodsDescription && !rows[0].deliveryAddress;
      if (currentIsDefaultOnly) {
        merged = importedRows;
      } else {
        merged = [...rows, ...importedRows];
      }
    }
    onChange(merged);
    if (isOutboundMode) {
      void hydrateOutboundRows(merged);
    }
  };

  // Calculate totals for top summary badge
  const totalPackages = rows.reduce((sum, r) => sum + (Number(r.totalQuantity) || 0), 0);
  const totalWeight = rows.reduce((sum, r) => sum + (Number(r.totalWeight) || 0), 0);
  const totalVolume = rows.reduce((sum, r) => sum + (Number(r.totalVolume) || 0), 0);

  // ── TanStack Table Columns Definition (Static - Zero Dependent Re-renders) ──
  const columns = useMemo<ColumnDef<WarehouseRowItem>[]>(
    () => [
      {
        id: 'stt',
        header: 'STT',
        size: 36,
        cell: SttCell
      },
      {
        id: 'orderCode',
        header: () => (
          <span className='leading-tight block whitespace-nowrap'>
            MÃ VẬN ĐƠN <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 115,
        cell: OrderCodeCell
      },
      {
        accessorKey: 'pickupAddress',
        id: 'pickupAddress',
        header: () => (
          <span className='leading-tight block'>
            ĐỊA CHỈ NHẬN <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 120,
        cell: PickupAddressCell
      },
      {
        accessorKey: 'goodsDescription',
        id: 'goodsDescription',
        header: () => (
          <span className='leading-tight block'>
            TÊN HÀNG <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 110,
        cell: GoodsDescriptionCell
      },
      {
        accessorKey: 'totalQuantity',
        id: 'totalQuantity',
        header: () => (
          <span className='leading-tight block text-right'>
            SỐ KIỆN <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: isOutboundMode ? 84 : 62,
        cell: QuantityCell
      },
      {
        accessorKey: 'totalWeight',
        id: 'totalWeight',
        header: () => (
          <span className='leading-tight block text-right'>
            SỐ KG <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 64,
        cell: WeightCell
      },
      {
        accessorKey: 'totalVolume',
        id: 'totalVolume',
        header: () => (
          <span className='leading-tight block text-right'>
            SỐ M³ <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 62,
        cell: VolumeCell
      },
      {
        id: 'deliveryAddress',
        header: () => (
          <span className='leading-tight block'>
            ĐỊA CHỈ GIAO <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: isOutboundMode ? 210 : 150,
        cell: DeliveryAddressCell
      },
      {
        accessorKey: 'province',
        id: 'province',
        header: () => (
          <span>
            TỈNH / TP <span className='text-red-600 font-black'>*</span>
          </span>
        ),
        size: 92,
        cell: ProvinceCell
      },
      {
        accessorKey: 'accompanyingDocs',
        id: 'accompanyingDocs',
        header: () => (
          <span title='Chứng từ đi kèm' className='cursor-help'>
            CHỨNG TỪ
          </span>
        ),
        size: 85,
        cell: AccompanyingDocsCell
      },
      {
        accessorKey: 'notes',
        id: 'notes',
        header: 'GHI CHÚ',
        size: 95,
        cell: NotesCell
      },
      {
        id: 'actions',
        header: 'THAO TÁC',
        size: 76,
        cell: ActionsCell
      }
    ],
    [isOutboundMode]
  );

  // Column Pinning State (STT & Mã Đơn Pinned Left, Thao Tác Pinned Right)
  const [columnPinning, setColumnPinning] = useState<ColumnPinningState>({
    left: ['stt', 'orderCode'],
    right: ['actions']
  });

  // TanStack Table Instance
  const table = useReactTable({
    data: rows,
    columns,
    state: {
      columnPinning
    },
    onColumnPinningChange: setColumnPinning,
    getCoreRowModel: getCoreRowModel(),
    enablePinning: true,
    meta: {
      updateData,
      updateRow,
      updateRowFields,
      duplicateRow: handleDuplicateRow,
      deleteRow: handleDeleteRow,
      openPrintLabel: (data) => setPrintLabelData(data),
      openLookup: (idx) => setLookupRowIndex(idx),
      level1Hubs,
      level2XeBoHubs,
      isOutboundMode,
      rowsCount: rows.length,
      allRows: rows,
      isInboundTripMode,
      isAdmin: resolvedIsAdmin,
      provinceReferences,
      onInboundSingleOrder: (idx) => onInboundSingleOrder?.(rows[idx], idx),
      loadingRowIndex
    }
  });

  // Precise Pinning Style Generator
  const getPinningStyles = (
    column: Column<WarehouseRowItem, unknown>,
    isHeader = false
  ): React.CSSProperties => {
    const isPinned = column.getIsPinned();
    const isLastLeft = isPinned === 'left' && column.getIsLastColumn('left');
    const isFirstRight = isPinned === 'right' && column.getIsFirstColumn('right');

    return {
      left: isPinned === 'left' ? `${column.getStart('left')}px` : undefined,
      right: isPinned === 'right' ? `${column.getAfter('right')}px` : undefined,
      position: isPinned ? 'sticky' : undefined,
      width: `${column.getSize()}px`,
      minWidth: `${column.getSize()}px`,
      maxWidth: isPinned ? `${column.getSize()}px` : undefined,
      zIndex: isPinned ? (isHeader ? 30 : 20) : undefined,
      boxShadow: isLastLeft
        ? '2px 0 5px -2px rgba(0, 0, 0, 0.1)'
        : isFirstRight
          ? '-2px 0 5px -2px rgba(0, 0, 0, 0.1)'
          : undefined
    };
  };

  return (
    <div className='space-y-1.5' onPaste={handlePaste}>
      {/* ── Excel Input Toolbar (Frame S5y54b in WH_CASE_01) ── */}
      <div className='flex flex-wrap items-center justify-between gap-2.5'>
        <div className='flex items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={handleManualPaste}
            className='h-8 text-xs font-semibold bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 shadow-sm'
          >
            <IconFileSpreadsheet className='mr-1.5 h-4 w-4 text-emerald-600' />
            Dán từ Excel
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setIsExcelImportModalOpen(true)}
            className='h-8 text-xs font-semibold bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 shadow-sm'
          >
            <IconFileSpreadsheet className='mr-1.5 h-4 w-4 text-blue-600' />
            Import Excel
          </Button>
          {onRefreshMetrics && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={onRefreshMetrics}
              disabled={isLoadingMetrics}
              className={`h-8 text-xs font-semibold border-slate-300 dark:border-slate-700 ${isRefreshSuggested ? 'animate-pulse motion-reduce:animate-none' : ''}`}
              title='Làm mới tồn kho'
            >
              <IconRefresh
                className={`mr-1.5 h-3.5 w-3.5 text-blue-600 ${isLoadingMetrics ? 'animate-spin' : ''}`}
              />
              Làm mới tồn kho
            </Button>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-2.5'>
          {/* Summary Stat Pill placed at Top - Always Visible without horizontal scroll */}
          <div className='flex items-center gap-2 px-3 py-1.5 rounded-lg bg-blue-50/90 dark:bg-blue-950/60 text-xs font-bold border border-blue-200 dark:border-blue-800 shadow-xs'>
            <span className='text-blue-950 dark:text-blue-200 font-bold'>Tổng:</span>
            <span className='text-blue-700 dark:text-blue-300 font-black'>
              {totalPackages.toLocaleString('vi-VN')} kiện
            </span>
            <span className='text-blue-300 dark:text-blue-700 font-normal'>&bull;</span>
            <span className='text-emerald-700 dark:text-emerald-400 font-black'>
              {totalWeight.toLocaleString('vi-VN')} kg
            </span>
            <span className='text-blue-300 dark:text-blue-700 font-normal'>&bull;</span>
            <span className='text-purple-700 dark:text-purple-300 font-black'>
              {totalVolume.toFixed(1).replace('.', ',')} m³
            </span>
          </div>

          <Button
            type='button'
            size='sm'
            onClick={handleAddRow}
            className='h-8 bg-[#0F3D62] text-white hover:bg-[#0c314f] text-xs font-bold shadow-sm shrink-0'
          >
            <IconPlus className='mr-1.5 h-4 w-4' />
            Thêm 1 dòng đơn mới
          </Button>
        </div>
      </div>

      {/* ── TanStack Table Container with Native Horizontal Scroll & Solid Sticky Columns ── */}
      <div className='relative border rounded-xl overflow-x-auto shadow-sm bg-white dark:bg-slate-900'>
        <table className='w-full text-[10px] text-left border-collapse min-w-full'>
          <thead className='select-none font-bold text-[10px]'>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                className='bg-[#F1F5F9] dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-b'
              >
                {headerGroup.headers.map((header) => {
                  const isPinned = header.column.getIsPinned();
                  const colId = header.column.id;
                  const isRequired = [
                    'orderCode',
                    'pickupAddress',
                    'goodsDescription',
                    'totalQuantity',
                    'totalWeight',
                    'totalVolume',
                    'deliveryAddress',
                    'province'
                  ].includes(colId);

                  return (
                    <th
                      key={header.id}
                      style={getPinningStyles(header.column, true)}
                      className={cn(
                        'py-1 px-1 text-[10px] font-bold whitespace-nowrap border-b border-slate-200 dark:border-slate-700',
                        colId === 'stt' || colId === 'actions' ? 'text-center' : '',
                        ['totalQuantity', 'totalWeight', 'totalVolume'].includes(colId)
                          ? 'text-right'
                          : '',
                        isPinned === 'left' && colId === 'orderCode'
                          ? 'bg-[#FEE2E2] dark:bg-red-950 border-r border-red-300 dark:border-red-800 text-slate-700 dark:text-slate-300'
                          : isPinned === 'left' && colId === 'stt'
                            ? 'bg-[#F1F5F9] dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700'
                            : isPinned === 'right'
                              ? 'bg-[#F1F5F9] dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                              : isRequired
                                ? 'bg-[#FEF2F2] dark:bg-red-950 border-r border-red-200 dark:border-red-900 text-[#991B1B] dark:text-red-300'
                                : 'bg-[#F1F5F9] dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      )}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>

          <tbody className='divide-y divide-gray-200 dark:divide-gray-800'>
            {table.getRowModel().rows.map((row) => {
              const isRowInbound = isRowInboundLocked(
                row.original,
                table.options.meta?.isInboundTripMode,
                table.options.meta?.isAdmin,
                false,
                table.options.meta?.isOutboundMode
              );

              return (
                <tr
                  key={row.id}
                  className={cn(
                    'align-top group',
                    isRowInbound
                      ? 'bg-slate-50/60 dark:bg-slate-800/30 hover:bg-slate-100/50 dark:hover:bg-slate-800/50 transition-colors'
                      : 'hover:bg-blue-50/40 dark:hover:bg-slate-800/40 transition-colors'
                  )}
                >
                  {row.getVisibleCells().map((cell) => {
                    const isPinned = cell.column.getIsPinned();
                    const colId = cell.column.id;

                    return (
                      <td
                        key={cell.id}
                        style={getPinningStyles(cell.column, false)}
                        className={cn(
                          'py-1 px-1 text-[10px]',
                          colId === 'stt' || colId === 'actions' ? 'text-center' : '',
                          ['totalQuantity', 'totalWeight', 'totalVolume'].includes(colId)
                            ? 'text-right'
                            : '',
                          isPinned
                            ? isRowInbound
                              ? 'bg-slate-50/80 dark:bg-slate-800/40'
                              : 'bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800'
                            : '',
                          isPinned === 'left'
                            ? 'border-r border-slate-200 dark:border-slate-700'
                            : isPinned === 'right'
                              ? 'border-l border-slate-200 dark:border-slate-700'
                              : 'border-r border-slate-100 dark:border-slate-800'
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ── Delivery Address Logic Hint Banner (Frame mtoot in WH_CASE_01) ── */}
      {showAddressHint && (
        <div className='flex items-center gap-2.5 px-3.5 py-2.5 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 rounded-lg text-xs text-blue-800 dark:text-blue-200'>
          <IconSearch className='h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0' />
          <span>
            Thêm hoặc chọn một dòng để chỉnh sửa. Hỗ trợ 3 chế độ giao hàng:{' '}
            <strong>Địa chỉ thường</strong> (khách nhận), <strong>Cấp 1 • Hub Chính</strong> (liên
            Hub), và <strong>Cấp 2 • Trạm Xe Bo</strong> (trạm vệ tinh / chặng cuối).
          </span>
        </div>
      )}

      {/* ── Modal In Tem A4 ── */}
      <PalletLabelA4Modal
        isOpen={!!printLabelData}
        onClose={() => setPrintLabelData(null)}
        data={printLabelData}
      />

      {/* ── Modal Tra Cứu Hàng Trong Kho ── */}
      <WarehouseLookupModal
        isOpen={lookupRowIndex !== null}
        onClose={() => setLookupRowIndex(null)}
        onSelectOrder={handleSelectFromLookup}
        selectedItemIds={rows.map((r) => r.id ?? null)}
        targetRowIndex={lookupRowIndex}
        isOutboundMode={isOutboundMode}
      />

      {/* ── Modal Import Excel (Nhập hàng loạt) ── */}
      <WarehouseExcelImportModal
        isOpen={isExcelImportModalOpen}
        onClose={() => setIsExcelImportModalOpen(false)}
        onImport={handleImportExcelRows}
        currentHubName={user?.hub?.name || ''}
        level1Hubs={level1Hubs}
        level2XeBoHubs={level2XeBoHubs}
      />
    </div>
  );
}
