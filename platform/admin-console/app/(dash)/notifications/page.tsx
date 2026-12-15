import { PlannedPage } from '@/components/ui';

export default function NotificationsPage() {
  return <PlannedPage title="Notifications" desc="Alerts for the NordStern team."
    why="Founders already get emails when an application is received, approved or rejected. Alerts for our own team are not built, and no delivery history is kept."
    will={['What to be told about, such as a new application or a failed setup', 'Where to send it: email, Slack or a webhook', 'What was sent, and whether it arrived']} />;
}
