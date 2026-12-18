import { useRouter } from 'expo-router';
import { ScheduleForm } from '../../../src/components/ScheduleForm';
import { Header, Screen } from '../../../src/components/ui';
import { post, useInvalidate } from '../../../src/features/queries';

export default function NewSchedule() {
  const router = useRouter();
  const inv = useInvalidate();
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="New schedule" back={() => router.back()} />
      <ScheduleForm
        submitLabel="Create schedule"
        onSubmit={async (body) => {
          const s = await post<{ id: string }>('/schedules', body);
          inv('schedules', 'schedule');
          router.replace(`/(app)/schedule/${s.id}`);
        }}
      />
    </Screen>
  );
}
