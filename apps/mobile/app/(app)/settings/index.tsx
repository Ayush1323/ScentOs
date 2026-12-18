import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Banner, BottomSheet, Button, Card, Chip, Divider, Header, Input, KeyValue, ListItem, Row, Screen, Section, SegmentedControl, SwitchRow, Text } from '../../../src/components/ui';
import { api, errorMessage, get, patch, post, resolveApiBaseUrl } from '../../../src/services/api';
import { clearLogs, readLogs } from '../../../src/services/logger';
import { usePreferences, type ThemePref } from '../../../src/stores/preferences';
import { useActiveOrg, useCan, useSession, type Me } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { formatDateTime, titleCase } from '../../../src/utils/format';

const NOTIFICATION_TYPES = ['DEVICE_OFFLINE', 'DEVICE_ONLINE', 'DEVICE_ERROR', 'LOW_LIQUID', 'MAINTENANCE_DUE', 'SCHEDULE_FAILURE', 'CONFIG_CHANGE', 'SUPPORT_REQUEST', 'INVITATION'];

export default function Settings() {
  const router = useRouter();
  const t = useTheme();
  const user = useSession((s) => s.user)!;
  const org = useActiveOrg();
  const canOrg = useCan(Permission.ORG_MANAGE);
  const prefs = usePreferences();
  const [sheet, setSheet] = useState<null | 'profile' | 'password' | 'org' | 'logs' | 'api'>(null);
  const [profile, setProfile] = useState({ fullName: user.fullName, phone: user.phone ?? '', timezone: user.timezone });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [orgForm, setOrgForm] = useState({ name: org?.name ?? '', timezone: org?.timezone ?? 'UTC' });
  const [apiUrl, setApiUrl] = useState(prefs.apiUrlOverride ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshMe = async () => useSession.getState().setUser(await get<Me>('/users/me', { org: false }));
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      setSheet(null);
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  const setPref = (type: string, on: boolean) => run(async () => { await patch('/users/me', { notificationPreferences: { [type]: on } }, { org: false }); await refreshMe(); }, 'Notification preferences saved');
  const logout = async () => {
    const refreshToken = useSession.getState().refreshToken;
    if (refreshToken) await api('/auth/logout', { method: 'POST', body: { refreshToken }, auth: false, org: false }).catch(() => undefined);
    await useSession.getState().signOut('manual');
  };

  return (
    <Screen>
      <Header title="Settings" back={() => router.back()} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
      <Section title="Profile">
        <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
          <ListItem icon="person-circle-outline" title={user.fullName} subtitle={`${user.email}${user.emailVerified ? ' · verified' : ' · not verified'}`} onPress={() => setSheet('profile')} />
          {!user.emailVerified ? <><Divider /><ListItem icon="mail-unread-outline" title="Verify email" onPress={() => router.push('/(app)/verify-email')} /></> : null}
        </Card>
      </Section>
      <Section title="Security">
        <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
          <ListItem icon="key-outline" title="Change password" subtitle="Signs out your other sessions" onPress={() => setSheet('password')} />
          <Divider />
          <ListItem icon="shield-checkmark-outline" title="Session storage" subtitle="Your refresh token is stored in the device keychain/keystore. Access tokens stay in memory." />
        </Card>
      </Section>
      {canOrg ? (
        <Section title="Organization">
          <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
            <ListItem icon="business-outline" title={org?.name ?? ''} subtitle={`${titleCase(org?.type ?? '')} · ${org?.timezone}`} onPress={() => setSheet('org')} />
          </Card>
        </Section>
      ) : null}
      <Section title="Appearance">
        <SegmentedControl<ThemePref> options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={prefs.theme} onChange={(v) => { prefs.setTheme(v); void patch('/users/me', { theme: v }, { org: false }).catch(() => undefined); }} />
        <Row gap={8}><Text variant="caption" muted>Language</Text><Chip label="English" selected /><Text variant="caption" muted>(more languages planned)</Text></Row>
      </Section>
      <Section title="Notifications">
        <Card>
          <SwitchRow label="Local notifications" description="Show alerts on this phone while ScentOS is running. Remote push is not configured." value={prefs.localNotifications} onValueChange={prefs.setLocalNotifications} />
          <Divider />
          {NOTIFICATION_TYPES.map((n) => <SwitchRow key={n} label={titleCase(n)} value={user.notificationPreferences?.[n] !== false} onValueChange={(on) => setPref(n, on)} />)}
        </Card>
      </Section>
      <Section title="Privacy">
        <Text variant="caption" muted>No analytics, crash reporting or third-party trackers are included. Your data stays on your organization’s ScentOS server.</Text>
      </Section>
      <Section title="App">
        <Card>
          <KeyValue label="Version" value={Constants.expoConfig?.version ?? '—'} />
          <KeyValue label="Server" value={resolveApiBaseUrl()} mono />
          <KeyValue label="Build" value={__DEV__ ? 'Development' : 'Release'} />
        </Card>
        <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
          <ListItem icon="document-text-outline" title="Diagnostic logs" subtitle="Local only — never uploaded" onPress={() => setSheet('logs')} />
          {__DEV__ ? <><Divider /><ListItem icon="construct-outline" title="Developer: server address" subtitle="Override the API URL (development builds only)" onPress={() => setSheet('api')} /></> : null}
        </Card>
      </Section>
      <Button title="Sign out" kind="danger" icon="log-out-outline" onPress={logout} />

      <BottomSheet visible={sheet === 'profile'} onClose={() => setSheet(null)} title="Profile">
        <Input label="Full name" value={profile.fullName} onChangeText={(fullName) => setProfile({ ...profile, fullName })} />
        <Input label="Phone" value={profile.phone} onChangeText={(phone) => setProfile({ ...profile, phone })} keyboardType="phone-pad" />
        <Input label="Timezone" value={profile.timezone} onChangeText={(timezone) => setProfile({ ...profile, timezone })} autoCapitalize="none" />
        <Button title="Save" onPress={() => run(async () => { await patch('/users/me', { ...profile, phone: profile.phone || null }, { org: false }); await refreshMe(); }, 'Profile saved')} />
      </BottomSheet>
      <BottomSheet visible={sheet === 'password'} onClose={() => setSheet(null)} title="Change password">
        <Input label="Current password" secureTextEntry value={pw.currentPassword} onChangeText={(currentPassword) => setPw({ ...pw, currentPassword })} />
        <Input label="New password" secureTextEntry value={pw.newPassword} onChangeText={(newPassword) => setPw({ ...pw, newPassword })} hint="At least 10 characters with a letter and a number." />
        <Button title="Change password" onPress={() => run(async () => { await post('/users/me/change-password', pw, { org: false }); await useSession.getState().signOut('manual'); }, 'Password changed — sign in again')} />
      </BottomSheet>
      <BottomSheet visible={sheet === 'org'} onClose={() => setSheet(null)} title="Organization settings">
        <Input label="Name" value={orgForm.name} onChangeText={(name) => setOrgForm({ ...orgForm, name })} />
        <Input label="Default timezone" value={orgForm.timezone} onChangeText={(timezone) => setOrgForm({ ...orgForm, timezone })} autoCapitalize="none" />
        <Button title="Save" onPress={() => run(async () => { await patch('/organizations/current', orgForm); await refreshMe(); }, 'Organization saved')} />
      </BottomSheet>
      <BottomSheet visible={sheet === 'logs'} onClose={() => setSheet(null)} title="Diagnostic logs">
        {readLogs().slice(0, 100).map((l, i) => <Text key={i} variant="mono" style={{ fontSize: 11 }}>{`${formatDateTime(l.at)} ${l.level.toUpperCase()} ${l.message}`}</Text>)}
        {!readLogs().length ? <Text variant="caption" muted>No log entries.</Text> : null}
        <Button title="Clear logs" kind="secondary" onPress={() => { clearLogs(); setSheet(null); }} />
      </BottomSheet>
      <BottomSheet visible={sheet === 'api'} onClose={() => setSheet(null)} title="Server address">
        <Input label="API base URL" placeholder="http://192.168.1.20:4000/api/v1" value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" />
        <Button title="Save" onPress={() => { prefs.setApiUrlOverride(apiUrl.trim() || null); setSheet(null); }} />
        <Button title="Use automatic address" kind="secondary" onPress={() => { prefs.setApiUrlOverride(null); setApiUrl(''); setSheet(null); }} />
      </BottomSheet>
    </Screen>
  );
}
