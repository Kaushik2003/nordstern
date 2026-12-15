import { PlannedPage } from '@/components/ui';

// Reads control-plane reconciliation_alerts and tenant_config. Needs a platform-api proxy and a
// resolve action (POST /config/:anchorId/alerts/:alertId/resolve).
export default function AlertsPage() {
  return <PlannedPage title="Reconciliation" desc="Rupees in the bank compared with USDC on the network, per anchor."
    why="Nothing compares real balances yet. The alerts in the system today come from a demo button, and payouts on testnet are simulated, so a difference shown here would not mean money is missing."
    will={['Anchors whose balances do not match', 'How large the difference is and when it started', 'Who resolved it, and why']} />;
}
