import { useRouter } from 'expo-router';
import { useState } from 'react';
import { verifyEmailSchema } from '@scent/validation';
import { DevMailbox } from '../../src/components/DevMailbox';
import { FormInput } from '../../src/components/FormInput';
import { Banner, Button, Header, Screen, Text } from '../../src/components/ui';
import { useZodForm } from '../../src/hooks/useZodForm';
import { errorMessage, get, post } from '../../src/services/api';
import { useSession, type Me } from '../../src/stores/session';

export default function VerifyEmail() {
  const router = useRouter();
  const user = useSession((s) => s.user)!;
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useZodForm<{ email: string; code: string }>(verifyEmailSchema, { email: user.email, code: '' });
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await post('/auth/verify-email', values, { auth: false, org: false });
      await useSession.getState().setUser(await get<Me>('/users/me', { org: false }));
      router.replace('/(app)/(tabs)');
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  const resend = async () => {
    try {
      const r = await post<{ emailDelivery: string | null }>('/auth/resend-verification', {}, { org: false });
      setInfo(r.emailDelivery === 'NOT_CONFIGURED' ? 'No email provider is configured on this server; the code could not be emailed.' : 'A new code was issued.');
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Verify your email" subtitle={`We sent a 6-digit code to ${user.email}`} />
      {error ? <Banner tone="danger" title="Verification failed" message={error} /> : null}
      {info ? <Banner tone="info" title={info} /> : null}
      <FormInput control={control} name="code" label="Verification code" keyboardType="number-pad" maxLength={6} />
      <Button title="Verify" onPress={onSubmit} loading={formState.isSubmitting} />
      <Button title="Send a new code" kind="secondary" onPress={resend} />
      <Button title="Do this later" kind="ghost" onPress={() => router.replace('/(app)/(tabs)')} />
      <Text variant="caption" muted>
        Some features may be limited until your email is verified.
      </Text>
      <DevMailbox email={user.email} />
    </Screen>
  );
}
