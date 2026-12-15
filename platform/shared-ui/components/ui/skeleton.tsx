import { cn } from '../../lib/cn';

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('skeleton', className)} />;

/** Placeholder rows for a list or table that is still loading. */
export const RowsSkeleton = ({ rows = 5 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-3 py-4">
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
  </div>
);
