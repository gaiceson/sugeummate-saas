import { CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <CardSkeleton rows={2} />
      <CardSkeleton rows={2} />
    </PageSkeleton>
  );
}
