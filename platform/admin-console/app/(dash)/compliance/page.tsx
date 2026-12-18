import { PlannedPage } from '@/components/ui';

// the project principles: nothing here may state a legal conclusion. Registration fields are what a founder
// told us, not a finding.
export default function CompliancePage() {
  return <PlannedPage title="Compliance" desc="Open cases across every anchor."
    why="Each anchor keeps its own cases on its own server, and this console cannot read them yet. Operators review them in their operator console."
    will={['Open cases by anchor, and how long they have waited', 'Transactions that are stuck', 'Registration details, as each founder entered them']}
    caution="Registration details are what a founder told us. This console will not say whether an anchor is compliant. Who has to register is still a question for counsel." />;
}
