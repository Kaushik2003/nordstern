import { RowsSkeleton, Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return <><Skeleton className="mb-7 h-8 w-48" /><RowsSkeleton rows={7} /></>;
}
