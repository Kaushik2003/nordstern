import { PlannedPage } from '@/components/ui';

export default function BillingPage() {
  return <PlannedPage title="Billing" desc="What each anchor owes NordStern."
    why="NordStern has not decided how it will charge, and no plan, invoice or payment is stored anywhere. Pricing comes first, then this page."
    will={['Each organisation’s plan', 'Volume in the current period', 'Invoices and whether they are paid']} />;
}
