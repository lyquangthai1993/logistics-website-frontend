'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  IconArrowRight,
  IconChevronDown,
  IconChevronUp,
  IconLoader2,
  IconMapPin,
  IconPlus,
  IconTrash,
  IconTruck
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { showApiErrorToast } from '@/lib/api-error';
import { useAuthStore } from '@/stores/use-auth-store';
import { provinceReferencesQueryOptions } from '@/features/provinces/api';
import { ProvinceAutocomplete } from './province-autocomplete';

export type AppendOrderModalMode = 'ROADSIDE_INBOUND' | 'HUB_OUTBOUND';

interface WarehouseAppendOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  tripCode: string;
  licensePlate: string;
  mode?: AppendOrderModalMode;
  downstreamHubs?: Array<{ id: number; name: string }>;
  disabled?: boolean;
  onSuccess?: () => void;
}

interface RoadsideOrderRow {
  rowId: number;
  pickupAddress: string;
  orderCode: string;
  goodsDescription: string;
  totalQuantity: string;
  totalWeight: string;
  totalVolume: string;
  deliveryAddress: string;
  province: string;
  accompanyingDocs: string;
  notes: string;
  submittedOrderCode?: string;
}

function createRoadsideRow(rowId: number): RoadsideOrderRow {
  return {
    rowId,
    pickupAddress: '',
    orderCode: '',
    goodsDescription: '',
    totalQuantity: '1',
    totalWeight: '0',
    totalVolume: '0',
    deliveryAddress: '',
    province: '',
    accompanyingDocs: '',
    notes: ''
  };
}

export function WarehouseAppendOrderModal({
  isOpen,
  onClose,
  tripCode,
  licensePlate,
  disabled = false,
  onSuccess
}: WarehouseAppendOrderModalProps) {
  const user = useAuthStore((state) => state.user);
  const currentHubName = user?.hub?.name || 'Kho hiện tại';
  const currentHubId = user?.hub?.id;
  const { data: provinceReferences = [] } = useQuery(provinceReferencesQueryOptions());
  const nextRowId = useRef(2);
  const [rows, setRows] = useState<RoadsideOrderRow[]>(() => [createRoadsideRow(1)]);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(() => new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setRows([createRoadsideRow(nextRowId.current++)]);
      setExpandedRows(new Set());
    }
  }, [isOpen]);

  const updateRow = (rowId: number, fields: Partial<RoadsideOrderRow>) => {
    setRows((current) => current.map((row) => (row.rowId === rowId ? { ...row, ...fields } : row)));
  };

  const addRow = () => setRows((current) => [...current, createRoadsideRow(nextRowId.current++)]);

  const removeRow = (rowId: number) => {
    setRows((current) => {
      const remaining = current.filter((row) => row.rowId !== rowId);
      return remaining.length > 0 ? remaining : [createRoadsideRow(nextRowId.current++)];
    });
    setExpandedRows((current) => {
      const next = new Set(current);
      next.delete(rowId);
      return next;
    });
  };

  const toggleExpanded = (rowId: number) => {
    setExpandedRows((current) => {
      const next = new Set(current);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (disabled) {
      toast.error(
        'Chuyến xe đã ở trạng thái Đã xử lý tại kho này. Bạn không có quyền bốc thêm đơn hàng.'
      );
      return;
    }

    const pendingRows = rows.filter((row) => !row.submittedOrderCode);
    if (pendingRows.length === 0) return;

    for (const [index, row] of pendingRows.entries()) {
      if (!row.pickupAddress.trim()) {
        toast.error(`Dòng ${index + 1}: Vui lòng nhập điểm bốc hàng dọc đường.`);
        return;
      }
      if (!row.goodsDescription.trim()) {
        toast.error(`Dòng ${index + 1}: Vui lòng nhập tên mặt hàng.`);
        return;
      }
      if (!Number.isFinite(Number(row.totalQuantity)) || Number(row.totalQuantity) < 1) {
        toast.error(`Dòng ${index + 1}: Số kiện phải lớn hơn 0.`);
        return;
      }
    }

    setIsSubmitting(true);
    let submittedCount = 0;
    try {
      for (const row of pendingRows) {
        const response = await apiClient.post(
          `/api/v1/warehouse/trips/${encodeURIComponent(tripCode)}/append-order`,
          {
            mode: 'ROADSIDE_INBOUND',
            orderCode: row.orderCode.trim() || undefined,
            goodsDescription: row.goodsDescription.trim(),
            totalQuantity: Number(row.totalQuantity),
            totalWeight: Number(row.totalWeight) || 0,
            totalVolume: Number(row.totalVolume) || 0,
            pickupAddress: row.pickupAddress.trim(),
            destinationHubId: currentHubId,
            deliveryAddress: row.deliveryAddress.trim() || undefined,
            province: row.province.trim() || undefined,
            accompanyingDocs: row.accompanyingDocs.trim() || undefined,
            notes: row.notes.trim() || undefined
          }
        );

        const createdCode = response.data?.data?.orderCode || row.orderCode.trim() || 'đơn hàng';
        updateRow(row.rowId, { submittedOrderCode: createdCode });
        submittedCount += 1;
      }

      toast.success(
        `Đã ghi nhận ${submittedCount} dòng hàng bốc dọc đường chở về nhập kho ${currentHubName}.`
      );
      onSuccess?.();
      onClose();
    } catch (err) {
      if (submittedCount > 0) {
        toast.warning(
          `Đã ghi nhận ${submittedCount} dòng. Các dòng còn lại vẫn được giữ trên bảng để bạn thử lại.`
        );
      }
      showApiErrorToast(err, 'Không thể bốc thêm đơn hàng vào chuyến xe');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        overlayClassName='z-[60] bg-black/25 backdrop-blur-[1px] dark:bg-black/40'
        className='z-[61] w-[96vw] sm:max-w-7xl max-h-[85vh] overflow-y-auto gap-2 rounded-xl border border-slate-300 border-t-2 border-t-[#0F3D62] bg-white p-2 shadow-lg ring-1 ring-[#0F3D62]/15 dark:border-slate-700 dark:border-t-blue-400 dark:bg-slate-950 dark:ring-blue-400/20'
      >
        <DialogHeader className='gap-0.5 border-b border-slate-200 px-1 pb-1.5 pt-0.5 dark:border-slate-800'>
          <DialogTitle className='flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white'>
            <IconMapPin className='h-4 w-4 shrink-0 text-amber-600' />
            <span>Thêm hàng bốc dọc đường vào phiếu nhập {currentHubName}</span>
          </DialogTitle>
          <div className='flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400'>
            <span>
              Chuyến:{' '}
              <strong className='font-mono font-bold text-[#0F3D62] dark:text-blue-300'>
                {tripCode}
              </strong>
            </span>
            <span aria-hidden='true'>•</span>
            <span>
              Xe: <strong className='text-slate-700 dark:text-slate-300'>{licensePlate}</strong>
            </span>
            <span aria-hidden='true'>•</span>
            <span>
              Kho nhận:{' '}
              <strong className='text-emerald-700 dark:text-emerald-400'>
                {currentHubName}
              </strong>
            </span>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className='space-y-1.5 text-xs'>
          {disabled && (
            <div className='rounded border border-amber-300 bg-amber-50 p-1.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'>
              Chuyến xe đã được xử lý tại kho này. Không thể thêm hàng.
            </div>
          )}

          <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-100 bg-blue-50/60 px-2 py-1.5 dark:border-blue-900 dark:bg-blue-950/20'>
            <div className='flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300'>
              <span className='font-semibold'>Điểm bốc hàng</span>
              <span className='font-mono font-bold text-slate-800 dark:text-slate-100'>
                Nhập điểm lấy trên từng dòng
              </span>
              <IconArrowRight className='h-3 w-3 text-blue-600' />
              <span className='font-bold text-emerald-700 dark:text-emerald-300'>
                {currentHubName}
              </span>
            </div>
          </div>

          <div className='flex items-center justify-between gap-2'>
            <div>
              <h3 className='text-xs font-bold text-slate-800 dark:text-slate-100'>
                Danh sách hàng bốc thêm
              </h3>
              <p className='text-[10px] text-slate-500'>
                Mỗi hàng là một vận đơn; các dòng đã ghi nhận sẽ được giữ nguyên.
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={addRow}
              disabled={disabled || isSubmitting}
              className='h-7 shrink-0 px-2 text-[10px] font-bold text-blue-700 dark:text-blue-300'
            >
              <IconPlus className='mr-1 h-3 w-3' /> Thêm dòng hàng
            </Button>
          </div>

          <div className='flex items-center justify-between gap-2'>
            <div>
              <h3 className='text-xs font-bold text-slate-800 dark:text-slate-100'>
                Danh sách hàng bốc thêm
              </h3>
              <p className='text-[10px] text-slate-500'>
                Mỗi hàng là một vận đơn; các dòng đã ghi nhận sẽ được giữ nguyên.
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={addRow}
              disabled={disabled || isSubmitting}
              className='h-7 shrink-0 px-2 text-[10px] font-bold text-blue-700 dark:text-blue-300'
            >
              <IconPlus className='mr-1 h-3 w-3' /> Thêm dòng hàng
            </Button>
          </div>

          <div className='max-h-[55vh] overflow-auto rounded-md border border-slate-200 dark:border-slate-700'>
            <table className='w-full min-w-205 border-collapse text-left text-[10px]'>
              <thead className='sticky top-0 z-10 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'>
                <tr>
                  <th className='w-9 border-b px-1.5 py-1 text-center'>STT</th>
                  <th className='min-w-[180px] border-b px-1.5 py-1'>ĐIỂM BỐC *</th>
                  <th className='min-w-[175px] border-b px-1.5 py-1'>MÃ VẬN ĐƠN</th>
                  <th className='min-w-[180px] border-b px-1.5 py-1'>TÊN MẶT HÀNG *</th>
                  <th className='w-20 border-b px-1.5 py-1 text-right'>KIỆN *</th>
                  <th className='min-w-[160px] border-b px-1.5 py-1'>TỈNH / THÀNH PHỐ</th>
                  <th className='w-24 border-b px-1.5 py-1 text-center'>CHI TIẾT</th>
                  <th className='w-16 border-b px-1.5 py-1 text-center'>XÓA</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const rowSubmitted = Boolean(row.submittedOrderCode);
                  const detailsOpen = expandedRows.has(row.rowId);
                  return (
                    <React.Fragment key={row.rowId}>
                      <tr className='border-b border-slate-200 align-top dark:border-slate-800'>
                        <td className='px-1.5 py-1 text-center font-mono text-slate-500'>
                          {index + 1}
                        </td>
                        <td className='px-1 py-1'>
                          <Input
                            value={row.pickupAddress}
                            onChange={(event) =>
                              updateRow(row.rowId, { pickupAddress: event.target.value })
                            }
                            placeholder='VD: Ngã 3 Trị An, Đồng Nai...'
                            className='h-7 min-w-0 text-[10px]'
                            disabled={disabled || isSubmitting || rowSubmitted}
                            required={!rowSubmitted}
                          />
                        </td>
                        <td className='px-1 py-1'>
                          <Input
                            value={row.orderCode}
                            onChange={(event) =>
                              updateRow(row.rowId, { orderCode: event.target.value.toUpperCase() })
                            }
                            placeholder='Để trống hệ thống tự cấp mã'
                            className='h-7 min-w-0 font-mono text-[10px]'
                            disabled={disabled || isSubmitting || rowSubmitted}
                          />
                        </td>
                        <td className='px-1 py-1'>
                          <Input
                            value={row.goodsDescription}
                            onChange={(event) =>
                              updateRow(row.rowId, { goodsDescription: event.target.value })
                            }
                            placeholder='VD: Thùng linh kiện, Bạt cuộn...'
                            className='h-7 min-w-0 text-[10px]'
                            disabled={disabled || isSubmitting || rowSubmitted}
                            required={!rowSubmitted}
                          />
                        </td>
                        <td className='px-1 py-1'>
                          <Input
                            type='number'
                            min={1}
                            value={row.totalQuantity}
                            onChange={(event) =>
                              updateRow(row.rowId, { totalQuantity: event.target.value })
                            }
                            className='h-7 text-right text-[10px] font-bold'
                            disabled={disabled || isSubmitting || rowSubmitted}
                            required={!rowSubmitted}
                          />
                        </td>
                        <td className='px-1 py-1'>
                          <ProvinceAutocomplete
                            value={row.province}
                            onChange={(value) => updateRow(row.rowId, { province: value })}
                            references={provinceReferences}
                            placeholder='VD: Đà Nẵng, Khánh Hòa...'
                            className='h-7 text-[10px]'
                            disabled={disabled || isSubmitting}
                          />
                        </td>
                        <td className='px-1 py-1 text-center'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            onClick={() => toggleExpanded(row.rowId)}
                            disabled={disabled || isSubmitting || rowSubmitted}
                            className='h-7 px-1.5 text-[10px] text-slate-600 dark:text-slate-300'
                            aria-expanded={detailsOpen}
                          >
                            {detailsOpen ? (
                              <IconChevronUp className='mr-1 h-3 w-3' />
                            ) : (
                              <IconChevronDown className='mr-1 h-3 w-3' />
                            )}
                            Khác
                          </Button>
                        </td>
                        <td className='px-1 py-1 text-center'>
                          {rowSubmitted ? (
                            <span className='inline-flex rounded border border-emerald-300 bg-emerald-50 px-1 py-0.5 text-[9px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'>
                              Đã ghi nhận
                            </span>
                          ) : (
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              onClick={() => removeRow(row.rowId)}
                              disabled={disabled || isSubmitting}
                              className='h-7 w-7 p-0 text-red-600'
                              aria-label={`Xóa dòng ${index + 1}`}
                              title='Xóa dòng hàng'
                            >
                              <IconTrash className='h-3.5 w-3.5' />
                            </Button>
                          )}
                        </td>
                      </tr>
                      {detailsOpen && (
                        <tr className='border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/60'>
                          <td colSpan={8} className='px-2 py-1.5'>
                            <div className='grid grid-cols-2 gap-1.5 md:grid-cols-12'>
                              <label className='col-span-1 text-[10px] font-semibold text-slate-600 md:col-span-2 dark:text-slate-400'>
                                Khối lượng (kg)
                                <Input
                                  type='number'
                                  min={0}
                                  step='any'
                                  value={row.totalWeight}
                                  onChange={(event) =>
                                    updateRow(row.rowId, { totalWeight: event.target.value })
                                  }
                                  className='mt-0.5 h-7 text-right font-mono text-[10px]'
                                  disabled={disabled || isSubmitting || rowSubmitted}
                                />
                              </label>
                              <label className='col-span-1 text-[10px] font-semibold text-slate-600 md:col-span-2 dark:text-slate-400'>
                                Thể tích (m³)
                                <Input
                                  type='number'
                                  min={0}
                                  step='any'
                                  value={row.totalVolume}
                                  onChange={(event) =>
                                    updateRow(row.rowId, { totalVolume: event.target.value })
                                  }
                                  className='mt-0.5 h-7 text-right font-mono text-[10px]'
                                  disabled={disabled || isSubmitting || rowSubmitted}
                                />
                              </label>
                              <label className='col-span-2 text-[10px] font-semibold text-slate-600 md:col-span-3 dark:text-slate-400'>
                                Địa chỉ giao chặng sau
                                <Input
                                  value={row.deliveryAddress}
                                  onChange={(event) =>
                                    updateRow(row.rowId, { deliveryAddress: event.target.value })
                                  }
                                  placeholder='Địa chỉ giao khách (nếu có)'
                                  className='mt-0.5 h-7 text-[10px]'
                                  disabled={disabled || isSubmitting || rowSubmitted}
                                />
                              </label>
                              <label className='col-span-2 text-[10px] font-semibold text-slate-600 md:col-span-2 dark:text-slate-400'>
                                Chứng từ đi kèm
                                <Input
                                  value={row.accompanyingDocs}
                                  onChange={(event) =>
                                    updateRow(row.rowId, { accompanyingDocs: event.target.value })
                                  }
                                  placeholder='Hóa đơn, biên bản bàn giao...'
                                  className='mt-0.5 h-7 text-[10px]'
                                  disabled={disabled || isSubmitting || rowSubmitted}
                                />
                              </label>
                              <label className='col-span-2 text-[10px] font-semibold text-slate-600 md:col-span-3 dark:text-slate-400'>
                                Ghi chú dỡ hàng
                                <Input
                                  value={row.notes}
                                  onChange={(event) =>
                                    updateRow(row.rowId, { notes: event.target.value })
                                  }
                                  placeholder='Ghi chú cho thủ kho'
                                  className='mt-0.5 h-7 text-[10px]'
                                  disabled={disabled || isSubmitting || rowSubmitted}
                                />
                              </label>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <DialogFooter className='sticky bottom-0 z-10 flex items-center justify-between gap-1.5 border-t border-slate-200 bg-white/95 p-1.5 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95'>
            <span className='text-[10px] text-slate-500'>
              {rows.length} dòng hàng · Kho tiếp nhận: <strong>{currentHubName}</strong>
            </span>
            <div className='flex items-center gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={onClose}
                disabled={isSubmitting}
                className='h-7 px-2.5 text-xs'
              >
                Đóng
              </Button>
              <Button
                type='submit'
                size='sm'
                disabled={
                  disabled || isSubmitting || rows.every((row) => Boolean(row.submittedOrderCode))
                }
                className='h-7 bg-[#0F3D62] px-2.5 text-xs font-bold text-white hover:bg-[#0c314f]'
              >
                {isSubmitting ? (
                  <>
                    <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang ghi nhận...
                  </>
                ) : (
                  <>
                    <IconTruck className='mr-1 h-3.5 w-3.5 text-blue-300' />
                    Xác nhận bốc thêm đơn về Hub
                  </>
                )}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
