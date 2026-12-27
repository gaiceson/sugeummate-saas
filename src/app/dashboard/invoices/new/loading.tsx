import { CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <CardSkeleton rows={2} field />
      <CardSkeleton rows={2} field />
      <CardSkeleton rows={3} />
    </PageSkeleton>
  );
}
