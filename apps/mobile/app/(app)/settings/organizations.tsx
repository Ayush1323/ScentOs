import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Badge, Banner, Button, Card, Header, Input, ListItem, Screen, Section, Text } from '../../../src/components/ui';
import { errorMessage, get, post } from '../../../src/services/api';
import { useMyInvitations } from '../../../src/features/queries';
import { useSession, type Me } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { titleCase } from '../../../src/utils/format';

export default function Organizations() {
  const router = useRouter();
  const t = useTheme();
  const qc = useQueryClient();
  const user = useSession((s) => s.user)!;
  const active = useSession((s) => s.activeOrgId);
  const invites = useMyInvitations();
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = async () => useSession.getState().setUser(await get<Me>('/users/me', { org: false }));
  const switchTo = async (id: string) => {
    await useSession.getState().setActiveOrg(id);
    qc.clear(); // never show one tenant's cached data under another
    router.replace('/(app)/(tabs)');
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); await refresh(); void invites.refetch(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); }
  };
  return (
    <Screen>
      <Header title="Organizations" back={() => router.back()} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
      <Section title="Your organizations">
        <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
          {user.organizations.map((o) => <ListItem key={o.id} icon={o.type === 'PERSONAL' ? 'home-outline' : 'business-outline'} title={o.name} subtitle={`${titleCase(o.role)} · ${titleCase(o.type)}`} right={o.id === active ? <Badge label="Active" tone="success" /> : undefined} onPress={o.id === active ? undefined : () => switchTo(o.id)} />)}
        </Card>
      </Section>
      {invites.data?.length ? (
        <Section title="Invitations">
          {invites.data.map((i) => (
            <Card key={i.id}>
              <Text variant="bodyStrong">{i.organization.name}</Text>
              <Text variant="caption" muted>Invited as {titleCase(i.role)} by {i.invitedBy}</Text>
              <Button title="Accept" onPress={() => act(() => post(`/invitations/${i.id}/accept`, {}, { org: false }), `Joined ${i.organization.name}`)} />
              <Button title="Decline" kind="ghost" onPress={() => act(() => post(`/invitations/${i.id}/decline`, {}, { org: false }), 'Invitation declined')} />
            </Card>
          ))}
        </Section>
      ) : null}
      <Section title="Create a business organization">
        <Input label="Business name" value={name} onChangeText={setName} />
        <Button title="Create" disabled={name.trim().length < 2} onPress={() => act(async () => { const o = await post<{ id: string }>('/organizations', { name, timezone: user.timezone }, { org: false }); await refresh(); await switchTo(o.id); }, 'Organization created')} />
      </Section>
    </Screen>
  );
}
