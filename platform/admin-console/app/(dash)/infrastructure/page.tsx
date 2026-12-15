import { PlannedPage } from '@/components/ui';

export default function InfrastructurePage() {
  return <PlannedPage title="Infrastructure" desc="Server load and uptime over time."
    why="No service records server load or past uptime, so there is no history to chart. It needs a metrics collector first."
    will={['Uptime over the last 30 days', 'Processor, memory and restarts per server', 'The state of the shared database and network connection']} />;
}
