import * as Localization from 'expo-localization';
import { useState } from 'react';
import { View } from 'react-native';
import type { ScheduleInput } from '@scent/validation';
import { scheduleSchema } from '@scent/validation';
import { useDevices, useGroups, useLocations } from '../features/queries';
import { ApiError, errorMessage } from '../services/api';
import { useTheme } from '../theme';
import type { Schedule, ScheduleSlot } from '../types/api';
import { DAYS, titleCase } from '../utils/format';
import { Banner, Button, Card, Chip, IconButton, Input, Row, Section, SegmentedControl, SwitchRow, Text } from './ui';

const COMMON_TZ = ['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York', 'Asia/Dubai', 'Asia/Singapore'];

export function ScheduleForm({ initial, onSubmit, submitLabel }: { initial?: Partial<Schedule>; onSubmit: (body: ScheduleInput) => Promise<unknown>; submitLabel: string }) {
  const t = useTheme();
  const deviceTz = Localization.getCalendars()[0]?.timeZone ?? 'UTC';
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState<ScheduleInput['type']>(initial?.type ?? 'DAILY');
  const [kind, setKind] = useState<ScheduleInput['kind']>(initial?.kind ?? 'NORMAL');
  const [mode, setMode] = useState<ScheduleInput['executionMode']>(initial?.executionMode ?? 'CLOUD');
  const [targetType, setTargetType] = useState<ScheduleInput['targetType']>(initial?.targetType ?? 'GROUP');
  const [targetId, setTargetId] = useState<string | null>(initial?.targetId ?? null);
  const [timezone, setTimezone] = useState(initial?.timezone ?? deviceTz);
  const [startDate, setStartDate] = useState(initial?.startDate ?? '');
  const [endDate, setEndDate] = useState(initial?.endDate ?? '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [isTemplate, setIsTemplate] = useState(initial?.isTemplate ?? false);
  const [slots, setSlots] = useState<ScheduleSlot[]>(initial?.rules?.map(({ daysOfWeek, start, end, intensity }) => ({ daysOfWeek, start, end, intensity })) ?? [{ daysOfWeek: [], start: '09:00', end: '18:00', intensity: null }]);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);

  const devices = useDevices();
  const groups = useGroups();
  const locations = useLocations();
  const targets = targetType === 'DEVICE' ? devices.data?.items.map((d) => ({ id: d.id, name: d.name })) : targetType === 'GROUP' ? groups.data : locations.data;

  const updateSlot = (i: number, patch: Partial<ScheduleSlot>) => setSlots(slots.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  const submit = async (allowConflicts = false) => {
    setError(null);
    const body = {
      name, type, kind, executionMode: mode, targetType, targetId, timezone, enabled, isTemplate, allowConflicts,
      startDate: startDate || null, endDate: endDate || null,
      slots: slots.map((s) => ({ daysOfWeek: type === 'WEEKLY' ? s.daysOfWeek : [], start: s.start, end: s.end, ...(s.intensity != null ? { intensity: s.intensity } : {}) })),
    };
    const parsed = scheduleSchema.safeParse(body);
    if (!parsed.success) {
      setError({ title: 'Check the schedule', message: parsed.error.issues.map((i) => i.message).join('. ') });
      return;
    }
    setSaving(true);
    try {
      await onSubmit(parsed.data);
    } catch (e) {
      setConflict(e instanceof ApiError && e.code === 'SCHEDULE_CONFLICT');
      setError({ title: e instanceof ApiError && e.code === 'DEVICE_SCHEDULE_LIMIT' ? 'Device can’t store this schedule' : 'Couldn’t save', message: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: t.spacing.lg }}>
      {error ? (
        <Banner tone="danger" title={error.title} message={error.message} action={conflict ? <Button title="Save anyway" compact kind="secondary" onPress={() => submit(true)} /> : undefined} />
      ) : null}
      <Input label="Name" value={name} onChangeText={setName} placeholder="e.g. Lobby opening hours" />
      <Section title="Repeats">
        <SegmentedControl options={[{ value: 'DAILY', label: 'Daily' }, { value: 'WEEKLY', label: 'Weekly' }, { value: 'ONE_TIME', label: 'One time' }]} value={type} onChange={setType} />
      </Section>
      <Section title="Kind">
        <SegmentedControl options={[{ value: 'NORMAL', label: 'Normal' }, { value: 'HOLIDAY', label: 'Holiday' }, { value: 'OVERRIDE', label: 'Override' }]} value={kind} onChange={setKind} />
        <Text variant="caption" muted>
          {kind === 'HOLIDAY' ? 'Holidays take priority over normal schedules. With no slots, devices stay off all day.' : kind === 'OVERRIDE' ? 'Temporary overrides take priority over everything for their dates.' : 'Regular operating hours. Outside the slots, targeted devices are turned off.'}
        </Text>
      </Section>
      <Section title="Runs">
        <SegmentedControl options={[{ value: 'CLOUD', label: 'In the cloud' }, { value: 'DEVICE', label: 'On the device' }]} value={mode} onChange={setMode} />
        <Text variant="caption" muted>{mode === 'DEVICE' ? 'Stored in the device’s firmware and runs without the server — only for models that support on-device schedules, within their slot limits.' : 'Executed by the ScentOS server; each change is sent as a confirmed command.'}</Text>
      </Section>
      <Section title="Applies to">
        <SegmentedControl options={[{ value: 'DEVICE', label: 'Device' }, { value: 'GROUP', label: 'Group' }, { value: 'LOCATION', label: 'Location' }]} value={targetType} onChange={(v) => { setTargetType(v); setTargetId(null); }} />
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {targets?.map((x) => <Chip key={x.id} label={x.name} selected={targetId === x.id} onPress={() => setTargetId(x.id)} />)}
          {targets && !targets.length ? <Text variant="caption" muted>Nothing to target yet.</Text> : null}
        </Row>
      </Section>
      <Section title="Timezone">
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {[...new Set([deviceTz, timezone, ...COMMON_TZ])].map((z) => <Chip key={z} label={z} selected={timezone === z} onPress={() => setTimezone(z)} />)}
        </Row>
        <Input value={timezone} onChangeText={setTimezone} autoCapitalize="none" hint="IANA timezone. Daylight-saving changes are handled automatically." />
      </Section>
      {type === 'ONE_TIME' || kind !== 'NORMAL' ? (
        <Row gap={8}>
          <View style={{ flex: 1 }}><Input label={type === 'ONE_TIME' ? 'Date' : 'From date'} placeholder="YYYY-MM-DD" value={startDate} onChangeText={setStartDate} /></View>
          <View style={{ flex: 1 }}><Input label="Until (optional)" placeholder="YYYY-MM-DD" value={endDate} onChangeText={setEndDate} /></View>
        </Row>
      ) : null}
      <Section title="Time slots" action={<Button title="Add slot" kind="ghost" compact icon="add" onPress={() => setSlots([...slots, { daysOfWeek: [], start: '18:00', end: '22:00', intensity: null }])} />}>
        {slots.map((s, i) => (
          <Card key={i} style={{ gap: t.spacing.sm }}>
            <Row justify="space-between">
              <Text variant="bodyStrong">Slot {i + 1}{s.end <= s.start ? ' · overnight' : ''}</Text>
              <IconButton icon="trash-outline" label="Remove slot" onPress={() => setSlots(slots.filter((_, idx) => idx !== i))} tone={t.colors.danger} />
            </Row>
            <Row gap={8}>
              <View style={{ flex: 1 }}><Input label="Start" value={s.start} onChangeText={(start) => updateSlot(i, { start })} placeholder="HH:mm" maxLength={5} /></View>
              <View style={{ flex: 1 }}><Input label="End" value={s.end} onChangeText={(end) => updateSlot(i, { end })} placeholder="HH:mm" maxLength={5} /></View>
              <View style={{ flex: 1 }}><Input label="Intensity" value={s.intensity == null ? '' : String(s.intensity)} onChangeText={(v) => updateSlot(i, { intensity: v ? Number(v) : null })} keyboardType="number-pad" placeholder="keep" /></View>
            </Row>
            {type === 'WEEKLY' ? (
              <Row gap={6} style={{ flexWrap: 'wrap' }}>
                {DAYS.map((d, idx) => {
                  const day = idx + 1;
                  const on = s.daysOfWeek.includes(day);
                  return <Chip key={d} label={d} selected={on} onPress={() => updateSlot(i, { daysOfWeek: on ? s.daysOfWeek.filter((x) => x !== day) : [...s.daysOfWeek, day].sort() })} />;
                })}
              </Row>
            ) : null}
          </Card>
        ))}
        {!slots.length ? <Text variant="caption" muted>{kind === 'NORMAL' ? 'Add at least one slot.' : 'No slots: devices stay off on these dates.'}</Text> : null}
      </Section>
      <SwitchRow label="Enabled" value={enabled} onValueChange={setEnabled} />
      <SwitchRow label="Save as template" description="Templates don’t run; apply them to devices, groups or locations later." value={isTemplate} onValueChange={setIsTemplate} />
      <Text variant="caption" muted>{titleCase(kind)} schedules are checked for overlaps with other {kind.toLowerCase()} schedules on the same devices.</Text>
      <Button title={submitLabel} onPress={() => submit(false)} loading={saving} disabled={!targetId || !name} />
    </View>
  );
}
