'use client';

import React, { useMemo } from 'react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { IconLock, IconAlertTriangle, IconPrinter } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { formatWeight, formatVolume } from '@/lib/format';
import { useIsMobile } from '@/hooks/use-mobile';
import type { TripManifestLine } from '../api/trip-manifest';

export interface TallyLineState {
  checked: boolean;
  actualQuantity: number | '';
  discrepancyReason: string;
}

export type TallyState = Record<number, TallyLineState>;

/** Quantity the hub is expected to unload for this line */
export function expectedForLine(line: TripManifestLine): number {
  return line.inTransitQuantity > 0 ? line.inTransitQuantity : line.expectedQuantity;
}

function hasRemainingReceipt(line: TripManifestLine): boolean {
  return Number(line.remainingToReceive ?? line.inTransitQuantity) > 0;
}

function remainingForLine(line: TripManifestLine): number {
  return hasRemainingReceipt(line) ? Number(line.remainingToReceive ?? line.inTransitQuantity) : 0;
}

function expectedRemainingForLine(line: TripManifestLine): number {
  return remainingForLine(line);
}

export function buildInitialTallyState(lines: TripManifestLine[]): TallyState {
  const state: TallyState = {};
  for (const l of lines) {
    const isTargetForThisHub =
      l.isForCurrentHub &&
      remainingForLine(l) > 0 &&
      (l.deliveryMode !== 'DIRECT_CUSTOMER' || l.receivedQuantity > 0);
    state[l.id] = {
      checked: isTargetForThisHub,
      actualQuantity: isTargetForThisHub ? expectedRemainingForLine(l) : '',
      discrepancyReason: ''
    };
  }
  return state;
}

interface WarehouseTripTallyTableProps {
  lines: TripManifestLine[];
  state: TallyState;
  onChange: (next: TallyState) => void;
  hideOtherHubs: boolean;
  onHideOtherHubsChange: (value: boolean) => void;
  readOnly: boolean;
  currentHubName?: string | null;
  onPrintLabel?: (line: TripManifestLine) => void;
}

/**
 * Selective inbound tally for a multi-stop trip.
 * Contract columns are read-only; the operator only records the actual unloaded quantity.
 * Unchecked lines stay on the truck for the next hub — they are never removed from the trip.
 */
export function WarehouseTripTallyTable({
  lines,
  state,
  onChange,
  hideOtherHubs,
  onHideOtherHubsChange,
  readOnly,
  currentHubName,
  onPrintLabel
}: WarehouseTripTallyTableProps) {
  const isMobile = useIsMobile();
  const isEffectiveReadOnly = readOnly || isMobile;

  const visibleLines = useMemo(
    () =>
      hideOtherHubs
        ? lines.filter(
            (l) =>
              l.isForCurrentHub && (l.deliveryMode !== 'DIRECT_CUSTOMER' || l.receivedQuantity > 0)
          )
        : lines,
    [lines, hideOtherHubs]
  );
  /* Temporarily hide the non-unload count next to the filter.
  const otherHubCount =
    lines.length -
    lines.filter(
      (l) => l.isForCurrentHub && (l.deliveryMode !== 'DIRECT_CUSTOMER' || l.receivedQuantity > 0)
    ).length;
  */

  const selectable = visibleLines.filter(hasRemainingReceipt);
  const allChecked = selectable.length > 0 && selectable.every((l) => state[l.id]?.checked);

  const patch = (id: number, value: Partial<TallyLineState>) => {
    onChange({ ...state, [id]: { ...state[id], ...value } });
  };

  const toggleAll = (checked: boolean) => {
    const next = { ...state };
    for (const l of selectable) next[l.id] = { ...next[l.id], checked };
    onChange(next);
  };

  return (
    <div className='space-y-1.5'>
      <div className='flex flex-wrap items-center justify-between gap-1.5'>
        <label className='flex items-center gap-1.5 text-[10px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer'>
          <Switch
            checked={hideOtherHubs}
            onCheckedChange={onHideOtherHubsChange}
            aria-label='Ẩn các dòng không thuộc kho này'
          />
          Ẩn các dòng không thuộc kho này
          {/* {otherHubCount > 0 && (
            <span className='text-slate-400 font-normal'>
              ({otherHubCount} dòng không dỡ tại kho này)
            </span>
          )} */}
        </label>
        <span className='text-[10px] text-slate-500 flex items-center gap-1'>
          <IconLock className='h-3 w-3' />
          {isMobile
            ? 'Chế độ chỉ xem trên thiết bị di động'
            : 'Số liệu hợp đồng gốc chỉ xem, chỉ nhập số kiện thực nhận'}
        </span>
      </div>

      <div className='border border-slate-200 dark:border-slate-700 rounded-lg overflow-auto max-h-[52vh]'>
        <table className='w-full text-[10px] text-left'>
          <thead className='sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700'>
            <tr>
              <th className='hidden sm:table-cell py-1 px-1.5 w-7 text-center sticky left-0 z-30 bg-slate-100 dark:bg-slate-800'>
                {!isEffectiveReadOnly && (
                  <Checkbox
                    checked={allChecked}
                    onCheckedChange={(v) => toggleAll(v === true)}
                    aria-label='Chọn tất cả dòng dỡ tại kho này'
                  />
                )}
              </th>
              <th className='py-1 px-1 w-8 min-w-8 max-w-8 text-center sticky left-0 sm:left-[28px] z-30 bg-slate-100 dark:bg-slate-800'>
                STT
              </th>
              <th className='py-1 px-1.5 min-w-30 whitespace-nowrap sticky left-[31px] sm:left-[59px] z-30 bg-slate-100 dark:bg-slate-800 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700'>
                MÃ VẬN ĐƠN
              </th>
              <th className='py-1 px-1.5 min-w-32.5'>KHO NHẬN / NƠI GIAO</th>
              <th className='py-1 px-1.5 min-w-35'>TÊN HÀNG HÓA</th>
              <th className='py-1 px-1.5 text-right w-15'>KIỆN HĐ</th>
              <th className='py-1 px-1.5 text-right w-15'>KG HĐ</th>
              <th className='py-1 px-1.5 text-right w-15'>M³ HĐ</th>
              <th className='py-1 px-1.5 text-right w-16'>DỰ KIẾN DỠ</th>
              <th className='py-1 px-1.5 text-right w-20'>THỰC NHẬN</th>
              <th className='py-1 px-1.5 text-right w-14'>CHÊNH</th>
              <th className='py-1 px-1.5 min-w-40'>LÝ DO CHÊNH LỆCH</th>
              {onPrintLabel && <th className='py-1 px-1.5 w-[75px] text-center'>THAO TÁC</th>}
            </tr>
          </thead>
          <tbody className='divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900'>
            {visibleLines.length === 0 ? (
              <tr>
                <td colSpan={onPrintLabel ? 13 : 12} className='py-1.5 text-center text-slate-400'>
                  Không có dòng hàng nào cần dỡ tại {currentHubName ?? 'kho này'}
                </td>
              </tr>
            ) : (
              visibleLines.map((l, i) => {
                const s = state[l.id];
                const expected = expectedRemainingForLine(l);
                const actual = s?.actualQuantity === '' ? 0 : Number(s?.actualQuantity ?? 0);
                const diff = s?.checked ? actual - expected : 0;
                const rowLocked = isEffectiveReadOnly || remainingForLine(l) <= 0;
                const dim = !l.isForCurrentHub && !s?.checked;
                return (
                  <tr
                    key={l.id}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                      s?.checked ? 'border-l-4 border-l-blue-600' : ''
                    } ${dim ? 'opacity-60' : ''}`}
                  >
                    <td className='hidden sm:table-cell py-1 px-1.5 text-center sticky left-0 z-10 bg-white dark:bg-slate-900'>
                      {!rowLocked && (
                        <Checkbox
                          checked={!!s?.checked}
                          onCheckedChange={(v) => {
                            const isChecked = v === true;
                            patch(l.id, {
                              checked: isChecked,
                              actualQuantity:
                                isChecked &&
                                (s?.actualQuantity === '' || s?.actualQuantity === undefined)
                                  ? expectedRemainingForLine(l)
                                  : s?.actualQuantity
                            });
                          }}
                          aria-label={`Dỡ đơn ${l.orderCode} tại kho này`}
                        />
                      )}
                    </td>
                    <td className='py-1 px-1 w-8 min-w-8 max-w-8 text-center font-bold text-slate-500 sticky left-0 sm:left-[28px] z-10 bg-white dark:bg-slate-900'>
                      {String(i + 1).padStart(2, '0')}
                    </td>
                    <td className='py-1 px-1.5 min-w-30 whitespace-nowrap sticky left-[31px] sm:left-[59px] z-10 bg-white dark:bg-slate-900 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700'>
                      <div className='text-[11px] font-mono font-bold text-blue-700 dark:text-blue-300'>
                        {l.orderCode}
                      </div>
                      {l.receivedQuantity > 0 && (
                        <Badge
                          variant='outline'
                          className='text-[10px] h-4 px-1 bg-emerald-50 text-emerald-700 border-emerald-200'
                        >
                          Đã nhập {l.receivedQuantity} kiện
                        </Badge>
                      )}
                    </td>
                    <td className='py-1 px-1.5'>
                      {l.deliveryMode === 'DIRECT_CUSTOMER' ? (
                        <div className='space-y-0.5'>
                          <div className='flex items-center flex-wrap gap-1'>
                            <Badge
                              variant='outline'
                              className='text-[9px] h-3.5 px-1 bg-cyan-50 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border-cyan-300 font-semibold'
                            >
                              Giao thẳng khách
                            </Badge>
                            {/* Temporarily hide the out-of-plan unload badge.
                            {!l.isForCurrentHub && s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 bg-amber-50 text-amber-700 border-amber-300'
                              >
                                Dỡ ngoài kế hoạch
                              </Badge>
                            )} */}
                            {/* Temporarily hide the stay-on-vehicle badge.
                            {!l.isForCurrentHub && !s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300'
                              >
                                Hàng trên xe - Không dỡ
                              </Badge>
                            )} */}
                          </div>
                          <div
                            className='text-[10px] text-slate-700 dark:text-slate-300 truncate max-w-45'
                            title={l.deliveryAddress || l.destinationHub || ''}
                          >
                            {l.deliveryAddress || l.destinationHub || 'Giao tận nơi'}
                          </div>
                        </div>
                      ) : l.deliveryMode === 'XE_BO' ? (
                        <div className='space-y-0.5'>
                          <div className='flex items-center flex-wrap gap-1'>
                            <Badge
                              variant='outline'
                              className='text-[9px] h-3.5 px-1 bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/25 font-semibold'
                            >
                              Cấp 2 • Trạm Xe Bo
                            </Badge>
                            {/* Temporarily hide the out-of-plan unload badge.
                            {!l.isForCurrentHub && s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 bg-amber-50 text-amber-700 border-amber-300'
                              >
                                Dỡ ngoài kế hoạch
                              </Badge>
                            )} */}
                            {!l.isForCurrentHub && !s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 text-slate-500'
                              >
                                Đi kho khác
                              </Badge>
                            )}
                          </div>
                          <div className='text-[10px] text-slate-700 dark:text-slate-300 truncate max-w-45'>
                            {l.destinationHubEntity?.name ?? l.destinationHub ?? '—'}
                          </div>
                        </div>
                      ) : (
                        <div className='space-y-0.5'>
                          <div className='flex items-center flex-wrap gap-1'>
                            <Badge
                              variant='outline'
                              className='text-[9px] h-3.5 px-1 bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/25 font-semibold'
                            >
                              Cấp 1 • Hub Chính
                            </Badge>
                            {/* Temporarily hide the out-of-plan unload badge.
                            {!l.isForCurrentHub && s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 bg-amber-50 text-amber-700 border-amber-300'
                              >
                                Dỡ ngoài kế hoạch
                              </Badge>
                            )} */}
                            {!l.isForCurrentHub && !s?.checked && (
                              <Badge
                                variant='outline'
                                className='text-[9px] h-3.5 px-1 text-slate-500'
                              >
                                Đi kho khác
                              </Badge>
                            )}
                          </div>
                          <div className='text-[10px] text-slate-700 dark:text-slate-300 truncate max-w-45'>
                            {l.destinationHubEntity?.name ?? l.destinationHub ?? '—'}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className='py-1 px-1.5 font-medium text-slate-900 dark:text-white'>
                      {l.goodsDescription || '—'}
                    </td>
                    <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                      {l.totalQuantity ?? 0}
                    </td>
                    <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                      {formatWeight(l.totalWeight)}
                    </td>
                    <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                      {formatVolume(l.totalVolume)}
                    </td>
                    <td className='py-1 px-1.5 text-right font-bold text-slate-800 dark:text-slate-200'>
                      {expected}
                    </td>
                    <td className='py-1 px-1.5 text-right'>
                      {rowLocked || !s?.checked ? (
                        <span className='font-bold text-slate-800 dark:text-slate-200'>
                          {l.receivedQuantity > 0 && remainingForLine(l) <= 0
                            ? `${l.receivedQuantity} kiện`
                            : s?.actualQuantity !== '' && s?.actualQuantity !== undefined
                              ? `${s.actualQuantity} kiện`
                              : s?.checked
                                ? `${expected} kiện`
                                : '—'}
                        </span>
                      ) : (
                        <Input
                          type='number'
                          min={1}
                          step={1}
                          value={s.actualQuantity}
                          onChange={(e) =>
                            patch(l.id, {
                              actualQuantity: e.target.value === '' ? '' : Number(e.target.value)
                            })
                          }
                          className='h-7 w-17 ml-auto text-right text-[10px] font-bold px-1'
                          aria-label={`Số kiện thực nhận đơn ${l.orderCode}`}
                        />
                      )}
                    </td>
                    <td
                      className={`py-1 px-1.5 text-right font-bold ${
                        diff < 0 ? 'text-rose-600' : diff > 0 ? 'text-amber-600' : 'text-slate-400'
                      }`}
                    >
                      {s?.checked && !rowLocked ? (diff > 0 ? `+${diff}` : diff) : '—'}
                    </td>
                    <td className='py-1 px-1.5'>
                      {s?.checked && !rowLocked && diff !== 0 ? (
                        <div className='flex items-center gap-1'>
                          <IconAlertTriangle className='h-3 w-3 text-rose-500 shrink-0' />
                          <Input
                            value={s.discrepancyReason}
                            onChange={(e) => patch(l.id, { discrepancyReason: e.target.value })}
                            placeholder='VD: Rách bao bì, thiếu 1 kiện'
                            className='h-7 text-[10px] px-1'
                            aria-label={`Lý do chênh lệch đơn ${l.orderCode}`}
                          />
                        </div>
                      ) : s?.discrepancyReason ? (
                        <span className='text-[10px] text-amber-700 dark:text-amber-300 font-medium'>
                          {s.discrepancyReason}
                        </span>
                      ) : (
                        <span className='text-slate-400'>—</span>
                      )}
                    </td>
                    {onPrintLabel && (
                      <td className='py-1 px-1.5 text-center'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => onPrintLabel(l)}
                          className='h-6 text-[10px] text-blue-600 border-blue-200 hover:bg-blue-50 dark:border-blue-800 px-1.5 font-semibold'
                          title='In tem nhận diện hàng hóa A4'
                        >
                          <IconPrinter className='h-3 w-3 mr-1' /> In tem
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
