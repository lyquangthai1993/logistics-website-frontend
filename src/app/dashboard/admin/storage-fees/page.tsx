'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import PageContainer from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { showApiErrorToast, showErrorToast } from '@/lib/api-error';
import {
  activateStorageFeeHub,
  getActiveHubs,
  getStorageFeeConfiguration,
  saveStorageFeeConfiguration,
  type StorageFeeConfiguration
} from '@/features/warehouse/api/storage-fees';

function todayInVietnam() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

export default function WarehouseStorageFeeSettingsPage() {
  const [hubs, setHubs] = useState<Array<{ id: number; code: string; name: string }>>([]);
  const [hubId, setHubId] = useState('');
  const [configuration, setConfiguration] = useState<StorageFeeConfiguration | null>(null);
  const [fee, setFee] = useState('7000');
  const [freeDays, setFreeDays] = useState('7');
  const [effectiveFrom, setEffectiveFrom] = useState(todayInVietnam);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const configurationRequestId = useRef(0);
  const selectedHubId = useRef(hubId);
  selectedHubId.current = hubId;

  useEffect(() => {
    getActiveHubs()
      .then((rows: any) => {
        const payload = rows?.data ?? rows;
        setHubs(Array.isArray(payload) ? payload : []);
      })
      .catch((error) => showApiErrorToast(error, 'Không thể tải danh sách Hub.'));
  }, []);

  const loadConfiguration = useCallback(async () => {
    const requestId = ++configurationRequestId.current;
    const requestedHubId = hubId;
    if (!hubId) {
      setConfiguration(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await getStorageFeeConfiguration(hubId);
      if (requestId !== configurationRequestId.current || selectedHubId.current !== requestedHubId)
        return;
      setConfiguration(data);
      const active = data.versions.find((version) => version.effectiveFrom <= todayInVietnam());
      setFee(active?.feePerTonDay ?? '7000');
      setFreeDays(String(active?.freeDays ?? 7));
      setEffectiveFrom(todayInVietnam());
    } catch (error) {
      if (requestId !== configurationRequestId.current || selectedHubId.current !== requestedHubId)
        return;
      setConfiguration(null);
      showApiErrorToast(error, 'Không thể tải cấu hình của Hub.');
    } finally {
      if (requestId === configurationRequestId.current && selectedHubId.current === requestedHubId)
        setLoading(false);
    }
  }, [hubId]);

  useEffect(() => {
    void loadConfiguration();
  }, [loadConfiguration]);

  const save = async () => {
    if (!hubId || !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/.test(fee) || !/^\d+$/.test(freeDays)) {
      showErrorToast('Vui lòng kiểm tra đơn giá và số ngày miễn phí.');
      return;
    }
    const targetHubId = hubId;
    setSaving(true);
    try {
      await saveStorageFeeConfiguration(targetHubId, {
        feePerTonDay: fee,
        freeDays: Number(freeDays),
        effectiveFrom
      });
      toast.success('Đã lưu phiên bản cấu hình mới.');
      if (selectedHubId.current === targetHubId) await loadConfiguration();
    } catch (error) {
      showApiErrorToast(error, 'Không thể lưu cấu hình phí.');
    } finally {
      setSaving(false);
    }
  };

  const activate = async () => {
    if (
      !hubId ||
      !window.confirm(
        'Bật theo dõi phí từ hôm nay? Tồn hợp lệ sẽ được ghi nhận làm lô mở đầu; các mã không hợp lệ sẽ được đưa vào danh sách cần đối soát.'
      )
    )
      return;
    const targetHubId = hubId;
    setSaving(true);
    try {
      await activateStorageFeeHub(targetHubId);
      toast.success('Đã bật theo dõi phí và chốt lượng tồn mở đầu.');
      if (selectedHubId.current === targetHubId) await loadConfiguration();
    } catch (error) {
      showApiErrorToast(error, 'Không thể bật theo dõi phí cho Hub.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageContainer
      pageTitle='Cấu hình phí lưu kho'
      pageDescription='Quản lý đơn giá, ngày miễn phí và lịch sử theo từng Hub.'
    >
      <div className='max-w-5xl space-y-2'>
        <section className='rounded-md border bg-card p-2'>
          <label htmlFor='fee-config-hub' className='mb-1 block text-xs font-medium'>
            Hub
          </label>
          <select
            id='fee-config-hub'
            value={hubId}
            onChange={(event) => {
              setConfiguration(null);
              setLoading(Boolean(event.target.value));
              setFee('7000');
              setFreeDays('7');
              setHubId(event.target.value);
            }}
            className='h-8 w-full max-w-md rounded-md border bg-background px-2 text-xs'
          >
            <option value=''>Chọn Hub</option>
            {hubs.map((hub) => (
              <option key={hub.id} value={hub.id}>
                {hub.code} • {hub.name}
              </option>
            ))}
          </select>
        </section>

        {hubId && configuration && (
          <>
            <section className='rounded-md border bg-card p-2'>
              <h2 className='text-sm font-semibold'>Phiên bản đơn giá mới</h2>
              <p className='mt-1 text-xs text-muted-foreground'>
                Phiên bản cũ được giữ nguyên. Ngày hiệu lực không được đặt lùi về trước hôm nay.
              </p>
              <div className='mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3'>
                <div>
                  <label htmlFor='fee-rate' className='mb-1 block text-xs'>
                    Đơn giá (VND/tấn/ngày)
                  </label>
                  <Input
                    id='fee-rate'
                    inputMode='decimal'
                    value={fee}
                    onChange={(event) => setFee(event.target.value)}
                    className='h-8 text-xs'
                  />
                </div>
                <div>
                  <label htmlFor='fee-free-days' className='mb-1 block text-xs'>
                    Số ngày miễn phí
                  </label>
                  <Input
                    id='fee-free-days'
                    type='number'
                    min='0'
                    max='3650'
                    value={freeDays}
                    onChange={(event) => setFreeDays(event.target.value)}
                    className='h-8 text-xs'
                  />
                </div>
                <div>
                  <label htmlFor='fee-effective-date' className='mb-1 block text-xs'>
                    Ngày hiệu lực
                  </label>
                  <Input
                    id='fee-effective-date'
                    type='date'
                    min={todayInVietnam()}
                    value={effectiveFrom}
                    onChange={(event) => setEffectiveFrom(event.target.value)}
                    className='h-8 text-xs'
                  />
                </div>
              </div>
              <div className='mt-2 flex flex-wrap gap-2'>
                <Button size='sm' onClick={save} disabled={saving || loading || !configuration}>
                  Lưu phiên bản
                </Button>
                {!configuration.activated && (
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={activate}
                    disabled={saving || loading || !configuration}
                  >
                    Bật theo dõi phí
                  </Button>
                )}
              </div>
            </section>

            {configuration.activation && (
              <section className='rounded-md border bg-card p-2 text-xs'>
                <h2 className='font-semibold'>Tồn mở đầu đã chốt</h2>
                <p className='mt-1'>
                  Ngày bật: {configuration.activation.activationDate} ·{' '}
                  {configuration.activation.openingOrderCount} đơn ·{' '}
                  {Number(configuration.activation.openingWeightKg).toLocaleString('vi-VN')} kg
                </p>
                <p className='mt-1 text-muted-foreground'>
                  Miễn phí bắt đầu lại từ ngày bật tính năng; không tính phí ngược về trước ngày
                  này.
                </p>
                {(configuration.activation.exceptions?.length ?? 0) > 0 && (
                  <div className='mt-2 rounded border border-amber-400 bg-amber-50 p-2 text-amber-950'>
                    <p className='font-semibold'>Mã cần đối soát ({configuration.activation.exceptionCount})</p>
                    <p>Các mã này chưa được tính phí do tồn mở đầu không hợp lệ.</p>
                    <ul className='mt-1 max-h-48 list-disc overflow-y-auto pl-5'>
                      {configuration.activation.exceptions?.map((item) => (
                        <li key={item.orderCode}><strong>{item.orderCode}</strong>: {item.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            <section className='overflow-hidden rounded-md border bg-card'>
              <div className='border-b p-2'>
                <h2 className='text-sm font-semibold'>Lịch sử cấu hình</h2>
              </div>
              {configuration.versions.length === 0 ? (
                <p className='p-2 text-xs text-muted-foreground'>Hub chưa có phiên bản đơn giá.</p>
              ) : (
                <div className='overflow-x-auto'>
                  <table className='w-full min-w-[680px] text-left text-xs'>
                    <thead className='sticky top-0 bg-muted'>
                      <tr>
                        {[
                          'Ngày hiệu lực',
                          'Đơn giá (VND/tấn/ngày)',
                          'Ngày miễn phí',
                          'Người thay đổi',
                          'Ghi nhận lúc',
                          'Nguồn'
                        ].map((header) => (
                          <th key={header} className='border-b px-1.5 py-1 font-medium'>
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {configuration.versions.map((version) => (
                        <tr key={version.id} className='border-b last:border-0'>
                          <td className='px-1.5 py-1'>{version.effectiveFrom}</td>
                          <td className='px-1.5 py-1'>
                            {Number(version.feePerTonDay).toLocaleString('vi-VN')}
                          </td>
                          <td className='px-1.5 py-1'>{version.freeDays}</td>
                          <td className='px-1.5 py-1'>
                            {version.changedByName ||
                              (version.source === 'SYSTEM_DEFAULT' ? 'Hệ thống' : '—')}
                          </td>
                          <td className='px-1.5 py-1'>
                            {new Date(version.createdAt).toLocaleString('vi-VN', {
                              timeZone: 'Asia/Ho_Chi_Minh'
                            })}
                          </td>
                          <td className='px-1.5 py-1'>
                            {version.source === 'SYSTEM_DEFAULT'
                              ? 'Mặc định ban đầu'
                              : 'Super Admin'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
        {hubId && loading && (
          <p role='status' className='text-xs text-muted-foreground'>
            Đang tải cấu hình…
          </p>
        )}
      </div>
    </PageContainer>
  );
}
