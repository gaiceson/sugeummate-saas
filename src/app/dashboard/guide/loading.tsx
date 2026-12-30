import { CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <CardSkeleton rows={2} />
      <CardSkeleton rows={4} field />
      <CardSkeleton rows={4} />
    </PageSkeleton>
  );
}
