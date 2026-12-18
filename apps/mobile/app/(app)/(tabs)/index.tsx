import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { Permission } from '@scent/shared-types';
import { OfflineBanner } from '../../../src/components/domain';
import { Badge, Banner, Button, Card, Divider, EmptyState, Header, IconButton, ListItem, QueryView, Row, Screen, Section, SimulatedTag, Stat, Text } from '../../../src/components/ui';
import { useMyInvitations, useOverview, useUpcoming } from '../../../src/features/queries';
import { useActiveOrg, useCan, useSession } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { formatTime, timeAgo, titleCase } from '../../../src/utils/format';

export default function Dashboard() {
  const router = useRouter();
  const t = useTheme();
  const org = useActiveOrg();
  const user = useSession((s) => s.user)!;
  const overview = useOverview();
  const upcoming = useUpcoming();
  const invites = useMyInvitations();
  const canManage = useCan(Permission.DEVICES_MANAGE);

  return (
    <Screen refreshing={overview.isRefetching} onRefresh={() => { void overview.refetch(); void upcoming.refetch(); }}>
      <Header
        title={org?.name ?? 'ScentOS'}
        subtitle={`${titleCase(org?.role ?? '')} · ${user.fullName}`}
        right={<IconButton icon="swap-horizontal" label="Switch organization" onPress={() => router.push('/(app)/settings/organizations')} />}
      />
      <OfflineBanner />
      {!user.emailVerified ? (
        <Banner tone="warning" title="Verify your email" message="Confirm your email address to secure your account." action={<Button title="Verify now" compact kind="secondary" onPress={() => router.push('/(app)/verify-email')} />} />
      ) : null}
      {invites.data?.length ? (
        <Banner tone="info" icon="mail-unread-outline" title={`${invites.data.length} pending invitation${invites.data.length > 1 ? 's' : ''}`} message={invites.data.map((i) => `${i.organization.name} (${titleCase(i.role)})`).join(', ')} action={<Button title="Review" compact kind="secondary" onPress={() => router.push('/(app)/settings/organizations')} />} />
      ) : null}

      <QueryView query={overview} loadingLabel="Loading your devices…">
        {(o) =>
          o.totals.total === 0 ? (
            <Card>
              <EmptyState icon="hardware-chip-outline" title="No devices yet" message="Add your first scent machine by scanning its QR code, entering its serial number, or scanning nearby Bluetooth devices." action={canManage ? <Button title="Add a device" icon="add" onPress={() => router.push('/(app)/pair')} /> : undefined} />
            </Card>
          ) : (
            <>
              {o.totals.simulated > 0 ? (
                <Row gap={8}>
                  <SimulatedTag />
                  <Text variant="caption" muted style={{ flex: 1 }}>
                    {o.totals.simulated} of {o.totals.total} devices are simulated
                  </Text>
                </Row>
              ) : null}
              <Row gap={t.spacing.sm}>
                <Stat label="Devices" value={o.totals.total} icon="hardware-chip-outline" onPress={() => router.push('/(app)/(tabs)/devices')} />
                <Stat label="Online" value={o.totals.online} tone="success" icon="wifi" onPress={() => router.push({ pathname: '/(app)/(tabs)/devices', params: { connectionState: 'ONLINE' } })} />
                <Stat label="Offline" value={o.totals.offline} tone={o.totals.offline ? 'danger' : undefined} icon="cloud-offline-outline" onPress={() => router.push({ pathname: '/(app)/(tabs)/devices', params: { connectionState: 'OFFLINE' } })} />
              </Row>
              <Row gap={t.spacing.sm}>
                <Stat label="Active" value={o.totals.active} icon="flash-outline" onPress={() => router.push({ pathname: '/(app)/(tabs)/devices', params: { status: 'active' } })} />
                <Stat label="Inactive" value={o.totals.inactive} icon="pause-outline" onPress={() => router.push({ pathname: '/(app)/(tabs)/devices', params: { status: 'inactive' } })} />
                <Stat label="Errors" value={o.totals.errors} tone={o.totals.errors ? 'danger' : undefined} icon="warning-outline" onPress={() => router.push({ pathname: '/(app)/(tabs)/devices', params: { status: 'error' } })} />
              </Row>

              {o.errorDevices.length || o.lowLiquidDevices.length ? (
                <Section title="Needs attention">
                  <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                    {o.errorDevices.map((d) => (
                      <ListItem key={`e${d.id}`} icon="warning-outline" tone={t.colors.danger} title={d.name} subtitle={`Fault ${d.errorCode}${d.simulated ? ' · simulated' : ''}`} onPress={() => router.push(`/(app)/device/${d.id}`)} />
                    ))}
                    {o.lowLiquidDevices.map((d) => (
                      <ListItem key={`l${d.id}`} icon="water-outline" tone={t.colors.warning} title={d.name} subtitle={`Fragrance at ${Math.round(d.percent)}% (${d.source === 'SIMULATED' ? 'simulated sensor' : 'measured'})`} onPress={() => router.push(`/(app)/device/${d.id}`)} />
                    ))}
                  </Card>
                </Section>
              ) : null}

              <Section title="Liquid levels">
                <Text variant="caption" muted>
                  {o.totals.withLiquidSensor
                    ? `${o.totals.withLiquidSensor} device${o.totals.withLiquidSensor > 1 ? 's report' : ' reports'} a liquid level · ${o.totals.lowLiquid} low`
                    : 'None of your devices has a liquid-level sensor. Track refills to estimate consumption.'}
                </Text>
              </Section>

              <Section title="Upcoming schedules" action={<Button title="All" kind="ghost" compact onPress={() => router.push('/(app)/(tabs)/schedules')} />}>
                <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                  {upcoming.data?.length ? (
                    upcoming.data.slice(0, 4).map((u, i) => (
                      <View key={`${u.scheduleId}${u.start}`}>
                        {i > 0 ? <Divider /> : null}
                        <ListItem icon={u.kind === 'HOLIDAY' ? 'umbrella-outline' : 'time-outline'} title={u.name} subtitle={`${u.targetName} · ${new Date(u.start).toLocaleDateString(undefined, { weekday: 'short' })} ${formatTime(u.start)}–${formatTime(u.end)}${u.intensity != null ? ` · level ${u.intensity}` : ''}`} onPress={() => router.push(`/(app)/schedule/${u.scheduleId}`)} />
                      </View>
                    ))
                  ) : (
                    <Text variant="caption" muted style={{ paddingVertical: t.spacing.md }}>
                      No upcoming schedule slots in the next 7 days.
                    </Text>
                  )}
                </Card>
              </Section>

              {o.maintenanceDue.length ? (
                <Section title="Maintenance due">
                  <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                    {o.maintenanceDue.map((m) => (
                      <ListItem key={m.id} icon="construct-outline" tone={new Date(m.nextDueAt) < new Date() ? t.colors.danger : t.colors.warning} title={`${titleCase(m.type)} · ${m.device.name}`} subtitle={new Date(m.nextDueAt) < new Date() ? `Overdue since ${new Date(m.nextDueAt).toLocaleDateString()}` : `Due ${new Date(m.nextDueAt).toLocaleDateString()}`} onPress={() => router.push(`/(app)/device/${m.device.id}`)} />
                    ))}
                  </Card>
                </Section>
              ) : null}

              <Section title="Locations">
                <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                  {o.locations.map((l) => (
                    <ListItem key={l.id} icon="location-outline" title={l.name} subtitle={`${l.online}/${l.total} online${l.errors ? ` · ${l.errors} with faults` : ''}`} onPress={l.id === 'none' ? undefined : () => router.push(`/(app)/locations/${l.id}`)} right={l.errors ? <Badge label={`${l.errors}`} tone="danger" /> : undefined} />
                  ))}
                </Card>
              </Section>

              <Section title="Recently added">
                <Row gap={t.spacing.sm} style={{ flexWrap: 'wrap' }}>
                  {o.recentlyAdded.map((d) => (
                    <Card key={d.id} onPress={() => router.push(`/(app)/device/${d.id}`)} style={{ flexBasis: '47%', flexGrow: 1, gap: 4, padding: t.spacing.md }}>
                      <Text variant="bodyStrong" numberOfLines={1}>{d.name}</Text>
                      <Text variant="caption" muted>{timeAgo(d.createdAt)}</Text>
                      {d.simulated ? <SimulatedTag /> : null}
                    </Card>
                  ))}
                </Row>
              </Section>

              <Section title="Recent activity">
                <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                  {o.recentActivity.length ? (
                    o.recentActivity.map((a, i) => (
                      <ListItem key={`${a.kind}${a.at}${i}`} icon={a.kind === 'command' ? 'send-outline' : 'pulse-outline'} title={a.deviceName} subtitle={`${a.text} · ${timeAgo(a.at)}`} onPress={() => router.push(`/(app)/device/${a.deviceId}`)} />
                    ))
                  ) : (
                    <Text variant="caption" muted style={{ paddingVertical: t.spacing.md }}>
                      No activity recorded yet.
                    </Text>
                  )}
                </Card>
              </Section>
              <Text variant="caption" muted style={{ textAlign: 'center' }}>
                Updated {timeAgo(o.generatedAt)} · all figures from recorded device data
              </Text>
            </>
          )
        }
      </QueryView>
    </Screen>
  );
}
