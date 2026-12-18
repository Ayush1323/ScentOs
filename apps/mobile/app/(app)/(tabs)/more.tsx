import { useRouter, type Href } from 'expo-router';
import { Fragment } from 'react';
import { Permission, type Permission as P } from '@scent/shared-types';
import { Card, Divider, Header, ListItem, Screen, Section, type IconName } from '../../../src/components/ui';
import { useActiveOrg } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';

const SECTIONS: Array<{ title: string; items: Array<{ label: string; sub: string; icon: IconName; href: Href; perm?: P; business?: boolean }> }> = [
  {
    title: 'Operations',
    items: [
      { label: 'Locations', sub: 'Branches, buildings, floors and rooms', icon: 'business-outline', href: '/(app)/locations', perm: Permission.LOCATIONS_READ },
      { label: 'Groups', sub: 'Bulk control and group schedules', icon: 'albums-outline', href: '/(app)/groups', perm: Permission.GROUPS_READ },
      { label: 'Fragrances & refills', sub: 'Fragrance library and refill log', icon: 'water-outline', href: '/(app)/fragrance', perm: Permission.FRAGRANCE_READ },
      { label: 'Maintenance', sub: 'Plans, service records, problem reports', icon: 'construct-outline', href: '/(app)/maintenance', perm: Permission.MAINTENANCE_READ },
      { label: 'Automation', sub: 'Rules triggered by device events', icon: 'git-branch-outline', href: '/(app)/automation', perm: Permission.SCHEDULES_READ },
      { label: 'Reports', sub: 'Usage, uptime, consumption, exports', icon: 'bar-chart-outline', href: '/(app)/reports', perm: Permission.REPORTS_READ },
    ],
  },
  {
    title: 'Organization',
    items: [
      { label: 'Team', sub: 'Staff, roles, invitations', icon: 'people-outline', href: '/(app)/team', perm: Permission.MEMBERS_READ, business: true },
      { label: 'Activity log', sub: 'Audit history', icon: 'document-text-outline', href: '/(app)/activity', perm: Permission.AUDIT_READ },
      { label: 'Supported devices', sub: 'Manufacturer & model registry', icon: 'hardware-chip-outline', href: '/(app)/registry' },
    ],
  },
  {
    title: 'Account',
    items: [
      { label: 'Settings', sub: 'Profile, security, theme, notifications', icon: 'settings-outline', href: '/(app)/settings' },
      { label: 'Organizations', sub: 'Switch, create, invitations', icon: 'swap-horizontal-outline', href: '/(app)/settings/organizations' },
    ],
  },
];

export default function More() {
  const router = useRouter();
  const t = useTheme();
  const org = useActiveOrg();
  return (
    <Screen>
      <Header title="More" />
      {SECTIONS.map((s) => {
        const items = s.items.filter((i) => (!i.perm || org?.permissions.includes(i.perm)) && (!i.business || org?.type === 'BUSINESS'));
        if (!items.length) return null;
        return (
          <Section key={s.title} title={s.title}>
            <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
              {items.map((i, idx) => (
                <Fragment key={i.label}>
                  {idx > 0 ? <Divider /> : null}
                  <ListItem icon={i.icon} title={i.label} subtitle={i.sub} onPress={() => router.push(i.href)} />
                </Fragment>
              ))}
            </Card>
          </Section>
        );
      })}
    </Screen>
  );
}
