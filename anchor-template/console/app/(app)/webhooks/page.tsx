import { Empty, PageHeader, Section } from '@/components/ui/kit';

// Placeholder: the backend has no endpoint registration or delivery log yet.
export default function WebhooksPage() {
  return (
    <>
      <PageHeader title="Webhooks" desc="Messages your anchor sends to your own software when something happens." />
      <Section flush><Empty title="Not available yet">You will be able to add an address, choose events and see every delivery here. Until then, follow events in Activity.</Empty></Section>
    </>
  );
}
