import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Badge, Button, Card, EmptyState, Header, IconButton, QueryView, Row, Screen, SegmentedControl, Text } from '../../../src/components/ui';
import { useSchedules } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';
import { daysLabel, formatDateTime, titleCase } from '../../../src/utils/format';

export default function Schedules() {
  const router = useRouter();
  const schedules = useSchedules();
  const canManage = useCan(Permission.SCHEDULES_MANAGE);
  const [tab, setTab] = useState<'active' | 'templates'>('active');
  return (
    <Screen refreshing={schedules.isRefetching} onRefresh={() => schedules.refetch()}>
      <Header title="Schedules" subtitle="Times are shown in each schedule’s timezone" right={canManage ? <IconButton icon="add-circle" label="New schedule" onPress={() => router.push('/(app)/schedule/new')} /> : undefined} />
      <SegmentedControl options={[{ value: 'active', label: 'Schedules' }, { value: 'templates', label: 'Templates' }]} value={tab} onChange={setTab} />
      <QueryView query={schedules}>
        {(list) => {
          const shown = list.filter((s) => (tab === 'templates' ? s.isTemplate : !s.isTemplate));
          if (!shown.length)
            return (
              <Card>
                <EmptyState icon="calendar-outline" title={tab === 'templates' ? 'No templates' : 'No schedules yet'} message={tab === 'templates' ? 'Save a schedule as a template to reuse it across devices and locations.' : 'Create operating hours, overnight slots, holidays and temporary overrides.'} action={canManage ? <Button title="New schedule" icon="add" onPress={() => router.push('/(app)/schedule/new')} /> : undefined} />
              </Card>
            );
          return (
            <>
              {shown.map((s) => (
                <Card key={s.id} onPress={() => router.push(`/(app)/schedule/${s.id}`)}>
                  <Row justify="space-between" align="flex-start">
                    <Text variant="heading" style={{ flex: 1 }}>{s.name}</Text>
                    <Badge label={s.enabled ? 'Enabled' : 'Disabled'} tone={s.enabled ? 'success' : 'neutral'} />
                  </Row>
                  <Row gap={6} style={{ flexWrap: 'wrap' }}>
                    <Badge label={titleCase(s.type)} tone="primary" />
                    {s.kind !== 'NORMAL' ? <Badge label={titleCase(s.kind)} tone="warning" /> : null}
                    <Badge label={s.executionMode === 'DEVICE' ? 'On device' : 'Cloud'} tone="info" icon={s.executionMode === 'DEVICE' ? 'hardware-chip-outline' : 'cloud-outline'} />
                  </Row>
                  <Text variant="caption" muted>
                    {titleCase(s.targetType)}: {s.targetName ?? '—'} · {s.timezone}
                  </Text>
                  {s.rules.length ? (
                    s.rules.map((r) => (
                      <Text key={r.id} variant="caption">
                        {s.type === 'WEEKLY' ? daysLabel(r.daysOfWeek) : s.type === 'ONE_TIME' ? s.startDate : 'Every day'} · {r.start}–{r.end}
                        {r.end <= r.start ? ' (overnight)' : ''}
                        {r.intensity != null ? ` · level ${r.intensity}` : ''}
                      </Text>
                    ))
                  ) : (
                    <Text variant="caption">{s.kind === 'HOLIDAY' ? 'Closed all day' : 'No slots'}</Text>
                  )}
                  {s.next ? <Text variant="caption" muted>Next: {formatDateTime(s.next.start, s.timezone)}</Text> : null}
                </Card>
              ))}
            </>
          );
        }}
      </QueryView>
    </Screen>
  );
}
