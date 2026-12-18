import { useRouter } from 'expo-router';
import { useState } from 'react';
import { forgotPasswordSchema } from '@scent/validation';
import { FormInput } from '../../src/components/FormInput';
import { Banner, Button, Header, Screen } from '../../src/components/ui';
import { useZodForm } from '../../src/hooks/useZodForm';
import { errorMessage, post } from '../../src/services/api';

export default function ForgotPassword() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useZodForm<{ email: string }>(forgotPasswordSchema, { email: '' });
  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null);
    try {
      await post('/auth/forgot-password', { email }, { auth: false, org: false });
      router.push({ pathname: '/(auth)/reset-password', params: { email } });
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Reset your password" subtitle="We’ll send a 6-digit code to your email." back={() => router.back()} />
      {error ? <Banner tone="danger" title="Something went wrong" message={error} /> : null}
      <FormInput control={control} name="email" label="Email" keyboardType="email-address" autoCapitalize="none" />
      <Button title="Send code" onPress={onSubmit} loading={formState.isSubmitting} />
    </Screen>
  );
}
