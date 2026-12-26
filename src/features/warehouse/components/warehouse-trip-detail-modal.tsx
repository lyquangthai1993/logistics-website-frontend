'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  IconLock,
  IconBuildingWarehouse,
  IconTruck,
  IconCalendar,
  IconUser,
  IconPrinter,
  IconCircleCheck,
  IconShieldCheck,
  IconLoader2,
  IconX,
  IconDeviceFloppy,
  IconChevronRight,
  IconPlus,
  IconArrowRight,
  IconArrowLeft,
  IconCheck,
  IconMapPin,
  IconRotate,
  IconAlertTriangle
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { tokenManager } from '@/lib/token-manager';
import { apiClient } from '@/lib/api-client';
import { ApiResponse, formatApiError, showApiErrorToast } from '@/lib/api-error';
import { useAuthStore } from '@/stores/use-auth-store';
import { useIsMobile } from '@/hooks/use-mobile';
import { PalletLabelA4Modal, PalletLabelData } from './pallet-label-a4-modal';
import { WarehouseEditableGrid, WarehouseRowItem, HubOption } from './warehouse-editable-grid';
import { WarehouseAppendOrderModal } from './warehouse-append-order-modal';
import { WarehouseSelectStoredOrdersModal } from './warehouse-select-stored-orders-modal';
import { WarehouseDestinationModal } from './warehouse-destination-modal';
import { DestinationHubInfoCard, resolveHubOption } from './destination-hub-info-card';
import { renderWarehouseOrderStatusBadge } from './warehouse-tables/columns';
import { formatWeight, formatVolume } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  useTripManifestQuery,
  tripManifestKeys,
  isManifestTripCode,
  updateTransitStep,
  updateTripOrderDestination,
  rollbackTrip,
  TripManifestLine
} from '../api/trip-manifest';
import {
  WarehouseTripTallyTable,
  buildInitialTallyState,
  expectedForLine,
  type TallyState
} from './warehouse-trip-tally-table';
import { TripStopStatusBadge, toTripStopStatus } from './trip-stop-status-badge';

function remainingReceiptQuantity(line: any): number {
  if (line.remainingToReceive != null) return Math.max(0, Number(line.remainingToReceive) || 0);
  if (line.inTransitQuantity != null) return Math.max(0, Number(line.inTransitQuantity) || 0);
  const allocated = Number(
    line.quantityAllocated ?? line.expectedQuantity ?? line.totalQuantity ?? 0
  );
  const received = Number(line.receivedQuantity ?? line.inboundQuantity ?? 0);
  return Math.max(0, allocated - received);
}

export interface InboundVehicleGroup {
  groupKey: string;
  licensePlate: string;
  driverName: string;
  tripCode: string;
  receiveDate?: string;
  estimatedArrivalDate?: string | null;
  status: string;
  isTransfer: boolean;
  orders: any[];
  totalQuantity: number;
  unloadQuantity?: number;
  stayQuantity?: number;
  totalWeight: number;
  totalVolume: number;
  goodsDescription: string;
  notes?: string;
  hubId?: number;
  originHub?: string;
  destinationHub?: string;
  routeStopsSummary?: string;
  creator?: {
    id?: number | null;
    name?: string | null;
    username?: string | null;
    email?: string | null;
  } | null;
  operator?: {
    id?: number | null;
    name?: string | null;
    username?: string | null;
    email?: string | null;
  } | null;
  creatorName?: string | null;
  operatorName?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  confirmedAt?: string | null;
  deletedAt?: string | null;
  invoiceCode?: string | null;
}

interface WarehouseTripDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  tripGroup: InboundVehicleGroup | null;
  onSuccess?: () => void;
  onOpenReceipt?: (grp: InboundVehicleGroup) => void;
  readOnly?: boolean;
  mode?: 'INBOUND' | 'OUTBOUND';
}

export function WarehouseTripDetailModal({
  isOpen,
  onClose,
  tripGroup,
  onSuccess,
  onOpenReceipt,
  readOnly = false,
  mode = 'INBOUND'
}: WarehouseTripDetailModalProps) {
  const user = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const isMobileReadOnly = isMobile || readOnly;

  // 2-Step Workflow state: 1 = Inbound/Unloading, 2 = Outbound/Loading
  const [currentStep, setCurrentStep] = useState<1 | 2>(1);
  const [selectedAdminHubId, setSelectedAdminHubId] = useState<number | undefined>(undefined);

  useEffect(() => {
    setSelectedAdminHubId(tripGroup?.hubId);
  }, [tripGroup?.tripCode, tripGroup?.hubId, isOpen]);

  const effectiveQueryHubId =
    selectedAdminHubId ?? tripGroup?.hubId ?? user?.hubId ?? (user?.hub as any)?.id;

  // Full trip manifest as seen by the current hub (per-hub stop status, lines for this hub)
  const manifestTripCode = isManifestTripCode(tripGroup?.tripCode) ? tripGroup?.tripCode : null;
  const {
    data: manifest,
    isLoading: isManifestLoading,
    isError: isManifestError,
    error: manifestError
  } = useTripManifestQuery(manifestTripCode, isOpen, effectiveQueryHubId);

  // 1. Kiểm tra vai trò Quản trị viên
  const isAdmin = Boolean(
    user?.role === 'SUPER_ADMIN' ||
    (user?.role as any) === 'ADMIN' ||
    (user?.role as any)?.id === 1 ||
    (user?.role as any)?.name === 'SUPER_ADMIN' ||
    (user?.role as any)?.name === 'ADMIN' ||
    manifest?.userRole === 'SUPER_ADMIN'
  );

  const [forceCompleted, setForceCompleted] = useState<boolean | null>(null);
  const [isReopenedByAdmin, setIsReopenedByAdmin] = useState(false);
  const [adminEditMode, setAdminEditMode] = useState(false);

  useEffect(() => {
    setForceCompleted(null);
    setIsReopenedByAdmin(false);
    setAdminEditMode(false);
  }, [tripGroup?.tripCode, isOpen]);

  // 2. Kiểm tra trạng thái xử lý của Hub hiện tại (Chờ xử lý / Đã xử lý)
  const isCurrentHubPending = useMemo(() => {
    if (forceCompleted === true) return false;
    if (forceCompleted === false || isReopenedByAdmin) return true;
    const rawStatus = manifest?.currentHubStatus || tripGroup?.status;
    return toTripStopStatus(rawStatus) === 'PENDING';
  }, [manifest?.currentHubStatus, tripGroup?.status, isReopenedByAdmin, forceCompleted]);

  const isCurrentHubCompleted =
    forceCompleted === true ||
    (!isCurrentHubPending &&
      (manifest?.currentHubStatus === 'COMPLETED' ||
        manifest?.isCurrentHubCompleted === true ||
        tripGroup?.status === 'COMPLETED'));

  // Rollback state (Admin override to reopen completed trips to pending)
  const [isRollingBack, setIsRollingBack] = useState(false);
  const [isRollbackConfirmOpen, setIsRollbackConfirmOpen] = useState(false);
  const [rollbackReason, setRollbackReason] = useState('');

  // 3. Cờ khóa toàn bộ quyền của tài khoản thuộc Hub đã xử lý
  const isHubAccountLocked = isCurrentHubCompleted && !isAdmin && !isReopenedByAdmin;

  // 4. Quyền chỉnh sửa thông tin đơn hàng (Chỉ mở khi trạm chưa xong HOẶC là Admin)
  const canEditOrderInfo = !isCurrentHubCompleted || isAdmin || isReopenedByAdmin;

  const isTransferTrip = Boolean(manifest?.isTransfer ?? tripGroup?.isTransfer);

  const currentHubId =
    selectedAdminHubId ??
    manifest?.currentHubId ??
    tripGroup?.hubId ??
    user?.hubId ??
    (user?.hub as any)?.id;

  const isTripOriginHere = useMemo(() => {
    // 1. Mọi chuyến xe trên màn hình Xuất kho đều xuất phát từ Hub hiện tại
    if (mode === 'OUTBOUND') return true;

    // 2. Chuyến xe không phải luân chuyển (Khách gửi trực tiếp tạo tại Hub)
    if (!isTransferTrip) return true;

    // 3. Kiểm tra trạm xuất phát đầu tiên trong danh sách lộ trình stops của Manifest
    if (manifest?.stops && manifest.stops.length > 0) {
      const originStop =
        manifest.stops.find((s) => s.stopType === 'ORIGIN' || s.stopSequence === 1) ??
        manifest.stops[0];
      if (originStop && currentHubId && originStop.hubId === currentHubId) {
        return true;
      }
      return false;
    }

    // 4. Kiểm tra originHubId trên các đơn hàng thuộc trip khi chưa có danh sách stops
    if (tripGroup?.orders && tripGroup.orders.length > 0) {
      const firstOriginId = tripGroup.orders[0]?.originHubId;
      if (firstOriginId && currentHubId && firstOriginId === currentHubId) {
        return true;
      }
    }

    return false;
  }, [mode, isTransferTrip, manifest, currentHubId, tripGroup]);

  /**
   * Tally mode: the trip carries at least one locked Master Contract (cargo coming from another hub
   * or already submitted). Contract columns become read-only and the operator records actual quantities.
   */
  const isTallyMode =
    mode === 'INBOUND' &&
    isTransferTrip &&
    !isTripOriginHere &&
    !!manifest &&
    manifest.lines.some((l) => l.isContractLocked);
  /** Block every action until we know whether the trip must be tallied (prevents contract overwrite) */
  const manifestPending = mode === 'INBOUND' && !!manifestTripCode && isManifestLoading;

  const [tally, setTally] = useState<TallyState>({});
  const [hideOtherHubs, setHideOtherHubs] = useState(false);
  const [isAppendModalOpen, setIsAppendModalOpen] = useState(false);
  const [isSelectStoredModalOpen, setIsSelectStoredModalOpen] = useState(false);
  const [appendModalMode, setAppendModalMode] = useState<'ROADSIDE_INBOUND' | 'HUB_OUTBOUND'>(
    'ROADSIDE_INBOUND'
  );

  // Fetch active hubs for destination selection modal
  const { data: allHubs = [] } = useQuery({
    queryKey: ['hubs', 'active'],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<HubOption[]>>('/api/v1/hubs/active');
      return res.data.data || [];
    },
    staleTime: 60 * 1000,
    enabled: isOpen
  });

  const isXeBoHub = (h: HubOption) =>
    h.level === 2 ||
    h.code?.startsWith('XB-') ||
    h.code?.startsWith('HUB-BO-') ||
    h.name?.toLowerCase().includes('xe bo');

  const level1Hubs = useMemo(() => allHubs.filter((h) => !isXeBoHub(h)), [allHubs]);
  const level2XeBoHubs = useMemo(() => allHubs.filter(isXeBoHub), [allHubs]);

  const [selectedOrderForDestModal, setSelectedOrderForDestModal] =
    useState<TripManifestLine | null>(null);

  const handleSelectDestination = async (hub: HubOption) => {
    if (!selectedOrderForDestModal || !manifestTripCode) return;
    const mode = isXeBoHub(hub) ? 'XE_BO' : 'HUB_L1';
    try {
      await updateTripOrderDestination(manifestTripCode, selectedOrderForDestModal.id, {
        deliveryMode: mode,
        destinationHubId: hub.id,
        deliveryAddress: hub.name
      });
      await queryClient.invalidateQueries({
        queryKey: tripManifestKeys.detail(manifestTripCode)
      });
      toast.success(
        `Đã chuyển đích đến đơn ${selectedOrderForDestModal.orderCode} sang ${hub.name}!`
      );
      setSelectedOrderForDestModal(null);
    } catch (err) {
      showApiErrorToast(err, 'Lỗi khi cập nhật đích đến');
    }
  };

  const handleDirectReset = async (line: TripManifestLine) => {
    if (!manifestTripCode) return;
    const origAddress = line.originalDeliveryAddress || line.deliveryAddress || '';
    try {
      await updateTripOrderDestination(manifestTripCode, line.id, {
        deliveryMode: 'DIRECT_CUSTOMER',
        destinationHubId: null,
        deliveryAddress: origAddress
      });
      await queryClient.invalidateQueries({
        queryKey: tripManifestKeys.detail(manifestTripCode)
      });
      toast.success(`Đã khôi phục địa chỉ giao khách ban đầu cho đơn ${line.orderCode}!`);
    } catch (err) {
      showApiErrorToast(err, 'Lỗi khi khôi phục địa chỉ');
    }
  };

  const handleResetToOriginal = async () => {
    if (!selectedOrderForDestModal) return;
    await handleDirectReset(selectedOrderForDestModal);
    setSelectedOrderForDestModal(null);
  };

  /**
   * Print receipt scoped strictly to current step & hub:
   * - Step 1 (Inbound): Only print cargo arriving/unloading at this hub.
   * - Step 2 (Outbound): Only print cargo newly departing/loaded from this hub.
   */
  const handlePrintReceipt = (overrideMode?: 'INBOUND' | 'OUTBOUND') => {
    if (!onOpenReceipt || !tripGroup) return;
    const printMode = overrideMode || (currentStep === 1 ? 'INBOUND' : 'OUTBOUND');

    if (printMode === 'INBOUND' && isCurrentHubPending) {
      toast.warning('Chuyến xe đang ở trạng thái Chờ xử lý, chưa thể in phiếu nhập kho.');
      return;
    }

    if (manifest && manifest.lines && manifest.lines.length > 0) {
      let targetLines: any[] = [];
      if (printMode === 'INBOUND') {
        const isCompleted = manifest.currentHubStatus === 'COMPLETED';
        targetLines = manifest.lines.filter((l) =>
          isCompleted
            ? (l.isReceivedHere || Number(l.receivedQuantity) > 0) &&
              (!isTransferTrip || l.deliveryMode !== 'DIRECT_CUSTOMER')
            : !isTransferTrip || (l.isForCurrentHub && l.deliveryMode !== 'DIRECT_CUSTOMER')
        );
        if (targetLines.length === 0) {
          targetLines = manifest.lines.filter(
            (l) => !isTransferTrip || (l.isForCurrentHub && l.deliveryMode !== 'DIRECT_CUSTOMER')
          );
        }
        if (targetLines.length === 0) {
          toast.info('Không có đơn hàng nào cần dỡ nhập kho tại trạm này để in.');
          return;
        }
      } else {
        // Outbound print: only orders departing/loaded from this hub onto the truck
        targetLines = manifest.lines.filter((l) => l.originHubId === manifest.currentHubId);
      }

      if (targetLines.length === 0 && printMode !== 'INBOUND') {
        targetLines = manifest.lines;
      }

      const filteredOrders = targetLines.map((l) => {
        const isTransferLine =
          l.deliveryMode === 'HUB_L1' ||
          l.deliveryMode === 'XE_BO' ||
          l.deliveryMode === 'HUB_TRANSFER' ||
          Boolean(l.destinationHubId);
        const outboundHubLabel =
          isTransferLine && l.destinationHubEntity?.name
            ? l.destinationHubEntity.address &&
              !l.destinationHubEntity.name.includes(l.destinationHubEntity.address)
              ? `${l.destinationHubEntity.name} — ${l.destinationHubEntity.address}`
              : l.destinationHubEntity.name
            : null;
        const baseDeliveryAddr =
          l.deliveryAddress && l.deliveryAddress !== '—'
            ? l.deliveryAddress
            : l.originalDeliveryAddress && l.originalDeliveryAddress !== '—'
              ? l.originalDeliveryAddress
              : (l.route?.includes('→') ? l.route.split('→')[1]?.trim() : '') ||
                l.destinationHub ||
                l.destinationHubEntity?.name ||
                l.province ||
                '—';
        const resolvedDeliveryAddr =
          printMode === 'OUTBOUND' && outboundHubLabel ? outboundHubLabel : baseDeliveryAddr;

        const lineInboundQty =
          Number(l.receivedQuantity) > 0
            ? Number(l.receivedQuantity)
            : Number(l.quantityAllocated ?? l.expectedQuantity) || 1;

        return {
          id: l.id,
          orderCode: l.orderCode,
          goodsDescription: l.goodsDescription || 'Hàng hóa vận chuyển',
          quantity: lineInboundQty,
          tripInboundQuantity: lineInboundQty,
          receivedQuantity: l.receivedQuantity,
          quantityAllocated: l.quantityAllocated ?? l.expectedQuantity,
          totalQuantity: lineInboundQty,
          inboundQuantity: lineInboundQty,
          exportedQuantity: l.expectedQuantity || l.totalQuantity,
          weightAllocated: l.weightAllocated,
          volumeAllocated: l.volumeAllocated,
          totalWeight: l.weightAllocated || l.totalWeight || 0,
          totalVolume: l.volumeAllocated || l.totalVolume || 0,
          deliveryAddress: resolvedDeliveryAddr,
          outboundDestination:
            printMode === 'OUTBOUND'
              ? outboundHubLabel || l.destinationHub || resolvedDeliveryAddr
              : undefined,
          outboundDestinationHubEntity: l.destinationHubEntity,
          destinationHub:
            printMode === 'OUTBOUND'
              ? outboundHubLabel || l.destinationHub || l.destinationHubEntity?.name || ''
              : l.destinationHub || l.destinationHubEntity?.name || '',
          destinationHubId: l.destinationHubId,
          destinationHubEntity: l.destinationHubEntity,
          accompanyingDocs: l.accompanyingDocs || 'KHÔNG CÓ',
          notes: l.notes || '',
          pickupAddress: l.pickupAddress
        };
      });

      const totalQty = filteredOrders.reduce((sum, o) => sum + (Number(o.inboundQuantity) || 1), 0);
      const totalWeight = filteredOrders.reduce((sum, o) => sum + (Number(o.totalWeight) || 0), 0);
      const totalVolume = filteredOrders.reduce((sum, o) => sum + (Number(o.totalVolume) || 0), 0);

      onOpenReceipt({
        ...tripGroup,
        orders: filteredOrders,
        totalQuantity: totalQty,
        totalWeight,
        totalVolume
      });
      return;
    }

    onOpenReceipt(tripGroup);
  };

  useEffect(() => {
    if (isOpen && manifest) {
      setTally(buildInitialTallyState(manifest.lines));
    }
  }, [isOpen, manifest]);

  // Reset to Step 1 whenever modal opens
  useEffect(() => {
    if (isOpen) {
      setCurrentStep(1);
    }
  }, [isOpen]);

  const currentStopHubName = useMemo(() => {
    if (!manifest?.currentHubId) return user?.hub?.name ?? null;
    return (
      manifest.stops.find((s) => s.hubId === manifest.currentHubId)?.hubName ??
      user?.hub?.name ??
      null
    );
  }, [manifest, user?.hub?.name]);

  // Auto-resolve read-only mode based on business status
  const effectiveReadOnly = useMemo(() => {
    if (isMobile) return true;
    if (isReopenedByAdmin || (isAdmin && adminEditMode)) return false;
    if (readOnly && !isReopenedByAdmin && !(isAdmin && adminEditMode)) return true;
    if (!tripGroup) return true;

    // Khi trạm dừng tại kho này đã COMPLETED và tài khoản không phải Admin:
    if (isHubAccountLocked) return true;

    // Nếu trạm dừng tại Hub này vẫn đang Chờ xử lý (PENDING) thì không bị khóa read-only:
    if (isCurrentHubPending) return false;

    if (isTallyMode && manifest) {
      if (!manifest.currentHubId) return true;
      if (
        manifest.currentHubStatus === 'COMPLETED' &&
        !isAdmin &&
        !isReopenedByAdmin &&
        !adminEditMode
      )
        return true;
      return !manifest.lines.some((l) => !l.isReceivedHere);
    }

    const hasWaiting = tripGroup.orders?.some((o) =>
      ['DRAFT', 'PENDING', 'PENDING_INBOUND', 'WAITING', 'IN_TRANSIT'].includes(
        o.status?.toUpperCase()
      )
    );

    const isStoredOrFinalized = [
      'INBOUND',
      'STORED',
      'LUU_KHO',
      'COMPLETED_INBOUND',
      'OUT_FOR_DELIVERY',
      'DISPATCHED',
      'COMPLETED',
      'DELIVERED',
      'CANCELLED'
    ].includes(tripGroup.status?.toUpperCase());

    return !hasWaiting || isStoredOrFinalized;
  }, [
    isMobile,
    readOnly,
    isReopenedByAdmin,
    adminEditMode,
    tripGroup,
    isTallyMode,
    manifest,
    isHubAccountLocked,
    isCurrentHubPending,
    isAdmin
  ]);

  const [selectedLabelData, setSelectedLabelData] = useState<
    PalletLabelData | PalletLabelData[] | null
  >(null);

  const handlePrintLabelForOrder = (orderOrRow: any) => {
    const labelQty = Number(
      orderOrRow.tripInboundQuantity ??
        orderOrRow.quantityAllocated ??
        orderOrRow.expectedQuantity ??
        orderOrRow.totalQuantity ??
        1
    );
    const label: PalletLabelData = {
      orderCode: orderOrRow.orderCode,
      goodsDescription: orderOrRow.goodsDescription || 'Hàng hóa tổng quan',
      totalQuantity: labelQty > 0 ? labelQty : 1,
      originHub:
        orderOrRow.pickupAddress || orderOrRow.originHub || orderOrRow.originHubEntity?.name,
      destinationHub: orderOrRow.destinationHub || orderOrRow.destinationHubEntity?.name,
      originalDestination:
        orderOrRow.originalDestination ||
        orderOrRow.destinationHubEntity?.name ||
        orderOrRow.deliveryAddress,
      deliveryAddress: orderOrRow.deliveryAddress,
      province: orderOrRow.province || orderOrRow.destinationHubEntity?.city,
      destinationHubEntity: orderOrRow.destinationHubEntity,
      createdAt: orderOrRow.createdAt,
      warehouseName: user?.hub?.name || tripGroup?.licensePlate
    };
    setSelectedLabelData(label);
  };

  const handlePrintAllLabels = () => {
    const targetList =
      manifest?.lines && manifest.lines.length > 0
        ? manifest.lines
        : rows.length > 0
          ? rows
          : (tripGroup?.orders ?? []);

    if (targetList.length === 0) {
      toast.info('Không có đơn hàng nào trong chuyến xe để in tem');
      return;
    }

    const allLabels: PalletLabelData[] = targetList.map((o: any) => {
      const outHub =
        mode === 'OUTBOUND'
          ? o.outboundDestinationHubEntity || o.destinationHubEntity
          : o.destinationHubEntity;
      const outDest =
        mode === 'OUTBOUND'
          ? o.outboundDestination || o.deliveryAddress || o.destinationHub || outHub?.name
          : o.destinationHub || o.destinationHubEntity?.name;
      const labelQty = Number(
        o.tripInboundQuantity ?? o.quantityAllocated ?? o.expectedQuantity ?? o.totalQuantity ?? 1
      );
      return {
        orderCode: o.orderCode,
        goodsDescription: o.goodsDescription || 'Hàng hóa tổng quan',
        totalQuantity: labelQty > 0 ? labelQty : 1,
        originHub: o.pickupAddress || o.originHub || o.originHubEntity?.name,
        destinationHub: outDest,
        originalDestination:
          o.originalDestination || o.destinationHubEntity?.name || o.deliveryAddress,
        deliveryAddress: mode === 'OUTBOUND' ? outDest : o.deliveryAddress,
        province: o.province || outHub?.city || o.destinationHubEntity?.city,
        destinationHubEntity: outHub,
        createdAt: o.createdAt,
        warehouseName: user?.hub?.name || tripGroup?.licensePlate
      };
    });

    setSelectedLabelData(allLabels);
  };

  const todayInVietnam = () =>
    new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const [receiveDate, setReceiveDate] = useState<string>(() => todayInVietnam());
  const [licensePlate, setLicensePlate] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');
  const [rows, setRows] = useState<WarehouseRowItem[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [inboundLoadingIndex, setInboundLoadingIndex] = useState<number | null>(null);

  // Fill vehicle info and sync lines from manifest when available
  useEffect(() => {
    if (!isOpen || !manifest) return;
    setLicensePlate((prev) => prev || manifest.licensePlate || '');
    setDriverName((prev) => prev || manifest.driverName || '');

    // Synchronize rows with authoritative manifest lines
    if (Array.isArray(manifest.lines)) {
      if (manifest.lines.length === 0) {
        setRows([]);
      } else if (
        (tripGroup?.orders?.length ?? 0) === 0 ||
        isManifestTripCode(tripGroup?.tripCode)
      ) {
        const mappedFromManifest: WarehouseRowItem[] = manifest.lines.map((l: any) => {
          const outHubEntity =
            l.destinationHubEntity ||
            (l.destinationHub
              ? { id: l.destinationHubId, name: l.destinationHub, code: '' }
              : null);
          const outHubId = l.destinationHubId ?? outHubEntity?.id ?? null;
          const resolvedStopHubId =
            currentHubId ?? tripGroup?.hubId ?? user?.hubId ?? (user?.hub as any)?.id;
          const isXeBo =
            outHubEntity?.level === 2 ||
            outHubEntity?.code?.startsWith('XB-') ||
            outHubEntity?.code?.startsWith('HUB-BO-') ||
            outHubEntity?.name?.toLowerCase().includes('xe bo') ||
            l.deliveryMode === 'XE_BO';
          const resolvedDeliveryMode: 'DIRECT_CUSTOMER' | 'HUB_L1' | 'XE_BO' =
            l.deliveryMode === 'XE_BO' || isXeBo
              ? 'XE_BO'
              : l.deliveryMode === 'HUB_L1' || outHubId
                ? 'HUB_L1'
                : l.deliveryMode || 'DIRECT_CUSTOMER';

          const isForThisHub =
            resolvedStopHubId != null && outHubId != null
              ? Number(outHubId) === Number(resolvedStopHubId)
              : Boolean(l.isForCurrentHub);

          return {
            id: l.id,
            orderCode: l.orderCode || '',
            pickupAddress: l.pickupAddress || l.originHub || '',
            goodsDescription: l.goodsDescription || '',
            totalQuantity: Number(
              l.quantityAllocated ?? l.expectedQuantity ?? l.totalQuantity ?? 1
            ),
            remainingQuantity: l.remainingQuantity,
            inboundQuantity: l.receivedQuantity,
            outboundQuantity: l.quantityAllocated,
            quantityAllocated: l.quantityAllocated,
            weightAllocated: l.weightAllocated,
            volumeAllocated: l.volumeAllocated,
            totalWeight: Number(l.weightAllocated ?? l.totalWeight ?? 0),
            totalVolume: Number(l.volumeAllocated ?? l.totalVolume ?? 0),
            deliveryMode: resolvedDeliveryMode,
            deliveryAddress: l.deliveryAddress || '',
            province: l.province || outHubEntity?.city || '',
            accompanyingDocs: l.accompanyingDocs || '',
            notes: l.notes || '',
            destinationHubId: outHubId,
            destinationHub: outHubEntity,
            destinationHubName:
              l.destinationHubName || outHubEntity?.name || l.destinationHub || '',
            isForCurrentHub: isForThisHub,
            originalDeliveryAddress: l.originalDeliveryAddress || l.deliveryAddress || '',
            status: l.status,
            hubStatus: l.hubStatus,
            isReceivedInTrip: Boolean(
              remainingReceiptQuantity(l) <= 0 &&
              (l.isReceivedHere ?? Number(l.receivedQuantity) > 0)
            )
          };
        });
        setRows(mappedFromManifest);
      }
    }
  }, [isOpen, manifest]);

  const tallySummary = useMemo(() => {
    if (!manifest) return { selected: 0, actual: 0, discrepancyLines: 0 };
    let selected = 0;
    let actual = 0;
    let discrepancyLines = 0;
    for (const l of manifest.lines) {
      const s = tally[l.id];
      if (!s?.checked || remainingReceiptQuantity(l) <= 0) continue;
      selected++;
      const qty = s.actualQuantity === '' ? 0 : Number(s.actualQuantity);
      actual += qty;
      if (qty !== remainingReceiptQuantity(l)) discrepancyLines++;
    }
    return { selected, actual, discrepancyLines };
  }, [manifest, tally]);

  // Inbound cargo breakdown for Step 1: separating cargo unloading here vs staying on truck
  const inboundBreakdown = useMemo(() => {
    const sourceLines = manifest?.lines && manifest.lines.length > 0 ? manifest.lines : rows;
    if (!sourceLines || sourceLines.length === 0) {
      return {
        unloadLines: [],
        unloadOrdersCount: 0,
        unloadQty: 0,
        stayLines: [],
        stayOrdersCount: 0,
        stayQty: 0,
        stayDetailsText: ''
      };
    }
    const unloadLines = sourceLines.filter(
      (l: any) => l.isForCurrentHub !== false && l.deliveryMode !== 'DIRECT_CUSTOMER'
    );
    const unloadOrdersCount = unloadLines.length;
    const unloadQty = unloadLines.reduce(
      (sum: number, l: any) =>
        sum + Number(l.quantityAllocated ?? l.expectedQuantity ?? l.totalQuantity ?? 0),
      0
    );

    const stayLines = sourceLines.filter(
      (l: any) => l.isForCurrentHub === false || l.deliveryMode === 'DIRECT_CUSTOMER'
    );
    const stayOrdersCount = stayLines.length;
    const stayQty = stayLines.reduce(
      (sum: number, l: any) =>
        sum + Number(l.quantityAllocated ?? l.expectedQuantity ?? l.totalQuantity ?? 0),
      0
    );

    const stayDirectCustomerLines = stayLines.filter((l) => l.deliveryMode === 'DIRECT_CUSTOMER');
    const stayOtherHubLines = stayLines.filter((l) => l.deliveryMode !== 'DIRECT_CUSTOMER');

    const details: string[] = [];
    if (stayDirectCustomerLines.length > 0) {
      details.push(`${stayDirectCustomerLines.length} đơn giao khách`);
    }
    if (stayOtherHubLines.length > 0) {
      const hubNames = Array.from(
        new Set(
          stayOtherHubLines
            .map(
              (l) =>
                (l as any).destinationHubEntity?.name ||
                (l as any).destinationHubName ||
                (typeof (l as any).destinationHub === 'string'
                  ? (l as any).destinationHub
                  : (l as any).destinationHub?.name) ||
                'kho khác'
            )
            .filter(Boolean)
        )
      );
      if (hubNames.length <= 2) {
        details.push(`${stayOtherHubLines.length} đơn đi ${hubNames.join(', ')}`);
      } else {
        details.push(`${stayOtherHubLines.length} đơn đi kho khác`);
      }
    }
    const stayDetailsText = details.length > 0 ? details.join(' + ') : '';

    return {
      unloadLines,
      unloadOrdersCount,
      unloadQty,
      stayLines,
      stayOrdersCount,
      stayQty,
      stayDetailsText
    };
  }, [manifest, rows]);

  // Outbound cargo breakdown for Step 2
  const outboundBreakdown = useMemo(() => {
    if (!manifest || !manifest.lines) {
      return { transitLines: [], hubOutboundLines: [], allOutboundLines: [] };
    }
    const resolvedHubId = currentHubId || user?.hub?.id || 2;
    // Cargo loaded at earlier stops continuing past this hub
    const transitLines = manifest.lines.filter(
      (l) => !l.isForCurrentHub && l.originHubId !== resolvedHubId
    );
    // Cargo loaded directly from this hub to go to another hub
    const hubOutboundLines = manifest.lines.filter(
      (l) =>
        l.originHubId === resolvedHubId &&
        !l.isForCurrentHub &&
        l.destinationHubId !== resolvedHubId
    );
    const allOutboundLines = [...transitLines, ...hubOutboundLines];

    return { transitLines, hubOutboundLines, allOutboundLines };
  }, [manifest, user, currentHubId]);

  useEffect(() => {
    if (!isTransferTrip && currentStep !== 1) {
      setCurrentStep(1);
    }
  }, [isTransferTrip, currentStep]);

  const hydratedTripKeyRef = useRef<string | null>(null);

  // Sync state when tripGroup opens (guard against background parent re-renders wiping user edits)
  useEffect(() => {
    if (!isOpen) {
      hydratedTripKeyRef.current = null;
      return;
    }
    if (tripGroup && isOpen) {
      const currentKey = `${mode}:${tripGroup.tripCode || tripGroup.groupKey || ''}:${effectiveQueryHubId ?? ''}`;
      if (hydratedTripKeyRef.current === currentKey) {
        return;
      }
      hydratedTripKeyRef.current = currentKey;

      setIsReopenedByAdmin(false);
      setIsRollbackConfirmOpen(false);
      setRollbackReason('');
      const rawPlate = (tripGroup.licensePlate || '').trim();
      setLicensePlate(
        !['CHƯA GÁN', 'CHƯA GÁN XE', 'XE XUẤT KHO'].includes(rawPlate.toUpperCase()) ? rawPlate : ''
      );
      setDriverName(tripGroup.driverName || '');
      setReceiveDate(tripGroup.receiveDate || todayInVietnam());

      // If manifest lines are already available, manifest is the single source of truth for the trip
      if (manifest?.lines && manifest.lines.length > 0 && isManifestTripCode(tripGroup?.tripCode)) {
        return;
      }

      if (tripGroup.orders && tripGroup.orders.length > 0) {
        const mappedRows: WarehouseRowItem[] = tripGroup.orders.map((o: any) => {
          const outHubEntity =
            mode === 'OUTBOUND'
              ? o.outboundDestinationHubEntity || o.destinationHubEntity
              : o.destinationHubEntity ||
                (Array.isArray(o.trips)
                  ? o.trips.find((t: any) => t.tripCode === tripGroup.tripCode && t.destinationHub)
                      ?.destinationHub
                  : null);
          const outHubId =
            mode === 'OUTBOUND'
              ? (o.plannedDestinationHubId ?? outHubEntity?.id ?? o.destinationHubId ?? null)
              : (o.destinationHubId ??
                outHubEntity?.id ??
                (Array.isArray(o.trips)
                  ? o.trips.find(
                      (t: any) => t.tripCode === tripGroup.tripCode && t.destinationHubId
                    )?.destinationHubId
                  : null) ??
                null);
          let deliveryAddr =
            (mode === 'OUTBOUND'
              ? o.outboundDestination || o.deliveryAddress
              : o.deliveryAddress) || '';
          if (!deliveryAddr && o.route && o.route.includes('→')) {
            deliveryAddr = o.route.split('→')[1]?.trim() || '';
          }

          let pickupAddr = o.pickupAddress || '';
          if (!pickupAddr && o.route && o.route.includes('→')) {
            pickupAddr = o.route.split('→')[0]?.trim() || '';
          }
          if (!pickupAddr || pickupAddr === 'Hub') {
            pickupAddr = o.originHub || '';
          }

          const isStored = ['INBOUND', 'STORED', 'LUU_KHO', 'IN_WAREHOUSE'].includes(
            String(o.hubStatus || o.status || '').toUpperCase()
          );

          const expPlate = isStored
            ? null
            : o.expectedInboundLicensePlate ||
              (!isStored ? o.inboundLicensePlate || o.vehicleLicensePlate : null) ||
              (Array.isArray(o.trips)
                ? o.trips.find(
                    (t: any) =>
                      (t.type === 'INBOUND' || (t.type !== 'OUTBOUND' && t.type !== 'TRANSFER')) &&
                      (t.status === 'PENDING' || t.status === 'WAITING') &&
                      t.licensePlate
                  )?.licensePlate
                : null) ||
              null;

          const isXeBo =
            outHubEntity?.level === 2 ||
            outHubEntity?.code?.startsWith('XB-') ||
            outHubEntity?.code?.startsWith('HUB-BO-') ||
            outHubEntity?.name?.toLowerCase().includes('xe bo') ||
            o.deliveryMode === 'XE_BO';
          const resolvedDeliveryMode: 'DIRECT_CUSTOMER' | 'HUB_L1' | 'XE_BO' =
            o.deliveryMode === 'XE_BO' || isXeBo
              ? 'XE_BO'
              : o.deliveryMode === 'HUB_L1' || outHubId
                ? 'HUB_L1'
                : 'DIRECT_CUSTOMER';

          const rowQty =
            mode === 'OUTBOUND'
              ? Number(
                  o.exportedQuantity ??
                    o.outboundQuantity ??
                    o.quantityAllocated ??
                    o.totalQuantity ??
                    1
                )
              : Number(
                  o.quantityAllocated ??
                    o.expectedQuantity ??
                    o.inboundQuantity ??
                    o.totalQuantity ??
                    1
                );

          return {
            id: o.id,
            orderCode: o.orderCode || '',
            pickupAddress: pickupAddr,
            goodsDescription: o.goodsDescription || '',
            destinationHubName: outHubEntity?.name || o.destinationHub || '',
            isForCurrentHub:
              currentHubId != null && outHubId != null
                ? Number(outHubId) === Number(currentHubId)
                : o.isForCurrentHub !== undefined
                  ? Boolean(o.isForCurrentHub)
                  : false,
            originalDeliveryAddress:
              deliveryAddr || o.originalDeliveryAddress || o.deliveryAddress || '',
            totalQuantity: rowQty,
            remainingQuantity: o.remainingQuantity,
            inboundQuantity: o.inboundQuantity,
            outboundQuantity: o.outboundQuantity,
            quantityAllocated: o.quantityAllocated,
            weightAllocated: o.weightAllocated,
            volumeAllocated: o.volumeAllocated,
            totalWeight: Number(
              mode === 'OUTBOUND'
                ? (o.exportedWeight ?? o.weightAllocated ?? o.totalWeight ?? 0)
                : (o.weightAllocated ?? o.totalWeight ?? 0)
            ),
            totalVolume: Number(
              mode === 'OUTBOUND'
                ? (o.exportedVolume ?? o.volumeAllocated ?? o.totalVolume ?? 0)
                : (o.volumeAllocated ?? o.totalVolume ?? 0)
            ),
            deliveryMode: resolvedDeliveryMode,
            deliveryAddress: deliveryAddr,
            province: o.province || outHubEntity?.city || '',
            accompanyingDocs: o.accompanyingDocs || '',
            notes: o.notes || '',
            destinationHubId: outHubId,
            destinationHub:
              outHubEntity ||
              (o.destinationHub ? { id: outHubId, name: o.destinationHub, code: '' } : null),
            status: o.status,
            hubStatus: o.hubStatus,
            isReceivedInTrip: Boolean(
              remainingReceiptQuantity(o) <= 0 &&
              (o.isReceivedHere ?? Number(o.receivedQuantity) > 0)
            ),
            expectedInboundLicensePlate: expPlate
          };
        });
        setRows(mappedRows);
      } else {
        setRows([]);
      }
    }
  }, [tripGroup, isOpen, user?.hub?.name, mode]);

  // Aggregate summaries
  const totals = useMemo(() => {
    const validRows = rows.filter((r) => Boolean(r && (r.orderCode?.trim() || r.id)));
    return validRows.reduce(
      (acc, r) => {
        acc.totalQty += Number(r.totalQuantity) || 0;
        acc.totalWeight += Number(r.totalWeight) || 0;
        acc.totalVolume += Number(r.totalVolume) || 0;
        return acc;
      },
      { totalQty: 0, totalWeight: 0, totalVolume: 0 }
    );
  }, [rows]);

  if (!tripGroup) return null;

  const canEditCompletedInbound = isAdmin && isCurrentHubCompleted;
  const confirmableInboundRows = canEditCompletedInbound
    ? rows
    : rows.filter((row) => !row.isReceivedInTrip);

  // Validation function
  const validateForm = (rowsToValidate: WarehouseRowItem[] = rows): boolean => {
    if (!licensePlate.trim()) {
      toast.error('Vui lòng nhập biển số xe tiếp nhận hàng!');
      return false;
    }
    if (rowsToValidate.length === 0) {
      toast.error('Chuyến xe cần ít nhất một dòng hàng hóa!');
      return false;
    }
    for (let i = 0; i < rowsToValidate.length; i++) {
      const r = rowsToValidate[i];
      if (!r.orderCode || !r.orderCode.trim()) {
        toast.error(`Dòng số ${i + 1} chưa có mã vận đơn! Vui lòng nhập mã vận đơn.`);
        return false;
      }
      if (!r.totalQuantity || Number(r.totalQuantity) <= 0) {
        toast.error(`Dòng số ${i + 1} (${r.orderCode}): Số lượng kiện phải lớn hơn 0!`);
        return false;
      }
    }
    return true;
  };

  // Rollback Trip Action (Super Admin only: reopen completed trip to pending and restore inventory)
  const handleRollback = async () => {
    if (!tripGroup?.tripCode || tripGroup.tripCode === '—') {
      toast.error('Chuyến xe không có mã hợp lệ để mở lại.');
      return;
    }

    setIsRollingBack(true);
    try {
      const activeHubId =
        tripGroup.hubId ?? manifest?.currentHubId ?? user?.hubId ?? (user?.hub as any)?.id;
      const res = await rollbackTrip(tripGroup.tripCode, {
        hubId: activeHubId,
        reason: rollbackReason.trim() || 'Admin mở lại chuyến xe để chỉnh sửa'
      });
      toast.success(
        res?.message || `Đã mở lại chuyến xe ${tripGroup.tripCode} về trạng thái Chờ xử lý!`
      );

      // Update local state to immediately unlock the modal
      tripGroup.status = 'PENDING';
      if (manifest) {
        manifest.currentHubStatus = 'PENDING';
      }
      setForceCompleted(false);
      setIsReopenedByAdmin(true);
      setIsRollbackConfirmOpen(false);

      // Invalidate related cache
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tripManifestKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'inbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'outbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'kpi'] })
      ]);

      onSuccess?.();
    } catch (err: any) {
      showApiErrorToast(err, 'Lỗi khi mở lại chuyến xe');
    } finally {
      setIsRollingBack(false);
    }
  };

  // 1. Lưu nháp thay đổi (Save updates without changing to INBOUND/OUTBOUND status if pending)
  const handleSaveDraft = async () => {
    if (!validateForm()) return;

    setIsSaving(true);
    const token = tokenManager.getAccessToken();

    try {
      const activeHubId =
        tripGroup.hubId ?? manifest?.currentHubId ?? user?.hubId ?? (user?.hub as any)?.id;

      if (mode === 'OUTBOUND') {
        const validRows = rows.filter((r) => r.id && !isNaN(Number(r.id)));
        const transferRows = validRows.filter(
          (r) =>
            r.deliveryMode !== 'DIRECT_CUSTOMER' &&
            r.destinationHubId &&
            (!activeHubId || Number(r.destinationHubId) !== Number(activeHubId))
        );
        const effectiveMode =
          transferRows.length === validRows.length && transferRows.length > 0
            ? 'TRANSFER'
            : 'CUSTOMER';
        const primaryDestHubId =
          effectiveMode === 'TRANSFER' ? Number(transferRows[0].destinationHubId) : undefined;

        const outboundPayload = {
          orderIds: validRows.map((r) => Number(r.id)),
          items: validRows.map((r) => ({
            orderId: Number(r.id),
            quantityToExport: Number(r.totalQuantity) || 0,
            weightToExport: Number(r.totalWeight) || 0,
            volumeToExport: Number(r.totalVolume) || 0,
            destinationHubId:
              r.deliveryMode === 'DIRECT_CUSTOMER'
                ? undefined
                : r.destinationHubId
                  ? Number(r.destinationHubId)
                  : undefined,
            deliveryMode: r.deliveryMode || (r.destinationHubId ? 'HUB_L1' : 'DIRECT_CUSTOMER'),
            deliveryAddress: r.deliveryAddress?.trim() || undefined,
            province: r.province?.trim() || undefined,
            accompanyingDocs: r.accompanyingDocs?.trim() || undefined,
            notes: r.notes?.trim() || undefined,
            goodsDescription: r.goodsDescription?.trim() || undefined,
            pickupAddress: r.pickupAddress?.trim() || undefined
          })),
          mode: effectiveMode,
          destinationHubId: primaryDestHubId,
          licensePlate: licensePlate.trim().toUpperCase(),
          driverName: driverName.trim(),
          dispatchDate: receiveDate || undefined,
          draftTripCode: tripGroup.tripCode !== '—' ? tripGroup.tripCode : undefined
        };

        const res = await fetch('/api/v1/warehouse/outbound/draft', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify(outboundPayload)
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({ message: res.statusText }));
          throw { response: { data: errData, status: res.status } };
        }
      } else {
        const payload = {
          tripCode: tripGroup.tripCode !== '—' ? tripGroup.tripCode : undefined,
          hubId: activeHubId ? Number(activeHubId) : undefined,
          licensePlate: licensePlate.trim().toUpperCase(),
          driverName: driverName.trim(),
          receiveDate,
          targetStatus: 'KEEP',
          orders: rows.map((r) => ({
            id: r.id,
            orderCode: r.orderCode.trim().toUpperCase(),
            goodsDescription: r.goodsDescription?.trim() || 'Hàng tiếp nhận kho',
            totalQuantity: Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1,
            totalWeight: Number(r.totalWeight) >= 0 ? Number(r.totalWeight) : 0,
            totalVolume: Number(r.totalVolume) >= 0 ? Number(r.totalVolume) : 0,
            pickupAddress: r.pickupAddress?.trim() || user?.hub?.name || '',
            deliveryAddress: r.deliveryAddress?.trim() || '',
            province: r.province?.trim() || undefined,
            accompanyingDocs: r.accompanyingDocs?.trim() || undefined,
            deliveryMode: r.deliveryMode || 'DIRECT_CUSTOMER',
            destinationHubId:
              r.deliveryMode === 'DIRECT_CUSTOMER' ? null : r.destinationHubId || null,
            notes: r.notes?.trim() || undefined,
            status: r.status
          }))
        };

        const res = await fetch('/api/v1/warehouse/inbound/confirm', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify(payload)
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({ message: res.statusText }));
          throw { response: { data: errData, status: res.status } };
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tripManifestKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'inbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'outbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'kpi'] })
      ]);

      toast.success(`Đã lưu nháp cho chuyến xe ${tripGroup.tripCode} thành công!`);
      onSuccess?.();
      onClose();
    } catch (err: any) {
      showApiErrorToast(err, 'Lỗi khi lưu nháp chuyến xe');
    } finally {
      setIsSaving(false);
    }
  };

  // 1b. Nhập kho riêng lẻ từng đơn hàng trong chuyến xe chờ xử lý (giữ nguyên trạng thái chuyến PENDING)
  const handleInboundSingleOrder = async (row: WarehouseRowItem, rowIndex: number) => {
    if (!row.orderCode || !row.orderCode.trim() || row.orderCode.trim() === '—') {
      toast.error('Vui lòng nhập mã vận đơn hợp lệ để nhập kho!');
      return;
    }
    const qty = Number(row.totalQuantity);
    if (!qty || qty <= 0) {
      toast.error('Số kiện hàng phải lớn hơn 0!');
      return;
    }

    setInboundLoadingIndex(rowIndex);
    const token = tokenManager.getAccessToken();

    try {
      const payload = {
        tripCode: tripGroup?.tripCode !== '—' ? tripGroup?.tripCode : undefined,
        licensePlate: licensePlate.trim().toUpperCase(),
        driverName: driverName.trim() || undefined,
        receiveDate,
        targetStatus: 'INBOUND',
        keepTripPending: true,
        orders: [
          {
            id: row.id,
            orderCode: row.orderCode.trim().toUpperCase(),
            goodsDescription: row.goodsDescription?.trim() || 'Hàng tiếp nhận kho',
            totalQuantity: qty,
            totalWeight: Number(row.totalWeight) >= 0 ? Number(row.totalWeight) : 0,
            totalVolume: Number(row.totalVolume) >= 0 ? Number(row.totalVolume) : 0,
            pickupAddress: row.pickupAddress?.trim() || user?.hub?.name || '',
            deliveryAddress: row.deliveryAddress?.trim() || '',
            province: row.province?.trim() || undefined,
            accompanyingDocs: row.accompanyingDocs?.trim() || undefined,
            destinationHubId: row.destinationHubId || null,
            notes: row.notes?.trim() || undefined
          }
        ]
      };

      const res = await fetch('/api/v1/warehouse/inbound/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ message: res.statusText }));
        throw { response: { data: errData, status: res.status } };
      }

      // Cập nhật trạng thái dòng đơn sang INBOUND trong state bảng
      setRows((prev) =>
        prev.map((r, i) =>
          i === rowIndex ? { ...r, status: 'INBOUND', isReceivedInTrip: true } : r
        )
      );

      toast.success(
        `Đã nhập kho đơn hàng ${row.orderCode.trim().toUpperCase()} thành công! Sẵn sàng xuất kho.`
      );

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tripManifestKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'inbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'available-outbound-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'outbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'kpi'] })
      ]);
      // TUYỆT ĐỐI KHÔNG GỌI onOpenReceipt (không in phiếu nhập kho lẻ)
    } catch (err: any) {
      showApiErrorToast(err, `Lỗi khi nhập kho đơn ${row.orderCode}`);
    } finally {
      setInboundLoadingIndex(null);
    }
  };

  // 2. Xác nhận kiểm đếm & Nhập kho (Confirm All to INBOUND status)
  const handleConfirmInbound = async () => {
    // A warehouse operator may confirm a trip in several batches. Do not send
    // rows that already have an inbound receipt back to the history-protected
    // endpoint; the backend correctly rejects attempts to rewrite those rows.
    const rowsToConfirm = canEditCompletedInbound
      ? rows
      : rows.filter((row) => !row.isReceivedInTrip);
    if (rowsToConfirm.length === 0) {
      toast.info('Các dòng hàng của chuyến này đã được nhập kho.');
      return;
    }
    if (!validateForm(rowsToConfirm)) return;

    setIsConfirming(true);
    const token = tokenManager.getAccessToken();

    try {
      const payload = {
        tripCode: tripGroup.tripCode !== '—' ? tripGroup.tripCode : undefined,
        licensePlate: licensePlate.trim().toUpperCase(),
        driverName: driverName.trim() || undefined,
        receiveDate,
        targetStatus: 'INBOUND',
        keepTripPending: false,
        orders: rowsToConfirm.map((r) => ({
          id: r.id,
          orderCode: r.orderCode.trim().toUpperCase(),
          actualQuantity: Math.max(0, Number(r.totalQuantity) - Number(r.inboundQuantity || 0)),
          expectedQuantity: Math.max(0, Number(r.totalQuantity) - Number(r.inboundQuantity || 0)),
          goodsDescription: r.goodsDescription?.trim() || 'Hàng tiếp nhận kho',
          totalQuantity: Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1,
          totalWeight: Number(r.totalWeight) >= 0 ? Number(r.totalWeight) : 0,
          totalVolume: Number(r.totalVolume) >= 0 ? Number(r.totalVolume) : 0,
          pickupAddress: r.pickupAddress?.trim() || user?.hub?.name || '',
          deliveryAddress: r.deliveryAddress?.trim() || '',
          province: r.province?.trim() || undefined,
          accompanyingDocs: r.accompanyingDocs?.trim() || undefined,
          destinationHubId: r.destinationHubId || null,
          notes: r.notes?.trim() || undefined
        }))
      };

      const res = await fetch('/api/v1/warehouse/inbound/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ message: res.statusText }));
        throw { response: { data: errData, status: res.status } };
      }

      toast.success(
        `Đã xác nhận kiểm đếm và tiếp nhận thành công ${rowsToConfirm.length} đơn hàng của xe ${licensePlate.trim().toUpperCase()} vào kho!`
      );
      setForceCompleted(true);
      setIsReopenedByAdmin(false);
      if (manifest) {
        manifest.currentHubStatus = 'COMPLETED';
      }
      if (tripGroup) {
        tripGroup.status = 'COMPLETED';
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tripManifestKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'inbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'available-outbound-orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'outbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'orders'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'kpi'] })
      ]);
      onSuccess?.();

      if (onOpenReceipt && tripGroup) {
        const totalQty = rowsToConfirm.reduce(
          (sum, r) => sum + (Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1),
          0
        );
        const totalWt = rowsToConfirm.reduce((sum, r) => sum + (Number(r.totalWeight) || 0), 0);
        const totalVol = rowsToConfirm.reduce((sum, r) => sum + (Number(r.totalVolume) || 0), 0);
        const descs = Array.from(
          new Set(rowsToConfirm.map((r) => r.goodsDescription).filter((x): x is string => !!x))
        );
        const goodsDesc: string =
          descs.length === 1
            ? descs[0]
            : descs.length > 1
              ? `${descs[0]} (+${descs.length - 1} loại hàng)`
              : tripGroup.goodsDescription || 'Hàng hóa nhập kho';

        const updatedTripGroup: InboundVehicleGroup = {
          ...tripGroup,
          status: 'COMPLETED',
          receiveDate: todayInVietnam(),
          licensePlate: licensePlate.trim().toUpperCase(),
          driverName: driverName.trim() || tripGroup.driverName,
          tripCode: tripGroup.tripCode,
          totalQuantity: totalQty,
          totalWeight: totalWt > 0 ? totalWt : tripGroup.totalWeight,
          totalVolume: totalVol > 0 ? totalVol : tripGroup.totalVolume,
          goodsDescription: goodsDesc,
          orders: rowsToConfirm.map((r) => ({
            ...r,
            quantity: Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1,
            inboundQuantity: Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1,
            totalQuantity: Number(r.totalQuantity) > 0 ? Number(r.totalQuantity) : 1,
            deliveryAddress: r.deliveryAddress || r.originalDeliveryAddress,
            notes: r.notes
          }))
        };
        onOpenReceipt(updatedTripGroup);
        onClose();
      }
    } catch (err: any) {
      showApiErrorToast(err, 'Lỗi khi xác nhận kiểm đếm nhập kho');
    } finally {
      setIsConfirming(false);
    }
  };

  // 3. Kiểm đếm chọn lọc theo kho (chuyến nhiều điểm dỡ / hợp đồng đã khóa)
  const handleConfirmTally = async () => {
    if (!manifest) return;
    const selectedLines = manifest.lines.filter(
      (l) => tally[l.id]?.checked && remainingReceiptQuantity(l) > 0
    );

    if (selectedLines.length === 0) {
      toast.error('Vui lòng chọn ít nhất 1 dòng hàng dỡ xuống tại kho này!');
      return;
    }
    if (!licensePlate.trim()) {
      toast.error('Vui lòng nhập biển số xe tiếp nhận hàng!');
      return;
    }
    for (const l of selectedLines) {
      const s = tally[l.id];
      const qty = s.actualQuantity === '' ? 0 : Number(s.actualQuantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        toast.error(`Đơn ${l.orderCode}: Số kiện thực nhận phải lớn hơn 0!`);
        return;
      }
      if (qty !== remainingReceiptQuantity(l) && !s.discrepancyReason.trim()) {
        toast.error(`Đơn ${l.orderCode}: Vui lòng nhập lý do chênh lệch số kiện.`);
        return;
      }
    }

    setIsConfirming(true);
    const token = tokenManager.getAccessToken();
    try {
      const payload = {
        tripCode: manifest.tripCode,
        licensePlate: licensePlate.trim().toUpperCase(),
        driverName: driverName.trim() || undefined,
        receiveDate,
        targetStatus: 'INBOUND',
        orders: selectedLines.map((l) => {
          const s = tally[l.id];
          const qty = Number(s.actualQuantity);
          return {
            id: l.id,
            orderCode: l.orderCode,
            actualQuantity: qty,
            expectedQuantity: remainingReceiptQuantity(l),
            discrepancyReason: s.discrepancyReason.trim() || undefined,
            ...(l.isContractLocked ? {} : { totalQuantity: qty })
          };
        })
      };

      const res = await fetch('/api/v1/warehouse/inbound/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ message: res.statusText }));
        throw { response: { data: errData, status: res.status } };
      }

      const body = await res.json().catch(() => null);
      const invoiceCode: string | undefined = body?.data?.invoiceCode ?? body?.invoiceCode;
      toast.success(
        `Đã nhập kho ${selectedLines.length} dòng hàng từ chuyến ${manifest.tripCode}${
          invoiceCode ? ` (phiếu ${invoiceCode})` : ''
        }.`
      );
      setForceCompleted(true);
      setIsReopenedByAdmin(false);
      if (manifest) {
        manifest.currentHubStatus = 'COMPLETED';
      }
      if (tripGroup) {
        tripGroup.status = 'COMPLETED';
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: tripManifestKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'inbound-trips'] }),
        queryClient.invalidateQueries({ queryKey: ['warehouse', 'kpi'] })
      ]);
      onSuccess?.();

      if (onOpenReceipt && tripGroup) {
        const totalQty = selectedLines.reduce(
          (sum, l) => sum + (Number(tally[l.id]?.actualQuantity) || remainingReceiptQuantity(l)),
          0
        );
        const totalWt = selectedLines.reduce((sum, l) => sum + (Number(l.totalWeight) || 0), 0);
        const totalVol = selectedLines.reduce((sum, l) => sum + (Number(l.totalVolume) || 0), 0);
        const descs = Array.from(
          new Set(selectedLines.map((l) => l.goodsDescription).filter((x): x is string => !!x))
        );
        const goodsDesc: string =
          descs.length === 1
            ? descs[0]
            : descs.length > 1
              ? `${descs[0]} (+${descs.length - 1} loại hàng)`
              : tripGroup.goodsDescription || 'Hàng hóa nhập kho';

        const updatedTripGroup: InboundVehicleGroup = {
          ...tripGroup,
          receiveDate: todayInVietnam(),
          licensePlate: licensePlate.trim().toUpperCase(),
          driverName: driverName.trim() || tripGroup.driverName,
          tripCode: manifest.tripCode,
          totalQuantity: totalQty,
          totalWeight: totalWt > 0 ? totalWt : tripGroup.totalWeight,
          totalVolume: totalVol > 0 ? totalVol : tripGroup.totalVolume,
          goodsDescription: goodsDesc,
          orders: selectedLines.map((l) => ({
            ...l,
            quantity: Number(tally[l.id]?.actualQuantity) || remainingReceiptQuantity(l),
            inboundQuantity: Number(tally[l.id]?.actualQuantity) || remainingReceiptQuantity(l),
            totalQuantity: Number(tally[l.id]?.actualQuantity) || remainingReceiptQuantity(l),
            deliveryAddress: l.deliveryAddress || l.originalDeliveryAddress,
            notes: tally[l.id]?.discrepancyReason || l.notes
          }))
        };
        onOpenReceipt(updatedTripGroup);
        onClose();
      }
    } catch (err: any) {
      showApiErrorToast(err, 'Lỗi khi xác nhận kiểm đếm nhập kho');
    } finally {
      setIsConfirming(false);
    }
  };

  // Hành động hoàn tất / bỏ qua xuất hàng
  const handleSkipAndFinish = async () => {
    if (!manifest?.tripCode) return;
    setIsConfirming(true);
    try {
      await updateTransitStep(manifest.tripCode, {
        step: 'INBOUND',
        action: 'CONFIRM'
      });
      toast.success(
        `Đã hoàn tất điểm dừng cho chuyến xe ${tripGroup.tripCode}. Xe tiếp tục hành trình; không phát sinh phiếu nhập kho.`
      );
      await queryClient.invalidateQueries({ queryKey: tripManifestKeys.all });
      await queryClient.invalidateQueries({
        queryKey: ['warehouse', 'inbound-trips']
      });
      onSuccess?.();
      onClose();
    } catch (err) {
      showApiErrorToast(err, 'Không thể xác nhận xe tiếp tục');
    } finally {
      setIsConfirming(false);
    }
  };

  const handleSkipOutboundAndFinish = async () => {
    if (manifest?.tripCode) {
      try {
        await updateTransitStep(manifest.tripCode, {
          step: 'OUTBOUND',
          action: 'SKIP'
        });
      } catch {
        // non-blocking
      }
    }
    toast.success(`Đã bỏ qua xuất thêm hàng. Chuyến xe ${tripGroup.tripCode} sẵn sàng rời trạm.`);
    await queryClient.invalidateQueries({ queryKey: tripManifestKeys.all });
    await queryClient.invalidateQueries({
      queryKey: ['warehouse', 'inbound-trips']
    });
    onSuccess?.();
    onClose();
  };

  const handleConfirmOutboundStep = async () => {
    if (manifest?.tripCode) {
      try {
        await updateTransitStep(manifest.tripCode, {
          step: 'OUTBOUND',
          action: 'CONFIRM'
        });
      } catch {
        // non-blocking
      }
    }
    toast.success(
      `Đã xác nhận xuất hàng và hoàn tất trạm trung chuyển cho xe ${licensePlate.trim().toUpperCase()} (${tripGroup.tripCode})!`
    );
    await queryClient.invalidateQueries({ queryKey: tripManifestKeys.all });
    await queryClient.invalidateQueries({
      queryKey: ['warehouse', 'inbound-trips']
    });
    onSuccess?.();
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className='max-w-[96vw] xl:max-w-7xl w-full p-0 overflow-hidden bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl max-h-[92vh] flex flex-col'
      >
        {/* Header Bar */}
        <div className='bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0'>
          <div>
            <div className='flex items-center gap-2'>
              <span className='text-[11px] font-mono font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800'>
                CHUYẾN XE {manifest?.tripCode ?? tripGroup.tripCode}
              </span>
              <TripStopStatusBadge
                status={
                  forceCompleted === true
                    ? 'COMPLETED'
                    : forceCompleted === false
                      ? 'PENDING'
                      : manifest?.currentHubStatus || tripGroup.status
                }
              />
            </div>
            {!effectiveReadOnly && mode === 'INBOUND' && isTransferTrip && !isTripOriginHere && (
              <h2 className='text-sm font-black text-slate-900 dark:text-white mt-1 flex items-center gap-2'>
                <IconBuildingWarehouse className='h-4 w-4 text-[#0F3D62] dark:text-blue-400' />
                <span>
                  {currentStep === 1
                    ? 'Bước 1: Kiểm đếm dỡ hàng & Nhập kho'
                    : 'Bước 2: Xuất hàng mới lên xe đi trạm kế tiếp'}
                </span>
              </h2>
            )}
          </div>

          <div className='flex items-center gap-2'>
            {!readOnly && (
              <Button
                variant='outline'
                size='sm'
                onClick={handlePrintAllLabels}
                className='h-7 px-2 text-xs text-blue-600 border-blue-200 hover:bg-blue-50 dark:border-blue-900 font-semibold'
                title='In toàn bộ tem nhận diện cho chuyến xe'
              >
                <IconPrinter className='h-3.5 w-3.5 mr-1' /> In tất cả tem
              </Button>
            )}
            {!readOnly && onOpenReceipt && !isCurrentHubPending && (
              <Button
                variant='outline'
                size='sm'
                onClick={() => handlePrintReceipt()}
                className='h-7 px-2 text-xs text-emerald-700 border-emerald-300 hover:bg-emerald-50 dark:border-emerald-800 font-semibold'
                title={currentStep === 1 ? 'In phiếu nhập kho' : 'In phiếu xuất kho'}
              >
                <IconPrinter className='h-3.5 w-3.5 mr-1' />
                {currentStep === 1 ? 'In phiếu nhập' : 'In phiếu xuất'}
              </Button>
            )}
            <Button
              variant='ghost'
              size='sm'
              onClick={onClose}
              className='h-7 w-7 p-0 text-slate-400 hover:text-slate-600'
            >
              <IconX className='h-4 w-4' />
            </Button>
          </div>
        </div>

        {/* 2-Step Stepper Bar (Chỉ hiển thị cho chuyến xe luân chuyển liên Hub) */}
        {isTransferTrip && (
          <div className='bg-slate-100 dark:bg-slate-800 px-2.5 py-1 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs shrink-0'>
            <div className='flex items-center gap-1.5'>
              {/* Step 1 Button */}
              <button
                type='button'
                onClick={() => setCurrentStep(1)}
                className={`flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] transition-colors ${
                  currentStep === 1
                    ? 'bg-[#0F3D62] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className='w-4 h-4 rounded-full bg-white/20 flex items-center justify-center text-[10px]'>
                  1
                </span>
                <span>Nhập hàng & Dỡ kho</span>
                {manifest?.currentHubStatus === 'COMPLETED' && (
                  <Badge
                    variant='outline'
                    className='bg-emerald-100 text-emerald-800 border-emerald-300 text-[9px] px-1 py-0 h-3.5'
                  >
                    <IconCheck className='h-2.5 w-2.5 mr-0.5' /> Đã xong
                  </Badge>
                )}
              </button>

              <IconChevronRight className='w-3.5 h-3.5 text-slate-400' />

              {/* Step 2 Button */}
              <button
                type='button'
                onClick={() => setCurrentStep(2)}
                className={`flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] transition-colors ${
                  currentStep === 2
                    ? 'bg-[#0F3D62] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className='w-4 h-4 rounded-full bg-white/20 flex items-center justify-center text-[10px]'>
                  2
                </span>
                <span>Xuất hàng mới lên xe</span>
                <span className='text-[10px] text-slate-400 font-normal'>(Tùy chọn)</span>
                {outboundBreakdown.hubOutboundLines.length > 0 && (
                  <Badge className='bg-blue-600 text-white text-[9px] px-1 py-0 h-3.5'>
                    +{outboundBreakdown.hubOutboundLines.length}
                  </Badge>
                )}
              </button>
            </div>

            <div className='text-[10px] text-slate-500 hidden sm:flex items-center gap-1.5'>
              <span>
                Trạm hiện tại:{' '}
                <strong className='text-emerald-700 dark:text-emerald-400 font-bold'>
                  {currentStopHubName ?? 'Kho này'}
                </strong>
              </span>
            </div>
          </div>
        )}

        {/* Scrollable Body Content */}
        <div className='p-2 space-y-1.5 overflow-y-auto flex-1'>
          {!readOnly && isHubAccountLocked && (
            <div
              data-testid='hub-locked-banner'
              className='bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[10px] px-2.5 py-1.5 rounded flex items-start gap-1.5 border border-amber-300 dark:border-amber-800'
            >
              <IconCircleCheck className='h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5' />
              <span>
                <strong>Chuyến xe đã hoàn tất tác nghiệp tại kho này.</strong> Toàn bộ thông tin đơn
                hàng đã được chốt sổ cái và khóa chỉnh sửa đối với tài khoản chi nhánh. Vui lòng
                liên hệ Quản trị viên hệ thống (Admin) nếu có yêu cầu điều chỉnh ngoại lệ.
              </span>
            </div>
          )}

          {isAdmin && (isCurrentHubCompleted || readOnly) && (
            <div
              data-testid='admin-override-banner'
              className='bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 text-[10px] px-2.5 py-1.5 rounded flex items-center justify-between gap-1.5 border border-blue-300 dark:border-blue-800'
            >
              <div className='flex items-center gap-1.5'>
                <IconShieldCheck className='h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0' />
                <span>
                  <strong className='font-bold'>Chế độ Quản trị viên: </strong>Bạn có đặc quyền
                  chỉnh sửa nâng cao chuyến xe và đơn hàng (kể cả khi đã chốt sổ cái).
                </span>
              </div>
              <Button
                type='button'
                size='sm'
                variant={adminEditMode ? 'default' : 'outline'}
                onClick={() => setAdminEditMode(!adminEditMode)}
                className='h-6 text-[10px] px-2 font-semibold'
              >
                {adminEditMode ? 'Khóa chỉnh sửa' : 'Bật chỉnh sửa'}
              </Button>
            </div>
          )}

          {!readOnly &&
            !isHubAccountLocked &&
            !(isAdmin && isCurrentHubCompleted) &&
            effectiveReadOnly &&
            currentStep === 1 && (
              <div className='bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 text-[10px] px-2.5 py-1 rounded flex items-center gap-1.5 border border-slate-200 dark:border-slate-700'>
                <IconCircleCheck className='h-3.5 w-3.5 text-emerald-500 shrink-0' />
                {isTallyMode ? (
                  <span>
                    Chuyến xe <strong>Đã xử lý dỡ hàng</strong> tại{' '}
                    {currentStopHubName ?? 'kho này'}. Bạn có thể bấm sang{' '}
                    <strong>Bước 2: Xuất hàng mới lên xe</strong> để bốc thêm hàng gửi tiếp.
                  </span>
                ) : mode === 'OUTBOUND' ? (
                  <span>Chuyến xe xuất kho tại trạm này.</span>
                ) : !isTransferTrip || isTripOriginHere ? (
                  <span>Chuyến xe tạo mới tại trạm này.</span>
                ) : (
                  <span>Chuyến xe đã chốt sổ cái tồn kho nhập tại kho này.</span>
                )}
              </div>
            )}

          {isManifestError && (
            <div className='text-[10px] text-rose-600 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded px-2 py-1'>
              {formatApiError(manifestError, 'Không thể tải bảng kê chuyến xe.')}
            </div>
          )}

          {/* Route stops: per-hub processing status */}
          {manifest && manifest.stops.some((s) => s.hubLevel === 1) && (
            <div className='flex flex-wrap items-center gap-1 text-[10px]'>
              <span className='font-semibold text-slate-600 dark:text-slate-300'>Lộ trình xe:</span>
              {manifest.stops
                .filter((s) => s.hubLevel === 1)
                .map((s, idx) => {
                  const isSelectedStop = s.hubId === (selectedAdminHubId ?? manifest.currentHubId);
                  return (
                    <React.Fragment key={s.hubId}>
                      {idx > 0 && <IconChevronRight className='h-3 w-3 text-slate-400' />}
                      <button
                        type='button'
                        disabled={!isAdmin}
                        onClick={() => {
                          if (isAdmin) {
                            setSelectedAdminHubId(s.hubId);
                          }
                        }}
                        title={
                          isAdmin
                            ? `Nhấp để chuyển sang xem / kiểm đếm tại trạm ${s.hubName}`
                            : s.hubName
                        }
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 transition-colors ${
                          isSelectedStop
                            ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40 font-bold text-blue-950 dark:text-blue-200'
                            : 'border-slate-200 bg-white dark:bg-slate-900 dark:border-slate-700'
                        } ${isAdmin ? 'cursor-pointer hover:border-blue-300' : 'cursor-default'}`}
                      >
                        <span>{s.hubName}</span>
                        <TripStopStatusBadge status={s.status} className='h-3.5 px-1 text-[9px]' />
                      </button>
                    </React.Fragment>
                  );
                })}
            </div>
          )}

          {/* Top Card: Vehicle Information */}
          <Card className='bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs py-0 rounded-md'>
            <CardContent className='p-1 grid grid-cols-1 md:grid-cols-3 gap-2'>
              {/* 1. Ngày nhận / xuất */}
              <div>
                <label className='text-[10px] font-bold block mb-0.5 text-slate-700 dark:text-slate-300'>
                  1. {mode === 'OUTBOUND' || currentStep === 2 ? 'Ngày xuất kho' : 'Ngày nhập kho'}
                </label>
                {effectiveReadOnly ? (
                  <div className='h-7 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-between text-xs'>
                    <span className='font-bold text-slate-800 dark:text-slate-200'>
                      {receiveDate || '—'}
                    </span>
                    <IconLock className='h-3 w-3 text-slate-400' />
                  </div>
                ) : (
                  <div className='relative'>
                    <IconCalendar className='absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400' />
                    <Input
                      type='date'
                      value={receiveDate}
                      onChange={(e) => setReceiveDate(e.target.value)}
                      disabled={isHubAccountLocked}
                      className='h-7 pl-8 text-xs font-medium border-slate-300 bg-slate-50 dark:bg-slate-800'
                    />
                  </div>
                )}
              </div>

              {/* 2. Biển số xe */}
              <div>
                <label className='text-[10px] font-bold block mb-0.5 text-slate-700 dark:text-slate-300'>
                  2. Biển số xe
                </label>
                {effectiveReadOnly ? (
                  <div className='h-7 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-between text-xs'>
                    <span className='font-mono font-bold text-slate-900 dark:text-white uppercase'>
                      {licensePlate || 'CHƯA GÁN XE'}
                    </span>
                    <IconLock className='h-3 w-3 text-slate-400' />
                  </div>
                ) : (
                  <div className='relative'>
                    <IconTruck className='absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400' />
                    <Input
                      value={licensePlate}
                      onChange={(e) => setLicensePlate(e.target.value)}
                      placeholder='VD: 29C-123.45'
                      disabled={isHubAccountLocked}
                      className='h-7 pl-8 text-xs font-bold uppercase border-slate-300 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white'
                    />
                  </div>
                )}
              </div>

              {/* 3. Tài xế */}
              <div>
                <label className='text-[10px] font-bold text-slate-700 dark:text-slate-300 block mb-0.5'>
                  3. Tài xế phụ trách
                </label>
                {effectiveReadOnly ? (
                  <div className='h-7 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-between text-xs'>
                    <span className='font-medium text-slate-800 dark:text-slate-200'>
                      {driverName || 'Chưa gán tài xế'}
                    </span>
                    <IconLock className='h-3 w-3 text-slate-400' />
                  </div>
                ) : (
                  <div className='relative'>
                    <IconUser className='absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400' />
                    <Input
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder='VD: Nguyễn Văn A'
                      disabled={isHubAccountLocked}
                      className='h-7 pl-8 text-xs font-medium border-slate-300 bg-slate-50 dark:bg-slate-800'
                    />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* MAIN WORKFLOW AREA */}
          {currentStep === 1 ? (
            /* BƯỚC 1: NHẬP HÀNG & DỠ KHO */
            <Card className='bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs py-0 rounded-md'>
              <CardContent className='p-1 space-y-1.5'>
                <div className='flex items-center justify-between pb-1 border-b border-slate-100 dark:border-slate-800'>
                  <span className='text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5'>
                    <IconBuildingWarehouse className='h-3.5 w-3.5 text-blue-600' />
                    <span>
                      {isTallyMode
                        ? `Kiểm đếm dỡ hàng tại ${currentStopHubName ?? 'kho này'}`
                        : `${rows.length ?? 0} dòng hàng`}
                    </span>
                  </span>

                  <div className='flex items-center gap-2'>
                    {isTallyMode && (
                      <span className='text-[11px] text-gray-500'>
                        {manifest?.lines.length ?? 0} dòng hàng
                      </span>
                    )}
                    {/* Nút duy nhất bốc thêm đơn dọc đường về Hub */}
                    {!effectiveReadOnly &&
                      !isMobile &&
                      mode === 'INBOUND' &&
                      isTransferTrip &&
                      !isTripOriginHere &&
                      isManifestTripCode(tripGroup?.tripCode) &&
                      !isHubAccountLocked && (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => {
                            setAppendModalMode('ROADSIDE_INBOUND');
                            setIsAppendModalOpen(true);
                          }}
                          className='hidden sm:inline-flex h-6 px-2 text-[10px] text-blue-700 border-blue-300 hover:bg-blue-50 dark:text-blue-300 dark:border-blue-700 dark:hover:bg-blue-950 font-bold'
                          title='Tài xế bốc thêm hàng ngoài đường chở về dỡ tại kho hiện tại'
                        >
                          {isAdmin && isCurrentHubCompleted && (
                            <Badge
                              variant='outline'
                              className='text-[9px] mr-1 bg-amber-100 text-amber-900 border-amber-300 px-1 py-0 h-3.5'
                            >
                              Admin
                            </Badge>
                          )}
                          <IconPlus className='h-3 w-3 mr-1' /> Bốc thêm đơn dọc đường về Hub
                        </Button>
                      )}
                  </div>
                </div>

                {isOpen &&
                  !effectiveReadOnly &&
                  mode === 'INBOUND' &&
                  inboundBreakdown.unloadOrdersCount > 0 && (
                    <div className='flex flex-wrap items-center gap-1.5 px-2 py-1 bg-slate-50 dark:bg-slate-800/60 rounded-md border border-slate-200 dark:border-slate-700 text-[10px]'>
                      <div className='flex items-center gap-1 font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-100/70 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-300 dark:border-emerald-800'>
                        <span>Dỡ tại kho này:</span>
                        <span>
                          {inboundBreakdown.unloadOrdersCount} đơn ({inboundBreakdown.unloadQty}{' '}
                          kiện)
                        </span>
                      </div>
                      {/* Temporarily hide the stay-on-vehicle summary.
                      {inboundBreakdown.stayOrdersCount > 0 && (
                        <div className='flex items-center gap-1 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700'>
                          <span className='font-bold text-amber-700 dark:text-amber-400'>
                            Tiếp tục trên xe:
                          </span>
                          <span>
                            {inboundBreakdown.stayOrdersCount} đơn ({inboundBreakdown.stayQty} kiện
                            {inboundBreakdown.stayDetailsText
                              ? `: ${inboundBreakdown.stayDetailsText}`
                              : ''}
                            )
                          </span>
                        </div>
                      )} */}
                    </div>
                  )}

                {manifestPending ? (
                  <div className='py-3 text-center text-xs text-slate-400 flex items-center justify-center gap-1.5'>
                    <IconLoader2 className='h-4 w-4 animate-spin' /> Đang tải bảng kê chuyến xe...
                  </div>
                ) : isTallyMode && manifest ? (
                  <div className='space-y-1.5'>
                    <WarehouseTripTallyTable
                      lines={manifest.lines}
                      state={tally}
                      onChange={setTally}
                      hideOtherHubs={hideOtherHubs}
                      onHideOtherHubsChange={setHideOtherHubs}
                      readOnly={effectiveReadOnly}
                      currentHubName={currentStopHubName}
                      onPrintLabel={handlePrintLabelForOrder}
                    />
                  </div>
                ) : effectiveReadOnly ? (
                  <div className='border border-slate-200 dark:border-slate-700 rounded-lg overflow-x-auto'>
                    <table className='w-full text-[10px] text-left'>
                      <thead className='bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700'>
                        <tr>
                          <th className='py-1 px-1 w-9 min-w-9 max-w-9 text-center sticky left-0 z-20 bg-slate-100 dark:bg-slate-800'>
                            STT
                          </th>
                          <th className='py-1 px-1.5 min-w-27.5 whitespace-nowrap sticky left-[35px] z-20 bg-slate-100 dark:bg-slate-800 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700'>
                            MÃ VẬN ĐƠN
                          </th>
                          {mode === 'OUTBOUND' ? (
                            <th className='py-1 px-1.5 min-w-35 hidden md:table-cell'>
                              BIỂN SỐ XE NHẬP DỰ KIẾN
                            </th>
                          ) : (
                            <th className='py-1 px-1.5 min-w-32.5'>ĐIỂM BỐC HÀNG</th>
                          )}
                          <th className='py-1 px-1.5 min-w-35'>TÊN HÀNG HÓA</th>
                          <th className='py-1 px-1.5 text-right w-[65px]'>SỐ KIỆN</th>
                          <th className='py-1 px-1.5 text-right w-[65px]'>SỐ KG</th>
                          <th className='py-1 px-1.5 text-right w-[65px]'>SỐ M³</th>
                          <th className='py-1 px-1.5 min-w-37.5'>ĐỊA CHỈ GIAO</th>
                          <th className='py-1 px-1.5 w-22.5'>TỈNH / TP</th>
                          <th className='py-1 px-1.5 w-[85px] text-center'>CHỨNG TỪ</th>
                          <th className='py-1 px-1.5 min-w-27.5'>GHI CHÚ</th>
                          <th className='py-1 px-1.5 w-20 text-center'>THAO TÁC</th>
                        </tr>
                      </thead>
                      <tbody className='divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900'>
                        {rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={12}
                              className='py-8 text-center text-xs text-slate-400 italic bg-white dark:bg-slate-900'
                            >
                              Chuyến xe không có dòng hàng nào (toàn bộ đơn hàng đã bị xóa hoặc chưa
                              được gán).
                            </td>
                          </tr>
                        ) : (
                          rows.map((r, i) => (
                            <tr
                              key={r.id || i}
                              className='hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            >
                              <td className='py-1 px-1 w-9 min-w-9 max-w-9 text-center font-bold text-slate-500 sticky left-0 z-10 bg-white dark:bg-slate-900'>
                                {String(i + 1).padStart(2, '0')}
                              </td>
                              <td className='py-1 px-1.5 min-w-27.5 whitespace-nowrap font-mono font-bold text-blue-700 dark:text-blue-300 sticky left-[35px] z-10 bg-white dark:bg-slate-900 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700'>
                                {r.orderCode}
                              </td>
                              {mode === 'OUTBOUND' ? (
                                <td className='py-1 px-1.5 font-mono font-semibold text-slate-800 dark:text-slate-200 hidden md:table-cell'>
                                  {r.expectedInboundLicensePlate ? (
                                    <span className='inline-flex items-center gap-1 text-blue-700 dark:text-blue-300 uppercase'>
                                      <IconTruck className='h-3 w-3 text-blue-600 shrink-0' />
                                      {r.expectedInboundLicensePlate}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              ) : (
                                <td className='py-1 px-1.5 text-slate-700 dark:text-slate-300'>
                                  {r.pickupAddress || '—'}
                                </td>
                              )}
                              <td className='py-1 px-1.5 font-medium text-slate-900 dark:text-white'>
                                {r.goodsDescription || '—'}
                              </td>
                              <td className='py-1 px-1.5 text-right font-bold text-slate-800 dark:text-slate-200'>
                                {r.quantityAllocated ?? r.totalQuantity}
                              </td>
                              <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                                {formatWeight(r.weightAllocated ?? r.totalWeight)}
                              </td>
                              <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                                {formatVolume(r.volumeAllocated ?? r.totalVolume)}
                              </td>
                              <td className='py-1 px-1.5 text-slate-700 dark:text-slate-300'>
                                {mode === 'INBOUND' ? (
                                  <div className='space-y-0.5'>
                                    {/* Temporarily hide the unload badge.
                                    {r.isForCurrentHub !== false &&
                                      r.deliveryMode !== 'DIRECT_CUSTOMER' && (
                                        <div className='flex items-center gap-1'>
                                          <Badge className='text-[9px] px-1 py-0 h-4 bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800 font-semibold'>
                                            Dỡ kho {currentStopHubName ?? 'này'} (Luân chuyển)
                                          </Badge>
                                        </div>
                                      )} */}
                                    {/* Temporarily hide the stay-on-vehicle badge.
                                    {(r.isForCurrentHub === false || r.deliveryMode === 'DIRECT_CUSTOMER') && (
                                      <div className='flex items-center gap-1'>
                                        <Badge
                                          variant='outline'
                                          className='text-[9px] px-1 py-0 h-4 bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 font-medium'
                                        >
                                          Lưu xe (Không dỡ)
                                        </Badge>
                                      </div>
                                    )} */}
                                    <div className='text-[10px] text-slate-600 dark:text-slate-400 leading-tight'>
                                      {r.originalDeliveryAddress || r.deliveryAddress || '—'}
                                    </div>
                                  </div>
                                ) : (
                                  r.deliveryAddress || '—'
                                )}
                              </td>
                              <td className='py-1 px-1.5 text-slate-600 dark:text-slate-400'>
                                {r.province || '—'}
                              </td>
                              <td className='py-1 px-1.5 text-center'>
                                <Badge variant='outline' className='text-[9px] px-1 py-0 h-4'>
                                  {r.accompanyingDocs || 'Không có'}
                                </Badge>
                              </td>
                              <td className='py-1 px-1.5 text-slate-500 text-[10px]'>
                                {r.notes || '—'}
                              </td>
                              <td className='py-1 px-1.5 text-center'>
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={() => handlePrintLabelForOrder(r)}
                                  className='h-6 text-[10px] text-blue-600 border-blue-200 hover:bg-blue-50 dark:border-blue-800 px-1.5 font-semibold'
                                  title='In tem nhận diện hàng hóa A4'
                                >
                                  <IconPrinter className='h-3 w-3 mr-1' /> In tem
                                </Button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <WarehouseEditableGrid
                    rows={rows}
                    onChange={setRows}
                    isOutboundMode={false}
                    isAdmin={isAdmin}
                    isInboundTripMode={mode === 'INBOUND' && isCurrentHubPending}
                    onInboundSingleOrder={handleInboundSingleOrder}
                    loadingRowIndex={inboundLoadingIndex}
                  />
                )}
              </CardContent>
            </Card>
          ) : (
            /* BƯỚC 2: XUẤT HÀNG MỚI LÊN XE (OUTBOUND STAGE) */
            <Card className='bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs py-0 rounded-md'>
              <CardContent className='p-1 space-y-1.5'>
                <div className='flex items-center justify-between pb-1 border-b border-slate-100 dark:border-slate-800'>
                  <div>
                    <span className='text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5'>
                      <IconTruck className='h-3.5 w-3.5 text-blue-600' />
                      <span>
                        Hàng hóa tiếp tục hành trình trên xe {tripGroup.tripCode} (Xuất từ{' '}
                        {currentStopHubName ?? 'kho này'})
                      </span>
                    </span>
                    <p className='text-[10px] text-slate-500 mt-0.5'>
                      Gồm các kiện hàng trung chuyển từ trạm trước và các kiện hàng mới bốc từ Hub
                      lên xe
                    </p>
                  </div>

                  <div className='flex items-center gap-2'>
                    {/* Nút thêm đơn xuất từ kho lên xe */}
                    {!effectiveReadOnly && !isHubAccountLocked && !isMobile && (
                      <Button
                        type='button'
                        size='sm'
                        onClick={() => setIsSelectStoredModalOpen(true)}
                        className='h-6 px-2 text-[10px] bg-blue-600 hover:bg-blue-700 text-white font-bold'
                        title='Chọn các đơn hàng lưu kho sẵn có để bốc lên xe đi trạm kế tiếp'
                      >
                        {isAdmin && isCurrentHubCompleted && (
                          <Badge
                            variant='outline'
                            className='text-[9px] mr-1 bg-amber-100 text-amber-900 border-amber-300 px-1 py-0 h-3.5'
                          >
                            Admin
                          </Badge>
                        )}
                        <IconPlus className='h-3 w-3 mr-1' /> Thêm đơn xuất từ kho lên xe
                      </Button>
                    )}
                  </div>
                </div>

                {/* Bảng tổng hợp hàng xuất tiếp */}
                <div className='border border-slate-200 dark:border-slate-700 rounded-lg overflow-x-auto'>
                  <table className='w-full text-[10px] text-left'>
                    <thead className='bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700'>
                      <tr>
                        <th className='py-1 px-1 w-9 min-w-9 max-w-9 text-center sticky left-0 z-20 bg-slate-100 dark:bg-slate-800'>
                          STT
                        </th>
                        <th className='py-1 px-1.5 min-w-27.5 whitespace-nowrap sticky left-[35px] z-20 bg-slate-100 dark:bg-slate-800 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700'>
                          MÃ VẬN ĐƠN
                        </th>
                        <th className='py-1 px-1.5 w-27.5'>NGUỒN HÀNG</th>
                        <th className='py-1 px-1.5 min-w-35'>TÊN HÀNG HÓA</th>
                        <th className='py-1 px-1.5 text-right w-[65px]'>SỐ KIỆN</th>
                        <th className='py-1 px-1.5 text-right w-[65px]'>SỐ KG</th>
                        <th className='py-1 px-1.5 text-right w-[65px]'>SỐ M³</th>
                        <th className='py-1 px-1.5 min-w-35'>KHO ĐÍCH / NƠI GIAO</th>
                        <th className='py-1 px-1.5 min-w-30'>GHI CHÚ</th>
                        <th className='py-1 px-1.5 text-center w-17.5'>THAO TÁC</th>
                      </tr>
                    </thead>
                    <tbody className='divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900'>
                      {outboundBreakdown.allOutboundLines.length === 0 ? (
                        <tr>
                          <td colSpan={10} className='py-3 text-center text-slate-400'>
                            Chưa có đơn hàng nào xuất tiếp trên chuyến xe này. Bấm{' '}
                            <strong>"Thêm đơn xuất từ kho lên xe"</strong> để bốc thêm hàng.
                          </td>
                        </tr>
                      ) : (
                        outboundBreakdown.allOutboundLines.map((l: any, i) => {
                          const effectiveCurrentHubId =
                            manifest?.currentHubId || user?.hubId || user?.hub?.id || 2;
                          const isNewlyLoadedHere = l.originHubId === effectiveCurrentHubId;
                          const stickyBg = isNewlyLoadedHere
                            ? 'bg-blue-50 dark:bg-blue-950'
                            : 'bg-white dark:bg-slate-900';
                          return (
                            <tr
                              key={l.id || i}
                              className={
                                isNewlyLoadedHere
                                  ? 'bg-blue-50/40 dark:bg-blue-950/20 hover:bg-blue-50 dark:hover:bg-blue-950/40'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              }
                            >
                              <td
                                className={`py-1 px-1 w-9 min-w-9 max-w-9 text-center font-bold text-slate-500 sticky left-0 z-10 ${stickyBg}`}
                              >
                                {String(i + 1).padStart(2, '0')}
                              </td>
                              <td
                                className={`py-1 px-1.5 min-w-27.5 whitespace-nowrap font-mono font-bold text-blue-700 dark:text-blue-300 sticky left-[35px] z-10 ${stickyBg} shadow-[2px_0_5px_-2px_rgba(0,0,0,0.15)] border-r border-slate-200 dark:border-slate-700`}
                              >
                                {l.orderCode}
                              </td>
                              <td className='py-1 px-1.5'>
                                {isNewlyLoadedHere ? (
                                  <Badge className='bg-emerald-600 text-white text-[9px] px-1 py-0 h-4'>
                                    Bốc từ kho này
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant='outline'
                                    className='bg-slate-100 text-slate-700 border-slate-300 text-[9px] px-1 py-0 h-4'
                                  >
                                    Trung chuyển đi tiếp
                                  </Badge>
                                )}
                              </td>
                              <td className='py-1 px-1.5 font-medium text-slate-900 dark:text-white'>
                                {l.goodsDescription || '—'}
                              </td>
                              <td className='py-1 px-1.5 text-right font-bold text-slate-800 dark:text-slate-200'>
                                {l.inTransitQuantity || l.expectedQuantity || l.totalQuantity || 1}
                              </td>
                              <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                                {formatWeight(l.totalWeight || l.weightAllocated)}
                              </td>
                              <td className='py-1 px-1.5 text-right text-slate-700 dark:text-slate-300'>
                                {formatVolume(l.totalVolume || l.volumeAllocated)}
                              </td>
                              <td className='py-1 px-1.5 text-slate-700 dark:text-slate-300 font-semibold min-w-50'>
                                {isNewlyLoadedHere
                                  ? (() => {
                                      const effectiveMode =
                                        l.deliveryMode ||
                                        (l.destinationHubEntity?.level === 2 ||
                                        l.destinationHubEntity?.code?.startsWith('XB-') ||
                                        l.destinationHubEntity?.code?.startsWith('HUB-BO-') ||
                                        (l.destinationHub &&
                                          (l.destinationHub.toLowerCase().includes('xe bo') ||
                                            l.destinationHub.toLowerCase().includes('hub-bo')))
                                          ? 'XE_BO'
                                          : l.destinationHubId ||
                                              l.destinationHubEntity?.level === 1
                                            ? 'HUB_L1'
                                            : 'DIRECT_CUSTOMER');

                                      if (effectiveMode === 'HUB_L1' || effectiveMode === 'XE_BO') {
                                        const { hub, isXeBo } = resolveHubOption(
                                          l.destinationHubEntity || l.destinationHub,
                                          l.destinationHubId,
                                          l.deliveryAddress || l.destinationHub,
                                          level1Hubs,
                                          level2XeBoHubs,
                                          effectiveMode
                                        );

                                        return (
                                          <DestinationHubInfoCard
                                            hub={hub}
                                            isXeBo={isXeBo}
                                            disabled={
                                              isHubAccountLocked ||
                                              !canEditOrderInfo ||
                                              isMobile ||
                                              effectiveReadOnly
                                            }
                                            onResetToOriginal={() => handleDirectReset(l)}
                                            onChangeDestination={() =>
                                              setSelectedOrderForDestModal(l)
                                            }
                                          />
                                        );
                                      }

                                      // DIRECT_CUSTOMER
                                      if (
                                        isHubAccountLocked ||
                                        !canEditOrderInfo ||
                                        isMobile ||
                                        effectiveReadOnly
                                      ) {
                                        return (
                                          <div className='text-[10px] py-0.5 space-y-0.5'>
                                            <Badge
                                              variant='outline'
                                              className='text-slate-600 text-[9px] px-1 py-0 h-4'
                                            >
                                              Giao khách
                                            </Badge>
                                            <div
                                              className='font-semibold text-slate-800 dark:text-slate-200 truncate'
                                              title={
                                                l.deliveryAddress ||
                                                l.originalDeliveryAddress ||
                                                'Chưa xác định'
                                              }
                                            >
                                              {l.deliveryAddress ||
                                                l.originalDeliveryAddress ||
                                                'Chưa xác định'}
                                            </div>
                                          </div>
                                        );
                                      }

                                      return (
                                        <div className='space-y-1 text-[10px]'>
                                          <div
                                            className='text-slate-800 dark:text-slate-200 font-semibold truncate'
                                            title={
                                              l.deliveryAddress ||
                                              l.originalDeliveryAddress ||
                                              'Chưa xác định'
                                            }
                                          >
                                            {l.deliveryAddress ||
                                              l.originalDeliveryAddress ||
                                              'Chưa xác định'}
                                          </div>
                                          <button
                                            type='button'
                                            onClick={() => setSelectedOrderForDestModal(l)}
                                            className='w-full h-6 px-1.5 rounded text-[10px] font-semibold text-[#0F3D62] dark:text-blue-300 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1 transition-colors cursor-pointer'
                                          >
                                            <IconMapPin className='h-3 w-3 text-blue-600 shrink-0' />
                                            <span className='truncate'>
                                              Thay đổi địa chỉ (Điều chuyển)
                                            </span>
                                          </button>
                                        </div>
                                      );
                                    })()
                                  : (() => {
                                      const isTransitHub =
                                        l.destinationHubEntity?.level === 1 ||
                                        l.destinationHubEntity?.level === 2 ||
                                        (l.destinationHubId !== undefined &&
                                          l.destinationHubId !== null &&
                                          Number(l.destinationHubId) > 0);

                                      if (isTransitHub) {
                                        const { hub, isXeBo } = resolveHubOption(
                                          l.destinationHubEntity || l.destinationHub,
                                          l.destinationHubId,
                                          l.deliveryAddress || l.destinationHub,
                                          level1Hubs,
                                          level2XeBoHubs,
                                          l.deliveryMode
                                        );
                                        return (
                                          <DestinationHubInfoCard
                                            hub={hub}
                                            isXeBo={isXeBo}
                                            disabled={true}
                                          />
                                        );
                                      }

                                      return (
                                        <span className='text-[10px]'>
                                          {l.destinationHub || l.deliveryAddress || 'Chưa xác định'}
                                        </span>
                                      );
                                    })()}
                              </td>
                              <td className='py-1 px-1.5 text-slate-500 text-[10px]'>
                                {l.notes || '—'}
                              </td>
                              <td className='py-1 px-1.5 text-center'>
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={() => handlePrintLabelForOrder(l)}
                                  className='h-6 text-[10px] text-blue-600 border-blue-200 hover:bg-blue-50 dark:border-blue-800 px-1.5 font-semibold'
                                  title='In tem nhận diện hàng hóa A4'
                                >
                                  <IconPrinter className='h-3 w-3 mr-1' /> In tem
                                </Button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Footer Actions */}
        <div className='sticky bottom-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0'>
          {/* Summary Metric */}
          {currentStep === 1 ? (
            isTallyMode ? (
              <div className='flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300'>
                <span>
                  Dỡ tại kho:{' '}
                  <strong className='text-slate-900 dark:text-white'>
                    {tallySummary.selected}
                  </strong>{' '}
                  / {manifest?.lines.length ?? 0} dòng
                </span>
                <span>&bull;</span>
                <span>
                  Thực nhận:{' '}
                  <strong className='text-blue-600 font-bold'>{tallySummary.actual}</strong> kiện
                </span>
                {tallySummary.discrepancyLines > 0 && (
                  <>
                    <span>&bull;</span>
                    <span className='text-rose-600'>
                      {tallySummary.discrepancyLines} dòng chênh lệch
                    </span>
                  </>
                )}
              </div>
            ) : (
              <div className='flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300'>
                <span>
                  Tổng số đơn:{' '}
                  <strong className='text-slate-900 dark:text-white'>
                    {rows.filter((r) => Boolean(r && (r.orderCode?.trim() || r.id))).length}
                  </strong>
                </span>
                <span>&bull;</span>
                <span>
                  Tổng kiện: <strong className='text-blue-600 font-bold'>{totals.totalQty}</strong>{' '}
                  kiện
                </span>
                <span>&bull;</span>
                <span>
                  Tổng tải:{' '}
                  <strong className='text-slate-800 dark:text-slate-200'>
                    {formatWeight(totals.totalWeight)}
                  </strong>{' '}
                  kg
                </span>
              </div>
            )
          ) : (
            <div className='flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300'>
              <span>
                Tổng đơn đi tiếp:{' '}
                <strong className='text-slate-900 dark:text-white'>
                  {outboundBreakdown.allOutboundLines.length}
                </strong>
              </span>
              <span>&bull;</span>
              <span>
                Xuất mới từ kho:{' '}
                <strong className='text-blue-600 font-bold'>
                  {outboundBreakdown.hubOutboundLines.length}
                </strong>{' '}
                đơn
              </span>
              <span>&bull;</span>
              <span>
                Trung chuyển tiếp:{' '}
                <strong className='text-slate-700 dark:text-slate-300'>
                  {outboundBreakdown.transitLines.length}
                </strong>{' '}
                đơn
              </span>
            </div>
          )}

          {/* Action Buttons */}
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={onClose}
              disabled={isSaving || isConfirming || isRollingBack}
              className='h-7 text-xs font-semibold border-slate-300'
            >
              Đóng
            </Button>

            {/* Rollback action for Admin when trip is completed (accessible in both view and edit modes) */}
            {isAdmin &&
              (isCurrentHubCompleted ||
                [
                  'COMPLETED',
                  'INBOUND',
                  'STORED',
                  'DISPATCHED',
                  'OUT_FOR_DELIVERY',
                  'DELIVERED'
                ].includes(tripGroup.status?.toUpperCase())) &&
              !isReopenedByAdmin && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => setIsRollbackConfirmOpen(true)}
                  className='h-7 text-xs font-semibold text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800'
                  title='Mở lại chuyến xe đã xử lý về trạng thái Chờ xử lý để chỉnh sửa thông tin (Rollback tồn kho)'
                >
                  <IconRotate className='mr-1 h-3.5 w-3.5' /> Mở lại chuyến xe (Rollback)
                </Button>
              )}

            {effectiveReadOnly ? (
              <>
                {isTransferTrip &&
                  (currentStep === 1 ? (
                    <Button
                      type='button'
                      size='sm'
                      onClick={() => setCurrentStep(2)}
                      className='h-7 bg-blue-600 hover:bg-blue-700 text-white px-2.5 font-bold shadow-xs text-xs'
                    >
                      <IconArrowRight className='mr-1 h-3.5 w-3.5' /> Xem hàng xuất tiếp trên xe
                    </Button>
                  ) : (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => setCurrentStep(1)}
                      className='h-7 text-xs font-semibold border-slate-300'
                    >
                      <IconArrowLeft className='mr-1 h-3.5 w-3.5' /> Quay lại Bước 1
                    </Button>
                  ))}
              </>
            ) : currentStep === 1 ? (
              <>
                {!effectiveReadOnly && !manifestPending && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={handleSaveDraft}
                    disabled={isSaving || isConfirming || rows.length === 0}
                    className='h-7 text-xs font-semibold border-slate-300 dark:border-slate-700 text-slate-700 hover:text-blue-700'
                    title='Lưu nháp các thông tin thay đổi của chuyến xe chờ xử lý'
                  >
                    {isSaving ? (
                      <>
                        <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang lưu nháp...
                      </>
                    ) : (
                      <>
                        <IconDeviceFloppy className='mr-1 h-3.5 w-3.5 text-blue-600' /> Lưu nháp
                      </>
                    )}
                  </Button>
                )}

                {!effectiveReadOnly && !manifestPending && isTallyMode && (
                  <Button
                    type='button'
                    onClick={handleConfirmTally}
                    disabled={isConfirming || tallySummary.selected === 0}
                    className='h-7 bg-[#0F3D62] hover:bg-[#0c314f] text-white px-2.5 font-bold shadow-xs text-xs'
                    title='Xác nhận nhập kho các dòng hàng đã chọn dỡ tại kho này'
                  >
                    {isConfirming ? (
                      <>
                        <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang nhập kho...
                      </>
                    ) : (
                      <>
                        <IconCircleCheck className='mr-1 h-3.5 w-3.5 text-emerald-400' /> Xác nhận
                        nhập kho ({tallySummary.selected} dòng)
                      </>
                    )}
                  </Button>
                )}

                {!effectiveReadOnly &&
                  !manifestPending &&
                  mode === 'INBOUND' &&
                  (toTripStopStatus(tripGroup?.status) === 'PENDING' ||
                    toTripStopStatus(manifest?.currentHubStatus) === 'PENDING') &&
                  inboundBreakdown.unloadOrdersCount === 0 && (
                    <Button
                      type='button'
                      onClick={handleSkipAndFinish}
                      disabled={isSaving || isConfirming}
                      variant='outline'
                      size='sm'
                      className='h-7 text-xs font-semibold border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950/40'
                      title='Hoàn tất điểm dừng hiện tại; không tạo phiếu nhập kho vì không có hàng cần dỡ'
                    >
                      {isConfirming ? (
                        <>
                          <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang xác nhận...
                        </>
                      ) : (
                        <>
                          <IconArrowRight className='mr-1 h-3.5 w-3.5' /> Xác nhận xe tiếp tục (0
                          đơn dỡ)
                        </>
                      )}
                    </Button>
                  )}

                {!effectiveReadOnly && !manifestPending && !isTallyMode && (
                  <>
                    <Button
                      type='button'
                      onClick={handleConfirmInbound}
                      disabled={isSaving || isConfirming || confirmableInboundRows.length === 0}
                      className={cn(
                        'h-7 text-white px-2.5 font-bold shadow-xs text-xs',
                        isCurrentHubCompleted && isAdmin
                          ? 'bg-blue-600 hover:bg-blue-700'
                          : 'bg-[#0F3D62] hover:bg-[#0c314f]'
                      )}
                    >
                      {isConfirming ? (
                        <>
                          <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang xử lý...
                        </>
                      ) : isCurrentHubCompleted && isAdmin ? (
                        <>
                          <IconDeviceFloppy className='mr-1 h-3.5 w-3.5 text-white' /> Lưu thay đổi
                          (Admin)
                        </>
                      ) : (
                        <>
                          <IconCircleCheck className='mr-1 h-3.5 w-3.5 text-emerald-400' /> Xác nhận
                          nhập kho ({confirmableInboundRows.length} dòng)
                        </>
                      )}
                    </Button>
                  </>
                )}

                {/* Primary forward transition to Step 2 (Chỉ dành cho chuyến xe luân chuyển liên Hub) */}
                {isTransferTrip && (
                  <>
                    <Button
                      type='button'
                      onClick={() => setCurrentStep(2)}
                      className='h-7 bg-blue-600 hover:bg-blue-700 text-white px-2.5 font-bold shadow-xs text-xs'
                    >
                      <IconArrowRight className='mr-1 h-3.5 w-3.5' />{' '}
                      {isHubAccountLocked
                        ? 'Xem hàng xuất tiếp trên xe'
                        : 'Tiếp theo: Xuất hàng mới vào trip'}
                    </Button>

                    {/* Skip option */}
                    {!isHubAccountLocked && (
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={handleSkipAndFinish}
                        className='h-7 text-xs font-semibold border-slate-300 text-slate-600 hover:text-slate-900'
                        title='Hoàn tất trạm và cho xe tiếp tục hành trình mà không xuất thêm hàng'
                      >
                        Bỏ qua xuất mới & Hoàn tất
                      </Button>
                    )}
                  </>
                )}
              </>
            ) : (
              /* STEP 2 ACTIONS */
              <>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => setCurrentStep(1)}
                  className='h-7 text-xs font-semibold border-slate-300'
                >
                  <IconArrowLeft className='mr-1 h-3.5 w-3.5' /> Quay lại Bước 1
                </Button>

                {isHubAccountLocked ? (
                  <>
                    {isAdmin &&
                      (isCurrentHubCompleted ||
                        [
                          'COMPLETED',
                          'INBOUND',
                          'STORED',
                          'DISPATCHED',
                          'OUT_FOR_DELIVERY',
                          'DELIVERED'
                        ].includes(tripGroup.status?.toUpperCase())) &&
                      !isReopenedByAdmin && (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => setIsRollbackConfirmOpen(true)}
                          className='h-7 text-xs font-semibold text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800'
                          title='Mở lại chuyến xe đã xử lý về trạng thái Chờ xử lý để chỉnh sửa thông tin (Rollback tồn kho)'
                        >
                          <IconRotate className='mr-1 h-3.5 w-3.5' /> Mở lại chuyến xe (Rollback)
                        </Button>
                      )}
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={onClose}
                      className='h-7 text-xs font-semibold border-slate-300'
                    >
                      Đóng
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      onClick={handleSkipOutboundAndFinish}
                      className='h-7 text-xs text-slate-600 hover:text-slate-900'
                    >
                      Bỏ qua bước này (Không xuất thêm)
                    </Button>

                    <Button
                      type='button'
                      onClick={handleConfirmOutboundStep}
                      className='h-7 bg-[#0F3D62] hover:bg-[#0c314f] text-white px-2.5 font-bold shadow-xs text-xs'
                    >
                      <IconDeviceFloppy className='mr-1 h-3.5 w-3.5 text-blue-400' /> Xác nhận xuất
                      hàng lên trip
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Append Order Modal (Roadside Inbound) */}
        {isAppendModalOpen && tripGroup && (
          <WarehouseAppendOrderModal
            isOpen={isAppendModalOpen}
            onClose={() => setIsAppendModalOpen(false)}
            tripCode={tripGroup.tripCode}
            licensePlate={licensePlate || tripGroup.licensePlate}
            mode={appendModalMode}
            disabled={isHubAccountLocked}
            downstreamHubs={manifest?.stops.map((s) => ({
              id: s.hubId,
              name: s.hubName
            }))}
            onSuccess={() => {
              queryClient.invalidateQueries({
                queryKey: tripManifestKeys.all
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'inbound-trips']
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'available-outbound-orders']
              });
              onSuccess?.();
            }}
          />
        )}

        {/* Select Stored Orders Modal (Outbound from Warehouse) */}
        {isSelectStoredModalOpen && tripGroup && (
          <WarehouseSelectStoredOrdersModal
            isOpen={isSelectStoredModalOpen}
            onClose={() => setIsSelectStoredModalOpen(false)}
            tripCode={tripGroup.tripCode}
            licensePlate={licensePlate || tripGroup.licensePlate}
            hubId={manifest?.currentHubId || user?.hubId || user?.hub?.id}
            disabled={isHubAccountLocked}
            downstreamHubs={manifest?.stops.map((s) => ({
              id: s.hubId,
              name: s.hubName
            }))}
            onSuccess={() => {
              queryClient.invalidateQueries({
                queryKey: tripManifestKeys.all
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'inbound-trips']
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'available-outbound-orders']
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'orders']
              });
              queryClient.invalidateQueries({
                queryKey: ['warehouse', 'kpi']
              });
              onSuccess?.();
            }}
          />
        )}

        {/* Pallet Label A4 Modal for Identification Stamp */}
        <PalletLabelA4Modal
          isOpen={Boolean(selectedLabelData)}
          onClose={() => setSelectedLabelData(null)}
          data={selectedLabelData}
        />

        {/* Destination Selection Modal for Newly Loaded Orders */}
        <WarehouseDestinationModal
          isOpen={!!selectedOrderForDestModal}
          onClose={() => setSelectedOrderForDestModal(null)}
          disabled={!canEditOrderInfo}
          onSelect={handleSelectDestination}
          onResetToOriginal={handleResetToOriginal}
          selectedHubId={selectedOrderForDestModal?.destinationHubId}
          orderCode={selectedOrderForDestModal?.orderCode}
          originalAddress={
            selectedOrderForDestModal?.originalDeliveryAddress ||
            selectedOrderForDestModal?.deliveryAddress
          }
          currentAddress={
            selectedOrderForDestModal?.destinationHub || selectedOrderForDestModal?.deliveryAddress
          }
          level1Hubs={level1Hubs}
          level2XeBoHubs={level2XeBoHubs}
        />

        {/* Admin Trip Rollback Confirmation Dialog */}
        {isRollbackConfirmOpen && (
          <Dialog open={isRollbackConfirmOpen} onOpenChange={setIsRollbackConfirmOpen}>
            <DialogContent className='sm:max-w-md p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800'>
              <div className='p-2 space-y-2'>
                <div className='flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-sm'>
                  <IconAlertTriangle className='h-5 w-5 shrink-0' />
                  <span>Xác nhận mở lại chuyến xe {tripGroup.tripCode}</span>
                </div>
                <p className='text-xs text-slate-600 dark:text-slate-300 leading-relaxed'>
                  Hành vi này dành riêng cho <strong>Quản trị viên (Admin)</strong>. Toàn bộ số
                  lượng tồn kho đã nhập/xuất của chuyến xe này sẽ được{' '}
                  <strong>hoàn tác (rollback)</strong> và các đơn hàng sẽ quay lại trạng thái Chờ xử
                  lý.
                </p>
                <div>
                  <label className='text-[10px] font-bold block mb-1 text-slate-700 dark:text-slate-300'>
                    Lý do mở lại chuyến xe (tùy chọn):
                  </label>
                  <Input
                    value={rollbackReason}
                    onChange={(e) => setRollbackReason(e.target.value)}
                    placeholder='VD: Nhập nhầm biển số xe, sửa số lượng kiện...'
                    className='h-7 text-xs border-slate-300 dark:border-slate-700'
                  />
                </div>
                <div className='flex justify-end gap-1.5 pt-1 border-t'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => setIsRollbackConfirmOpen(false)}
                    disabled={isRollingBack}
                    className='h-7 text-xs'
                  >
                    Hủy
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    onClick={handleRollback}
                    disabled={isRollingBack}
                    className='h-7 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold'
                  >
                    {isRollingBack ? (
                      <>
                        <IconLoader2 className='mr-1 h-3.5 w-3.5 animate-spin' /> Đang mở lại...
                      </>
                    ) : (
                      <>
                        <IconRotate className='mr-1 h-3.5 w-3.5' /> Xác nhận Mở lại
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
