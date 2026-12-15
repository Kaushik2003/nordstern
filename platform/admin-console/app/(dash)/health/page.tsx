import { PlannedPage } from '@/components/ui';

// GET /admin/fleet/health does not exist. It needs a proxy from platform-api to the control
// plane (tenants table) and the aggregator (endpoint checks), like provisioner.service.ts.
export default function HealthPage() {
  return <PlannedPage title="Anchor health" desc="Whether each anchor’s servers are up and answering."
    why="The services that run anchors already check them, but this console cannot read those checks yet. Until it can, All anchors shows where each one is in setup. That is not the same as being healthy."
    will={['Anchors that are up, slow or unreachable', 'When each one was last checked', 'Which part failed: sign-in, transfers or the business server']} />;
}
