'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { formatApiError, showApiErrorToast, showApiSuccessToast } from '@/lib/api-error';
import { useAuthStore } from '@/stores/use-auth-store';
import { getActiveHubs } from '@/features/hubs/api/service';
import type { Hub } from '@/features/hubs/api/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  deleteTransaction,
  forceSetStatus,
  getIntervention,
  getInterventionAudit,
  type InterventionResult,
  type InterventionType,
  previewIntervention,
  restoreTransaction,
  searchInterventions,
  transitionStatus,
  updateOrderFields,
  updateTransactionFields,
  updateTripFields
} from '../api';

type Action = 'ORDER_FIELDS' | 'TRIP_FIELDS' | 'TRANSACTION_FIELDS' | 'ORDER_TRANSITION' | 'ORDER_FORCE' | 'TRIP_TRANSITION' | 'TRIP_FORCE' | 'TRANSACTION_DELETE' | 'TRANSACTION_RESTORE';
type AuditRow = { id: number; action: string; actorEmail: string; reason: string; beforeData: Record<string, unknown>; afterData: Record<string, unknown>; impact: Record<string, unknown> | null; createdAt: string };

const typeOptions: Array<{ value: InterventionType; label: string }> = [
  { value: 'ORDER', label: 'Đơn hàng' },
  { value: 'TRIP', label: 'Dòng chuyến' },
  { value: 'INVENTORY_TRANSACTION', label: 'Giao dịch tồn kho' }
];

const orderStatuses = ['DRAFT', 'PENDING_FLEET', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'NO_VEHICLE', 'CANCELLED', 'PENDING', 'WAITING', 'PENDING_INBOUND', 'INBOUND', 'STORED', 'COMPLETED_INBOUND', 'OUT_FOR_DELIVERY', 'COMPLETED_OUTBOUND', 'PARTIALLY_DELIVERED'];
const tripStatuses = ['PENDING', 'WAITING', 'CONFIRMED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'];

const statusLabels: Record<string, string> = {
  DRAFT: 'Lưu nháp', PENDING_FLEET: 'Chờ phân xe', ASSIGNED: 'Đã phân xe', IN_TRANSIT: 'Đang vận chuyển',
  DELIVERED: 'Đã giao', NO_VEHICLE: 'Chưa có xe', CANCELLED: 'Đã hủy', PENDING: 'Chờ xử lý', WAITING: 'Chờ xử lý',
  PENDING_INBOUND: 'Chờ nhập kho', INBOUND: 'Đã nhập kho', STORED: 'Đang lưu kho', COMPLETED_INBOUND: 'Nhập kho hoàn tất',
  OUT_FOR_DELIVERY: 'Đang giao', COMPLETED_OUTBOUND: 'Xuất kho hoàn tất', PARTIALLY_DELIVERED: 'Đã giao một phần',
  CONFIRMED: 'Đã xác nhận', COMPLETED: 'Hoàn tất', OUTBOUND: 'Xuất kho', TRANSFER: 'Trung chuyển', ADJUSTMENT: 'Điều chỉnh'
};

const fieldLabels: Record<string, string> = {
  orderCode: 'Mã đơn', status: 'Trạng thái', totalQuantity: 'Số kiện', totalWeight: 'Khối lượng (kg)', totalVolume: 'Thể tích (m³)',
  goodsDescription: 'Mô tả hàng', route: 'Tuyến giao nhận', pickupAddress: 'Địa chỉ nhận', deliveryAddress: 'Địa chỉ giao', province: 'Tỉnh / thành phố',
  notes: 'Ghi chú', accompanyingDocs: 'Chứng từ', externalNote: 'Ghi chú xe ngoài', isExternalVehicleNeeded: 'Dùng xe ngoài', originHubId: 'Hub gửi', destinationHubId: 'Hub nhận',
  tripCode: 'Mã chuyến', licensePlate: 'Biển số xe', driverName: 'Tài xế', pickupDate: 'Ngày lấy hàng', pickupTime: 'Giờ lấy hàng', estimatedDeliveryDate: 'Ngày giao dự kiến',
  invoiceCode: 'Mã phiếu', type: 'Loại giao dịch', quantity: 'Số kiện', remainingQuantity: 'Số kiện còn lại', weight: 'Khối lượng (kg)', volume: 'Thể tích (m³)', destination: 'Điểm đến',
  deletedAt: 'Thời điểm xóa mềm', inboundQuantity: 'Tổng nhập', outboundQuantity: 'Đã xuất', relatedOrders: 'Số đơn liên quan', linkedTrips: 'Số dòng chuyến liên quan', inventoryTransactions: 'Số giao dịch liên quan', affectedOrders: 'Số đơn được cập nhật', orderStatus: 'Trạng thái đơn'
};

const actionLabels: Record<string, string> = {
  UPDATE_FIELDS: 'Cập nhật dữ liệu', STATUS_TRANSITION: 'Chuyển trạng thái theo luồng', STATUS_FORCE_SET: 'Đặt trạng thái cưỡng bức',
  SOFT_DELETE: 'Xóa mềm giao dịch', RESTORE: 'Khôi phục giao dịch'
};

function statusLabel(value?: string | null) {
  if (!value) return '—';
  return statusLabels[value] || value;
}

function formatValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'object') return 'Có thay đổi';
  return String(value);
}

function fieldRows(values?: Record<string, unknown>) {
  if (!values) return [];
  return Object.entries(values).filter(([key]) => key in fieldLabels);
}

function friendlyAction(value: string) {
  return actionLabels[value] || 'Can thiệp dữ liệu';
}

export function AdminInterventionsPage() {
  const user = useAuthStore((state) => state.user);
  const [type, setType] = useState<InterventionType>('ORDER');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<InterventionResult[]>([]);
  const [selected, setSelected] = useState<InterventionResult | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [activeTab, setActiveTab] = useState<'overview' | 'operations' | 'audit'>('overview');
  const [searching, setSearching] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [nextStatus, setNextStatus] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);
  const [activeHubs, setActiveHubs] = useState<Hub[]>([]);

  const isAdmin = user?.role === 'SUPER_ADMIN';
  const subject = detail?.subject;
  const statusChoices = selected?.type === 'TRIP' ? tripStatuses : orderStatuses;

  useEffect(() => {
    if (action !== 'ORDER_FIELDS' || activeHubs.length) return;
    getActiveHubs().then(setActiveHubs).catch((error) => {
      setDialogError(formatApiError(error, 'Không thể tải danh sách kho đang hoạt động.'));
    });
  }, [action, activeHubs.length]);

  const refreshSelected = useCallback(async (item: InterventionResult) => {
    setLoadingDetail(true);
    setDetailError('');
    try {
      const [nextDetail, nextAudit] = await Promise.all([
        getIntervention(item.type, item.id),
        getInterventionAudit(item.type, item.id)
      ]);
      setSelected(item);
      setDetail(nextDetail);
      setAudit(nextAudit);
    } catch (error) {
      setDetailError(formatApiError(error, 'Không thể tải hồ sơ đối tượng.'));
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    setResults([]);
    setSelected(null);
    setDetail(null);
    setAudit([]);
    setSearchError('');
  }, [type]);

  const startAction = (nextAction: Action) => {
    setAction(nextAction);
    setDialogOpen(true);
    setReason('');
    setChanges({});
    setNextStatus(subject?.status || '');
    setPreview(null);
    setDialogError('');
  };

  const actionTitle = useMemo(() => {
    if (!action) return '';
    const labels: Record<Action, string> = {
      ORDER_FIELDS: 'Sửa thông tin đơn hàng', TRIP_FIELDS: 'Sửa dòng chuyến', TRANSACTION_FIELDS: 'Sửa giao dịch tồn kho',
      ORDER_TRANSITION: 'Chuyển trạng thái đơn hàng', ORDER_FORCE: 'Đặt trạng thái đơn hàng',
      TRIP_TRANSITION: 'Chuyển trạng thái dòng chuyến', TRIP_FORCE: 'Đặt trạng thái dòng chuyến',
      TRANSACTION_DELETE: 'Xóa mềm giao dịch', TRANSACTION_RESTORE: 'Khôi phục giao dịch'
    };
    return labels[action];
  }, [action]);

  const isStatusAction = action === 'ORDER_TRANSITION' || action === 'ORDER_FORCE' || action === 'TRIP_TRANSITION' || action === 'TRIP_FORCE';

  const buildChangePayload = () => {
    if (isStatusAction) return { status: nextStatus };
    if (action === 'ORDER_FIELDS') {
      const parsed: Record<string, unknown> = {};
      for (const key of ['totalQuantity', 'totalWeight', 'totalVolume']) if (changes[key] !== undefined && changes[key] !== '') parsed[key] = Number(changes[key]);
      for (const key of ['goodsDescription', 'pickupAddress', 'deliveryAddress', 'province', 'notes', 'accompanyingDocs', 'externalNote']) if (changes[key] !== undefined) parsed[key] = changes[key];
      const metricChanged = ['totalQuantity', 'totalWeight', 'totalVolume'].some((key) => changes[key] !== undefined && changes[key] !== '' && Number(changes[key]) !== Number(subject?.[key] ?? 0));
      if (metricChanged && changes.warehouseHubId) parsed.warehouseHubId = Number(changes.warehouseHubId);
      if (changes.isExternalVehicleNeeded !== undefined) parsed.isExternalVehicleNeeded = changes.isExternalVehicleNeeded === 'true';
      return parsed;
    }
    if (action === 'TRANSACTION_FIELDS') {
      const parsed: Record<string, unknown> = {};
      for (const key of ['quantity', 'totalWeight', 'totalVolume']) if (changes[key] !== undefined && changes[key] !== '') parsed[key] = Number(changes[key]);
      for (const key of ['destination', 'notes', 'licensePlate', 'driverName']) if (changes[key] !== undefined) parsed[key] = changes[key];
      return parsed;
    }
    if (action === 'TRIP_FIELDS') return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
    if (action === 'TRANSACTION_DELETE') return { deletedAt: 'Xóa mềm' };
    if (action === 'TRANSACTION_RESTORE') return { deletedAt: null };
    return {};
  };

  const runSearch = async () => {
    if (query.trim().length < 2) {
      setSearchError('Nhập ít nhất 2 ký tự để tra cứu.');
      return;
    }
    setSearching(true);
    setSearchError('');
    setResults([]);
    setSelected(null);
    setDetail(null);
    try {
      setResults(await searchInterventions(type, query.trim()));
    } catch (error) {
      setSearchError(formatApiError(error, 'Không thể tra cứu lúc này. Vui lòng thử lại.'));
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (event: FormEvent) => {
    event.preventDefault();
    await runSearch();
  };

  const requestPreview = async () => {
    if (!selected || !action || reason.trim().length < 5) {
      setDialogError('Vui lòng nhập lý do tối thiểu 5 ký tự.');
      return;
    }
    if (isStatusAction && !nextStatus) {
      setDialogError('Chọn trạng thái cần áp dụng.');
      return;
    }
    setPreviewLoading(true);
    setDialogError('');
    try {
      const body = buildChangePayload();
      const nextPreview = await previewIntervention(selected.type, selected.id, {
        action,
        reason: reason.trim(),
        changes: body
      });
      setPreview(nextPreview);
    } catch (error) {
      setDialogError(formatApiError(error, 'Không thể xem trước thay đổi.'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const applyAction = async () => {
    if (!selected || !action || !preview) return;
    setSubmitting(true);
    setDialogError('');
    const body = { ...buildChangePayload(), reason: reason.trim() };
    try {
      if (action === 'ORDER_FIELDS') await updateOrderFields(selected.id, { ...body, auditReason: reason.trim() });
      else if (action === 'TRIP_FIELDS') await updateTripFields(selected.id, body);
      else if (action === 'TRANSACTION_FIELDS') await updateTransactionFields(selected.id, body);
      else if (action === 'ORDER_TRANSITION' || action === 'TRIP_TRANSITION') await transitionStatus(selected.type as 'ORDER' | 'TRIP', selected.id, body);
      else if (action === 'ORDER_FORCE' || action === 'TRIP_FORCE') await forceSetStatus(selected.type as 'ORDER' | 'TRIP', selected.id, body);
      else if (action === 'TRANSACTION_DELETE') await deleteTransaction(selected.id, reason.trim());
      else if (action === 'TRANSACTION_RESTORE') await restoreTransaction(selected.id, reason.trim());
      showApiSuccessToast('Đã ghi nhận can thiệp và lưu lịch sử kiểm toán.');
      setDialogOpen(false);
      setActiveTab('audit');
      await refreshSelected(selected);
    } catch (error) {
      setDialogError(formatApiError(error, 'Thao tác chưa được áp dụng. Kiểm tra dữ liệu rồi thử lại.'));
      showApiErrorToast(error, 'Thao tác chưa được áp dụng.');
    } finally {
      setSubmitting(false);
    }
  };

  const changeValue = (key: string, value: string) => setChanges((current) => ({ ...current, [key]: value }));
  const openActions = () => {
    if (selected?.type === 'ORDER') return (
      <div className='flex flex-wrap gap-1.5'>
        <Button size='sm' onClick={() => startAction('ORDER_FIELDS')}>Sửa thông tin</Button>
        <Button size='sm' variant='outline' onClick={() => startAction('ORDER_TRANSITION')}>Chuyển trạng thái</Button>
        <Button size='sm' variant='outline' onClick={() => startAction('ORDER_FORCE')}>Đặt trạng thái cưỡng bức</Button>
      </div>
    );
    if (selected?.type === 'TRIP') return (
      <div className='flex flex-wrap gap-1.5'>
        <Button size='sm' onClick={() => startAction('TRIP_FIELDS')}>Sửa dòng chuyến</Button>
        <Button size='sm' variant='outline' onClick={() => startAction('TRIP_TRANSITION')}>Chuyển trạng thái</Button>
        <Button size='sm' variant='outline' onClick={() => startAction('TRIP_FORCE')}>Đặt trạng thái cưỡng bức</Button>
      </div>
    );
    if (selected?.type === 'INVENTORY_TRANSACTION') return (
      <div className='flex flex-wrap gap-1.5'>
        <Button size='sm' onClick={() => startAction('TRANSACTION_FIELDS')} disabled={!!subject?.deletedAt}>Sửa giao dịch</Button>
        {subject?.deletedAt
          ? <Button size='sm' variant='outline' onClick={() => startAction('TRANSACTION_RESTORE')}>Khôi phục</Button>
          : <Button size='sm' variant='destructive' onClick={() => startAction('TRANSACTION_DELETE')}>Xóa mềm</Button>}
      </div>
    );
    return null;
  };

  if (!user) return <div className='p-2 text-sm text-muted-foreground'>Đang kiểm tra tài khoản...</div>;
  if (!isAdmin) return <div className='p-2'><Card><CardContent className='p-2 text-sm'>Khu vực này chỉ dành cho Quản trị viên hệ thống.</CardContent></Card></div>;

  return (
    <main className='min-w-0 space-y-2 p-2' data-testid='admin-interventions-page'>
      <header className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h1 className='text-base font-semibold'>Tra cứu & can thiệp</h1>
          <p className='text-xs text-muted-foreground'>Xem rõ hồ sơ, thay đổi dự kiến và lịch sử trước khi áp dụng.</p>
        </div>
        <Badge variant='outline'>SUPER_ADMIN</Badge>
      </header>

      <div className='grid min-w-0 gap-2 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.5fr)]'>
        <Card className='min-w-0'>
          <CardHeader className='p-2 pb-1'><CardTitle className='text-sm'>Tra cứu đối tượng</CardTitle></CardHeader>
          <CardContent className='space-y-2 p-2 pt-0'>
            <div className='flex flex-wrap gap-1'>
              {typeOptions.map((option) => <Button key={option.value} size='sm' variant={type === option.value ? 'default' : 'outline'} onClick={() => setType(option.value)}>{option.label}</Button>)}
            </div>
            <form onSubmit={handleSearch} className='flex items-end gap-1.5'>
              <div className='min-w-0 flex-1 space-y-1'>
                <Label htmlFor='intervention-search' className='text-xs'>Mã hoặc thông tin nhận diện <span aria-hidden='true' className='font-bold text-destructive'>*</span></Label>
                <Input id='intervention-search' aria-required='true' className='h-8 min-w-0 text-xs' value={query} onChange={(event) => setQuery(event.target.value)} placeholder='Nhập mã đơn, chuyến hoặc phiếu...' />
              </div>
              <Button type='submit' size='sm' disabled={searching || query.trim().length < 2}>{searching ? 'Đang tìm' : 'Tìm'}</Button>
            </form>
            {searchError && <div role='alert' className='rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive'>{searchError} <Button variant='link' size='sm' className='h-auto p-0 text-xs' onClick={() => void runSearch()}>Thử lại</Button></div>}
            {searching && <div className='space-y-1.5' aria-label='Đang tải kết quả'>{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className='h-14 w-full' />)}</div>}
            {!searching && !searchError && results.length === 0 && <div className='rounded border border-dashed p-3 text-xs text-muted-foreground'>{query ? 'Không tìm thấy kết quả phù hợp.' : 'Nhập mã hoặc từ khóa để tìm một đối tượng.'}</div>}
            {!searching && results.length > 0 && <div className='max-h-[65vh] space-y-1 overflow-y-auto'>
              <div className='text-[10px] text-muted-foreground'>Tìm thấy {results.length} kết quả phù hợp</div>
              {results.map((item) => <button key={`${item.type}-${item.id}`} type='button' onClick={() => refreshSelected(item)} className={`w-full rounded border p-2 text-left transition-colors hover:bg-muted/60 ${selected?.id === item.id && selected.type === item.type ? 'border-l-4 border-l-primary bg-primary/5' : ''}`} aria-current={selected?.id === item.id && selected.type === item.type ? 'true' : undefined}>
                <div className='flex items-center justify-between gap-2'><span className='truncate font-mono text-[11px] font-semibold'>{item.code}</span><Badge variant={item.deleted ? 'destructive' : 'secondary'} className='shrink-0 text-[10px]'>{item.deleted ? 'Đã xóa mềm' : statusLabel(item.status)}</Badge></div>
                <div className='mt-1 truncate text-xs'>{item.title}</div>
                {item.subtitle && <div className='mt-0.5 truncate text-[10px] text-muted-foreground'>{item.subtitle}</div>}
              </button>)}
            </div>}
          </CardContent>
        </Card>

        <Card className='min-w-0'>
          <CardHeader className='flex flex-row items-start justify-between gap-2 p-2 pb-1'>
            <div className='min-w-0'><CardTitle className='truncate text-sm'>{selected ? selected.code : 'Thông tin chi tiết'}</CardTitle><p className='mt-0.5 truncate text-[10px] text-muted-foreground'>{selected ? `${typeOptions.find((option) => option.value === selected.type)?.label} · ${selected.title}` : 'Chọn kết quả để xem thông tin và lịch sử thay đổi.'}</p></div>
            {subject && <Badge variant={subject.deletedAt ? 'destructive' : 'secondary'}>{subject.deletedAt ? 'Đã xóa mềm' : statusLabel(subject.status || subject.type)}</Badge>}
          </CardHeader>
          <CardContent className='space-y-2 p-2 pt-0'>
            {detailError && <div role='alert' className='rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive'>{detailError}</div>}
            {loadingDetail && <div className='space-y-2' aria-label='Đang tải hồ sơ'><Skeleton className='h-8 w-full' /><Skeleton className='h-24 w-full' /><Skeleton className='h-32 w-full' /></div>}
            {!loadingDetail && !subject && !detailError && <div className='rounded border border-dashed p-4 text-center text-xs text-muted-foreground'>Thông tin chi tiết sẽ hiển thị tại đây.</div>}
            {!loadingDetail && subject && <>
              <div className='flex flex-wrap gap-1.5 border-b pb-1.5'>
                <Button size='sm' variant={activeTab === 'overview' ? 'secondary' : 'ghost'} onClick={() => setActiveTab('overview')}>Thông tin</Button>
                <Button size='sm' variant={activeTab === 'operations' ? 'secondary' : 'ghost'} onClick={() => setActiveTab('operations')}>Tiến trình & tồn kho</Button>
                <Button size='sm' variant={activeTab === 'audit' ? 'secondary' : 'ghost'} onClick={() => setActiveTab('audit')}>Lịch sử can thiệp <span className='ml-1 rounded bg-muted px-1'>{audit.length}</span></Button>
              </div>

              {activeTab === 'overview' && <div className='space-y-2'>
                <div className='grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3'>
                  {Object.entries(subject).filter(([key, value]) => key in fieldLabels && !['deletedAt', 'updatedAt', 'createdAt'].includes(key) && (typeof value !== 'object' || value === null)).slice(0, 15).map(([key, value]) => <div key={key} className='min-w-0 rounded border bg-muted/20 p-1.5'><div className='text-[10px] text-muted-foreground'>{fieldLabels[key]}</div><div className='truncate text-xs font-medium'>{key === 'status' || key === 'type' ? statusLabel(String(value ?? '')) : formatValue(value)}</div></div>)}
                </div>
                <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-2'>
                  <span className='text-[10px] text-muted-foreground'>Mọi thao tác yêu cầu lý do và lưu dữ liệu trước/sau.</span>
                  {openActions()}
                </div>
              </div>}

              {activeTab === 'operations' && <div className='space-y-2'>
                {selected?.type === 'ORDER' && <>
                  <h3 className='text-xs font-semibold'>Dòng chuyến liên quan</h3>
                  {!detail.trips?.length ? <div className='rounded border border-dashed p-2 text-xs text-muted-foreground'>Chưa có dòng chuyến liên quan.</div> : <div className='overflow-x-auto rounded border'><Table><TableHeader><TableRow><TableHead>Mã chuyến</TableHead><TableHead>Trạng thái</TableHead><TableHead>Xe / tài xế</TableHead><TableHead>Ngày lấy hàng</TableHead></TableRow></TableHeader><TableBody>{detail.trips.map((trip: any) => <TableRow key={trip.id}><TableCell className='font-mono text-[11px]'>{trip.tripCode || `Chuyến #${trip.id}`}</TableCell><TableCell>{statusLabel(trip.status)}</TableCell><TableCell>{[trip.licensePlate, trip.driverName].filter(Boolean).join(' · ') || '—'}</TableCell><TableCell>{trip.pickupDate || '—'}</TableCell></TableRow>)}</TableBody></Table></div>}
                  <h3 className='pt-1 text-xs font-semibold'>Giao dịch tồn kho</h3>
                  {!detail.transactions?.length ? <div className='rounded border border-dashed p-2 text-xs text-muted-foreground'>Chưa có giao dịch tồn kho.</div> : <div className='overflow-x-auto rounded border'><Table><TableHeader><TableRow><TableHead>Mã phiếu</TableHead><TableHead>Loại</TableHead><TableHead>Hub</TableHead><TableHead>Kiện</TableHead><TableHead>Thời điểm</TableHead><TableHead>Tình trạng</TableHead></TableRow></TableHeader><TableBody>{detail.transactions.map((tx: any) => <TableRow key={tx.id}><TableCell className='font-mono text-[11px]'>{tx.invoiceCode || `Giao dịch #${tx.id}`}</TableCell><TableCell>{statusLabel(tx.type)}</TableCell><TableCell>{tx.hub?.name || '—'}</TableCell><TableCell>{tx.quantity}</TableCell><TableCell>{tx.createdAt ? new Date(tx.createdAt).toLocaleString('vi-VN') : '—'}</TableCell><TableCell>{tx.deletedAt ? 'Đã xóa mềm' : 'Đang hoạt động'}</TableCell></TableRow>)}</TableBody></Table></div>}
                </>}
                {selected?.type === 'TRIP' && <div className='grid gap-1.5 sm:grid-cols-2'>{[['Đơn hàng', subject.order?.orderCode], ['Loại chuyến', statusLabel(subject.type)], ['Hub gửi', subject.originHub?.name], ['Hub nhận', subject.destinationHub?.name], ['Xe', subject.licensePlate], ['Tài xế', subject.driverName], ['Ngày lấy hàng', subject.pickupDate], ['Ngày giao dự kiến', subject.estimatedDeliveryDate]].map(([label, value]) => <div key={label} className='rounded border p-1.5'><div className='text-[10px] text-muted-foreground'>{label}</div><div className='text-xs'>{value || '—'}</div></div>)}</div>}
                {selected?.type === 'INVENTORY_TRANSACTION' && <div className='grid gap-1.5 sm:grid-cols-2'>{[['Đơn hàng', subject.order?.orderCode], ['Hub', subject.hub?.name], ['Mã chuyến', subject.tripCode], ['Biển số xe', subject.licensePlate], ['Tài xế', subject.driverName], ['Điểm đến', subject.destination], ['Ghi chú', subject.notes], ['Thời điểm ghi nhận', subject.createdAt ? new Date(subject.createdAt).toLocaleString('vi-VN') : '—']].map(([label, value]) => <div key={label} className='rounded border p-1.5'><div className='text-[10px] text-muted-foreground'>{label}</div><div className='break-words text-xs'>{value || '—'}</div></div>)}</div>}
                {selected?.type !== 'ORDER' && <div className='flex flex-wrap justify-end gap-1.5 border-t pt-2'>{openActions()}</div>}
              </div>}

              {activeTab === 'audit' && <div className='space-y-1.5'>
                {!audit.length ? <div className='rounded border border-dashed p-3 text-xs text-muted-foreground'>Chưa có can thiệp nào được ghi nhận.</div> : <div className='overflow-x-auto rounded border'><Table><TableHeader><TableRow><TableHead>Thời điểm</TableHead><TableHead>Thao tác</TableHead><TableHead>Người thực hiện</TableHead><TableHead>Lý do</TableHead><TableHead></TableHead></TableRow></TableHeader><TableBody>{audit.map((row) => <AuditEntry key={row.id} row={row} expanded={expandedAuditId === row.id} onToggle={() => setExpandedAuditId(expandedAuditId === row.id ? null : row.id)} />)}</TableBody></Table></div>}
                <p className='text-[10px] text-muted-foreground'>Bản ghi kiểm toán chi tiết chỉ được thêm mới; activity log vận hành chỉ ghi sự kiện tóm tắt.</p>
              </div>}
            </>}
          </CardContent>
        </Card>
      </div>

      <InterventionDialog
        open={dialogOpen} onOpenChange={setDialogOpen} action={action} title={actionTitle} selected={selected} subject={subject}
        reason={reason} setReason={setReason} changes={changes} setValue={changeValue} nextStatus={nextStatus} setNextStatus={setNextStatus}
        statusChoices={statusChoices} isStatusAction={isStatusAction} hubs={activeHubs} preview={preview} onBackToForm={() => setPreview(null)}
        previewLoading={previewLoading} submitting={submitting} dialogError={dialogError} onPreview={requestPreview} onApply={applyAction}
      />
    </main>
  );
}

function AuditEntry({ row, expanded, onToggle }: { row: AuditRow; expanded: boolean; onToggle: () => void }) {
  return <>
    <TableRow>
      <TableCell className='whitespace-nowrap text-[10px]'>{new Date(row.createdAt).toLocaleString('vi-VN')}</TableCell>
      <TableCell className='text-xs'>{friendlyAction(row.action)}</TableCell>
      <TableCell className='text-xs'>{row.actorEmail || '—'}</TableCell>
      <TableCell className='max-w-56 truncate text-xs' title={row.reason}>{row.reason}</TableCell>
      <TableCell><Button size='sm' variant='ghost' onClick={onToggle}>{expanded ? 'Thu gọn' : 'Trước / sau'}</Button></TableCell>
    </TableRow>
    {expanded && <TableRow><TableCell colSpan={5} className='bg-muted/20'>
      <div className='grid gap-2 md:grid-cols-2'>
        <AuditSnapshot title='Dữ liệu trước' values={row.beforeData} />
        <AuditSnapshot title='Dữ liệu sau' values={row.afterData} />
      </div>
      {row.impact && <div className='mt-2 text-[10px] text-muted-foreground'>Ảnh hưởng ghi nhận: {Object.entries(row.impact).filter(([key]) => key in fieldLabels).map(([key, value]) => `${fieldLabels[key]}: ${formatValue(value)}`).join(' · ') || 'Đã lưu cùng bản ghi kiểm toán.'}</div>}
    </TableCell></TableRow>}
  </>;
}

function AuditSnapshot({ title, values }: { title: string; values: Record<string, unknown> }) {
  return <div className='rounded border bg-background p-1.5'><div className='mb-1 text-[10px] font-semibold'>{title}</div><div className='space-y-1'>{fieldRows(values).map(([key, value]) => <div key={key} className='flex justify-between gap-2 text-[10px]'><span className='text-muted-foreground'>{fieldLabels[key]}</span><span className='max-w-[60%] truncate text-right'>{key === 'status' || key === 'type' ? statusLabel(String(value ?? '')) : formatValue(value)}</span></div>)}</div></div>;
}

function InterventionDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; action: Action | null; title: string; selected: InterventionResult | null; subject: any;
  reason: string; setReason: (value: string) => void; changes: Record<string, string>; setValue: (key: string, value: string) => void;
  nextStatus: string; setNextStatus: (value: string) => void; statusChoices: string[]; isStatusAction: boolean; hubs: Hub[];
  preview: any; previewLoading: boolean; submitting: boolean; dialogError: string; onPreview: () => void; onApply: () => void; onBackToForm: () => void;
}) {
  const { action, selected, subject } = props;
  const showFields = !props.preview && action !== null;
  const source = subject || {};
  const formFields = useMemo(() => {
    if (action === 'ORDER_FIELDS') return [
      ['totalQuantity', 'Số kiện', 'number'], ['totalWeight', 'Khối lượng (kg)', 'number'], ['totalVolume', 'Thể tích (m³)', 'number'],
      ['goodsDescription', 'Mô tả hàng', 'text'], ['pickupAddress', 'Địa chỉ nhận', 'text'], ['deliveryAddress', 'Địa chỉ giao', 'text'],
      ['province', 'Tỉnh / thành phố', 'text'], ['notes', 'Ghi chú', 'textarea'], ['accompanyingDocs', 'Chứng từ', 'text'], ['externalNote', 'Ghi chú xe ngoài', 'text']
    ];
    if (action === 'TRIP_FIELDS') return [['licensePlate', 'Biển số xe', 'text'], ['driverName', 'Tài xế', 'text'], ['pickupDate', 'Ngày lấy hàng', 'text'], ['pickupTime', 'Giờ lấy hàng', 'text'], ['estimatedDeliveryDate', 'Ngày giao dự kiến', 'text'], ['notes', 'Ghi chú', 'textarea']];
    if (action === 'TRANSACTION_FIELDS') return [['quantity', 'Số kiện', 'number'], ['totalWeight', 'Khối lượng (kg)', 'number'], ['totalVolume', 'Thể tích (m³)', 'number'], ['destination', 'Điểm đến', 'text'], ['notes', 'Ghi chú', 'textarea']];
    return [];
  }, [action]);
  const valueFor = (key: string) => {
    if (props.changes[key] !== undefined) return props.changes[key];
    if (key === 'pickupAddress' || key === 'deliveryAddress') {
      const [pickup = '', delivery = ''] = String(source.route ?? '').split('→').map((part) => part.trim());
      return key === 'pickupAddress' ? pickup : delivery;
    }
    return String(source[key] ?? '');
  };
  const changesForPreview = (props.preview?.after || {}) as Record<string, unknown>;
  const beforeForPreview = (props.preview?.before || {}) as Record<string, unknown>;
  const diffRows = Object.keys(changesForPreview).filter((key) => key in fieldLabels && formatValue(beforeForPreview[key]) !== formatValue(changesForPreview[key]));

  return <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent className='w-[92vw] max-w-4xl gap-2 p-2' showCloseButton={false}>
      <DialogHeader className='space-y-1 border-b pb-2'>
        <DialogTitle className='text-sm'>{props.title}</DialogTitle>
        <DialogDescription className='text-[10px]'>Đối tượng: <span className='font-mono font-semibold'>{selected?.code || '—'}</span> · {statusLabel(source.status || source.type)}</DialogDescription>
      </DialogHeader>
      <div className='max-h-[70vh] space-y-2 overflow-y-auto py-1'>
        {showFields && props.isStatusAction && <div className='space-y-1'>
          <Label className='text-xs'>Trạng thái cần áp dụng <span aria-hidden='true' className='font-bold text-destructive'>*</span></Label>
          <Select value={props.nextStatus} onValueChange={(value) => props.setNextStatus(value || '')}>
            <SelectTrigger className='h-8 text-xs'><SelectValue placeholder='Chọn trạng thái' /></SelectTrigger>
            <SelectContent>{props.statusChoices.map((status) => <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        {showFields && formFields.length > 0 && <div className='grid gap-1.5 sm:grid-cols-2'>
          {formFields.map(([key, label, kind]) => <div key={key} className={kind === 'textarea' ? 'space-y-1 sm:col-span-2' : 'space-y-1'}>
            <Label htmlFor={`intervention-${key}`} className='text-xs'>{label}</Label>
            {kind === 'textarea'
              ? <Textarea id={`intervention-${key}`} className='min-h-16 text-xs' value={valueFor(key)} onChange={(event) => props.setValue(key, event.target.value)} />
              : <Input id={`intervention-${key}`} type={kind} min={kind === 'number' && key !== 'quantity' ? 0 : undefined} step={key === 'totalWeight' || key === 'totalVolume' ? '0.001' : '1'} className='h-8 text-xs' value={valueFor(key)} onChange={(event) => props.setValue(key, event.target.value)} />}
          </div>)}
          {action === 'ORDER_FIELDS' && <div className='space-y-1'><Label className='text-xs'>Dùng xe ngoài</Label><Select value={props.changes.isExternalVehicleNeeded ?? String(source.isExternalVehicleNeeded ?? false)} onValueChange={(value) => props.setValue('isExternalVehicleNeeded', value || 'false')}><SelectTrigger className='h-8 text-xs'><SelectValue /></SelectTrigger><SelectContent><SelectItem value='false'>Không</SelectItem><SelectItem value='true'>Có</SelectItem></SelectContent></Select></div>}
          {action === 'ORDER_FIELDS' && ['totalQuantity', 'totalWeight', 'totalVolume'].some((key) => props.changes[key] !== undefined && props.changes[key] !== '' && Number(props.changes[key]) !== Number(source[key] ?? 0)) && <div className='space-y-1'><Label className='text-xs'>Kho ghi nhận điều chỉnh <span aria-hidden='true' className='font-bold text-destructive'>*</span></Label><Select value={props.changes.warehouseHubId ?? ''} onValueChange={(value) => props.setValue('warehouseHubId', value || '')}><SelectTrigger className='h-8 text-xs' aria-required='true'><SelectValue placeholder='Chọn kho' /></SelectTrigger><SelectContent>{props.hubs.map((hub) => <SelectItem key={hub.id} value={String(hub.id)}>{hub.name}</SelectItem>)}</SelectContent></Select><p className='text-[10px] text-muted-foreground'>Bắt buộc khi thay đổi số kiện, khối lượng hoặc thể tích.</p></div>}
        </div>}
        {showFields && <div className='space-y-1'>
          <Label htmlFor='intervention-reason' className='text-xs'>Lý do <span aria-hidden='true' className='font-bold text-destructive'>*</span></Label>
          <Textarea id='intervention-reason' aria-required='true' className='min-h-16 text-xs' value={props.reason} onChange={(event) => props.setReason(event.target.value)} placeholder='Nêu rõ căn cứ và lý do cần can thiệp' />
        </div>}
        {props.preview && <div className='space-y-2'>
          <div className='rounded border border-amber-500/30 bg-amber-500/5 p-2 text-xs'>Xem trước theo dữ liệu hiện tại. Khi áp dụng, hệ thống sẽ đọc lại đối tượng và tính lại thay đổi trong cùng giao dịch.</div>
          <div className='grid gap-2 md:grid-cols-2'>
            <div className='rounded border p-2'><div className='mb-1 text-xs font-semibold'>Trước</div>{diffRows.map((key) => <div key={key} className='flex justify-between gap-2 border-t py-1 text-[10px]'><span>{fieldLabels[key]}</span><span className='max-w-[60%] truncate text-right'>{formatValue(beforeForPreview[key])}</span></div>)}</div>
            <div className='rounded border p-2'><div className='mb-1 text-xs font-semibold'>Sau</div>{diffRows.map((key) => <div key={key} className='flex justify-between gap-2 border-t py-1 text-[10px]'><span>{fieldLabels[key]}</span><span className='max-w-[60%] truncate text-right'>{key === 'status' ? statusLabel(String(changesForPreview[key])) : formatValue(changesForPreview[key])}</span></div>)}</div>
          </div>
          {props.preview.impact && <div className='rounded border p-2'><div className='mb-1 text-xs font-semibold'>Phạm vi liên quan</div><div className='flex flex-wrap gap-x-3 gap-y-1 text-[10px]'>{Object.entries(props.preview.impact).filter(([key]) => key in fieldLabels).map(([key, value]) => <span key={key}>{fieldLabels[key]}: <b>{formatValue(value)}</b></span>)}</div></div>}
          <div className='text-[10px] text-muted-foreground'>Lý do: {props.reason}</div>
        </div>}
        {props.dialogError && <div role='alert' className='rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive'>{props.dialogError}</div>}
      </div>
      <DialogFooter className='-mx-2 -mb-2 flex-row justify-between gap-1.5 p-2'>
        <Button size='sm' variant='outline' onClick={() => props.preview ? props.onBackToForm() : props.onOpenChange(false)} disabled={props.submitting}>{props.preview ? 'Quay lại chỉnh sửa' : 'Đóng'}</Button>
        {props.preview
          ? <Button size='sm' variant={action === 'TRANSACTION_DELETE' ? 'destructive' : 'default'} onClick={props.onApply} disabled={props.submitting}>{props.submitting ? 'Đang áp dụng' : 'Xác nhận thao tác'}</Button>
          : <Button size='sm' onClick={props.onPreview} disabled={props.previewLoading || props.reason.trim().length < 5}>{props.previewLoading ? 'Đang xem trước' : 'Xem trước thay đổi'}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
