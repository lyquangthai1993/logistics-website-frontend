'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IconEdit, IconPlus, IconRoute, IconTrash } from '@tabler/icons-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { getHubs } from '@/features/hubs/api/service';
import type { Hub } from '@/features/hubs/api/types';
import { formatApiError } from '@/lib/api-error';
import {
  useCreateHubTransitRouteMutation,
  useDeleteHubTransitRouteMutation,
  useUpdateHubTransitRouteMutation
} from '../api/mutations';
import { hubTransitRoutesQueryOptions } from '../api/queries';
import type { HubTransitRouteConfig } from '../api/types';

type RouteForm = { originHubId: string; destinationHubId: string; transitDays: string };
const emptyForm: RouteForm = { originHubId: '', destinationHubId: '', transitDays: '' };

export function HubTransitRoutesManager() {
  const [editing, setEditing] = useState<HubTransitRouteConfig | null>(null);
  const [form, setForm] = useState<RouteForm>(emptyForm);
  const [isOpen, setIsOpen] = useState(false);
  const [deleting, setDeleting] = useState<HubTransitRouteConfig | null>(null);
  const routesQuery = useQuery(hubTransitRoutesQueryOptions());
  const hubsQuery = useQuery({
    queryKey: ['hubs', 'route-configuration-options'],
    queryFn: () => getHubs({ limit: 100 })
  });
  const createMutation = useCreateHubTransitRouteMutation();
  const updateMutation = useUpdateHubTransitRouteMutation();
  const deleteMutation = useDeleteHubTransitRouteMutation();

  const hubs = useMemo(() => hubsQuery.data?.data ?? [], [hubsQuery.data]);
  const routes = routesQuery.data ?? [];
  const isSaving = createMutation.isPending || updateMutation.isPending;

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setIsOpen(true);
  };

  const openEdit = (route: HubTransitRouteConfig) => {
    setEditing(route);
    setForm({
      originHubId: String(route.originHubId),
      destinationHubId: String(route.destinationHubId),
      transitDays: String(route.transitDays)
    });
    setIsOpen(true);
  };

  const closeDialog = () => {
    setIsOpen(false);
    setEditing(null);
    setForm(emptyForm);
  };

  const save = async () => {
    const originHubId = Number(form.originHubId);
    const destinationHubId = Number(form.destinationHubId);
    const transitDays = Number(form.transitDays);
    if (!originHubId || !destinationHubId || originHubId === destinationHubId) {
      toast.error('Vui lòng chọn hai Hub khác nhau.');
      return;
    }
    if (!Number.isInteger(transitDays) || transitDays < 1) {
      toast.error('Thời gian vận chuyển phải từ 1 ngày trở lên.');
      return;
    }

    try {
      if (editing) {
        await updateMutation.mutateAsync({
          id: editing.id,
          payload: { originHubId, destinationHubId, transitDays }
        });
        toast.success('Đã cập nhật thời gian vận chuyển.');
      } else {
        await createMutation.mutateAsync({ originHubId, destinationHubId, transitDays });
        toast.success('Đã thêm tuyến vận chuyển.');
      }
      closeDialog();
    } catch (error) {
      toast.error(formatApiError(error, 'Không thể lưu thời gian vận chuyển.'));
    }
  };

  const toggleActive = async (route: HubTransitRouteConfig) => {
    try {
      await updateMutation.mutateAsync({ id: route.id, payload: { isActive: !route.isActive } });
      toast.success(route.isActive ? 'Đã ngừng áp dụng tuyến.' : 'Đã kích hoạt tuyến.');
    } catch (error) {
      toast.error(formatApiError(error, 'Không thể cập nhật trạng thái tuyến.'));
    }
  };

  const deleteRoute = async () => {
    if (!deleting) return;
    try {
      await deleteMutation.mutateAsync(deleting.id);
      toast.success('Đã xóa cấu hình tuyến. ETA của các chuyến đã xác nhận vẫn được giữ nguyên.');
      setDeleting(null);
    } catch (error) {
      toast.error(formatApiError(error, 'Không thể xóa cấu hình tuyến.'));
    }
  };

  const renderHubOption = (hub: Hub) =>
    `${hub.name} · ${hub.city}${hub.isActive ? '' : ' (Ngừng hoạt động)'}`;
  const canSelectHub = (hub: Hub) =>
    (hub.level === 1 && hub.isActive) ||
    (editing?.originHubId === hub.id && form.originHubId === String(hub.id)) ||
    (editing?.destinationHubId === hub.id && form.destinationHubId === String(hub.id));

  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between gap-2'>
        <p className='text-xs text-muted-foreground'>
          Thiết lập số ngày vận chuyển giữa các Hub cấp 1. Ngày dự kiến được tính liên tục, kể cả
          cuối tuần.
        </p>
        <Button size='sm' className='h-8 gap-1.5 text-xs' onClick={openCreate}>
          <IconPlus className='h-3.5 w-3.5' />
          Thêm tuyến
        </Button>
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader className='sticky top-0'>
            <TableRow>
              <TableHead className='h-8 px-2 text-[10px]'>HUB XUẤT PHÁT</TableHead>
              <TableHead className='h-8 px-2 text-[10px]'>HUB NHẬN</TableHead>
              <TableHead className='h-8 px-2 text-[10px]'>THỜI GIAN</TableHead>
              <TableHead className='h-8 px-2 text-[10px]'>TRẠNG THÁI</TableHead>
              <TableHead className='h-8 px-2 text-right text-[10px]'>THAO TÁC</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {routesQuery.isLoading ? (
              <TableRow>
                <TableCell colSpan={5} className='p-2 text-center text-xs text-muted-foreground'>
                  Đang tải cấu hình tuyến…
                </TableCell>
              </TableRow>
            ) : routesQuery.isError ? (
              <TableRow>
                <TableCell colSpan={5} className='p-2 text-center text-xs text-rose-600'>
                  {formatApiError(routesQuery.error, 'Không thể tải cấu hình tuyến.')}
                </TableCell>
              </TableRow>
            ) : routes.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className='p-2 text-center text-xs text-muted-foreground'>
                  Chưa có tuyến vận chuyển. Hãy thêm thời gian cho các tuyến đang khai thác.
                </TableCell>
              </TableRow>
            ) : (
              routes.map((route) => (
                <TableRow key={route.id}>
                  <TableCell className='py-1 px-2 text-xs'>
                    {route.originHub?.name} · {route.originHub?.city}
                  </TableCell>
                  <TableCell className='py-1 px-2 text-xs'>
                    {route.destinationHub?.name} · {route.destinationHub?.city}
                  </TableCell>
                  <TableCell className='py-1 px-2 text-xs font-semibold'>
                    {route.transitDays} ngày
                  </TableCell>
                  <TableCell className='py-1 px-2'>
                    <Badge
                      variant='outline'
                      className={
                        route.isActive
                          ? 'h-5 text-[10px] text-emerald-700 border-emerald-300'
                          : 'h-5 text-[10px] text-slate-500'
                      }
                    >
                      {route.isActive ? 'Đang áp dụng' : 'Ngừng áp dụng'}
                    </Badge>
                  </TableCell>
                  <TableCell className='py-1 px-2 text-right'>
                    <div className='inline-flex items-center gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        className='h-7 px-2 text-[10px]'
                        onClick={() => openEdit(route)}
                      >
                        <IconEdit className='mr-1 h-3 w-3' />
                        Sửa
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        className='h-7 px-2 text-[10px]'
                        disabled={updateMutation.isPending}
                        onClick={() => void toggleActive(route)}
                      >
                        {route.isActive ? 'Ngừng áp dụng' : 'Kích hoạt'}
                      </Button>
                      <Button
                        size='sm'
                        variant='ghost'
                        className='h-7 px-2 text-[10px] text-destructive hover:text-destructive'
                        disabled={deleteMutation.isPending}
                        onClick={() => setDeleting(route)}
                      >
                        <IconTrash className='mr-1 h-3 w-3' />
                        Xóa
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent className='gap-2 p-2'>
          <AlertDialogHeader className='gap-1'>
            <AlertDialogTitle className='text-sm'>Xóa cấu hình tuyến?</AlertDialogTitle>
            <AlertDialogDescription className='text-xs'>
              Xóa tuyến {deleting?.originHub?.name} → {deleting?.destinationHub?.name}. ETA đã lưu
              trên các chuyến đã xác nhận sẽ không bị thay đổi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className='-mx-2 -mb-2 gap-1 p-2'>
            <AlertDialogCancel disabled={deleteMutation.isPending} className='h-8 text-xs'>
              Giữ lại
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void deleteRoute();
              }}
              disabled={deleteMutation.isPending}
              className='h-8 bg-destructive text-xs text-destructive-foreground hover:bg-destructive/90'
            >
              {deleteMutation.isPending ? 'Đang xóa…' : 'Xóa cấu hình'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={isOpen} onOpenChange={(open) => (open ? setIsOpen(true) : closeDialog())}>
        <DialogContent
          className='sm:max-w-xl p-0'
          overlayClassName='bg-black/30 supports-backdrop-filter:backdrop-blur-none'
        >
          <DialogHeader className='border-b px-3 py-2'>
            <DialogTitle className='flex items-center gap-1.5 text-sm'>
              <IconRoute className='h-4 w-4 text-blue-600' />
              {editing ? 'Sửa thời gian tuyến' : 'Thêm tuyến vận chuyển'}
            </DialogTitle>
          </DialogHeader>
          <div className='space-y-2 p-2'>
            <div className='space-y-1'>
              <Label className='text-[11px]'>Hub xuất phát</Label>
              <Select
                value={form.originHubId}
                onValueChange={(value) =>
                  setForm((current) => ({ ...current, originHubId: value ?? '' }))
                }
              >
                <SelectTrigger className='h-8 w-full text-xs'>
                  <SelectValue placeholder='Chọn Hub xuất phát' />
                </SelectTrigger>
                <SelectContent>
                  {hubs
                    .filter((hub) => hub.level === 1)
                    .map((hub) => (
                      <SelectItem key={hub.id} value={String(hub.id)} disabled={!canSelectHub(hub)}>
                        {renderHubOption(hub)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-1'>
              <Label className='text-[11px]'>Hub nhận</Label>
              <Select
                value={form.destinationHubId}
                onValueChange={(value) =>
                  setForm((current) => ({ ...current, destinationHubId: value ?? '' }))
                }
              >
                <SelectTrigger className='h-8 w-full text-xs'>
                  <SelectValue placeholder='Chọn Hub nhận' />
                </SelectTrigger>
                <SelectContent>
                  {hubs
                    .filter((hub) => hub.level === 1)
                    .map((hub) => (
                      <SelectItem key={hub.id} value={String(hub.id)} disabled={!canSelectHub(hub)}>
                        {renderHubOption(hub)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-1'>
              <Label htmlFor='transit-days' className='text-[11px]'>
                Số ngày vận chuyển
              </Label>
              <Input
                id='transit-days'
                type='number'
                min={1}
                step={1}
                placeholder='Nhập số ngày'
                className='h-8 text-xs'
                value={form.transitDays}
                onChange={(event) =>
                  setForm((current) => ({ ...current, transitDays: event.target.value }))
                }
              />
              <p className='text-[10px] text-muted-foreground'>
                Tính theo ngày lịch liên tục, không bỏ cuối tuần.
              </p>
            </div>
          </div>
          <DialogFooter className='mx-0 mb-0 sticky bottom-0 border-t bg-background p-2'>
            <Button variant='outline' size='sm' className='h-8 text-xs' onClick={closeDialog}>
              Đóng
            </Button>
            <Button
              size='sm'
              className='h-8 text-xs'
              disabled={isSaving || hubsQuery.isLoading}
              onClick={() => void save()}
            >
              {isSaving ? 'Đang lưu…' : 'Lưu cấu hình'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
