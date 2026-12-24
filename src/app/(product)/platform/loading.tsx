/** A server-navigation loading state, without fabricated data. */
import { Skeleton } from "@/components/ui/skeleton";
export default function Loading() {
  return <div role="status" aria-label="Loading platform data" className="space-y-4">
    <Skeleton height={36} width="40%" />
    <Skeleton height={16} width="60%" />
    <Skeleton height={160} />
    <p className="sr-only">Loading platform data…</p>
  </div>;
}
