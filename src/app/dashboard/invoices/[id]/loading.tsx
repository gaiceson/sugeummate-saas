import { CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton action>
      <CardSkeleton rows={1} field />
      <div className="cols">
        <CardSkeleton rows={4} />
        <CardSkeleton rows={6} />
      </div>
    </PageSkeleton>
  );
}
