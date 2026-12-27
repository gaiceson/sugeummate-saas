import { CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton>
      <CardSkeleton rows={2} />
      <CardSkeleton rows={1} field />
      <div className="plans" style={{ marginTop: 0 }}>
        <CardSkeleton rows={4} />
        <CardSkeleton rows={4} />
        <CardSkeleton rows={4} />
      </div>
      <CardSkeleton rows={3} />
    </PageSkeleton>
  );
}
