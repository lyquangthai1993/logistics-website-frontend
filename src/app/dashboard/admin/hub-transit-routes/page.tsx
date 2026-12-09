import PageContainer from '@/components/layout/page-container';
import { HubTransitRoutesManager } from '@/features/hub-transit-routes/components/hub-transit-routes-manager';

export const metadata = {
  title: 'Thời gian vận chuyển giữa các Hub | Logistics TMS'
};

export default function HubTransitRoutesPage() {
  return (
    <PageContainer
      pageTitle='Thời gian vận chuyển giữa các Hub'
      pageDescription='Cấu hình số ngày dự kiến hàng vận chuyển giữa từng cặp Hub.'
    >
      <HubTransitRoutesManager />
    </PageContainer>
  );
}
