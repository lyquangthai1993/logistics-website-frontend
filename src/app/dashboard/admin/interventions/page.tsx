import { AdminInterventionsPage } from '@/features/admin-interventions/components/admin-interventions-page';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Tra cứu & can thiệp | Logistics TMS',
  description: 'Tra cứu đơn hàng, chuyến và giao dịch tồn kho; xem lại lịch sử can thiệp.'
};

export default function Page() {
  return <AdminInterventionsPage />;
}
