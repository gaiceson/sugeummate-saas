import { Bone, CardSkeleton, PageSkeleton } from '@/components/Skeleton';

export default function Loading() {
  return (
    <PageSkeleton action>
      <div className="cards">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={i === 0 ? 'stat stat-main stack-s' : 'stat stack-s'}>
            <Bone w="64px" h="0.875rem" />
            <Bone w="80%" h="1.5rem" />
          </div>
        ))}
      </div>
      <CardSkeleton rows={6} />
    </PageSkeleton>
  );
}
