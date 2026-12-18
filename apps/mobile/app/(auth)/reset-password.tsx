import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { resetPasswordSchema } from '@scent/validation';
import { DevMailbox } from '../../src/components/DevMailbox';
import { FormInput } from '../../src/components/FormInput';
import { Banner, Button, Header, Screen } from '../../src/components/ui';
import { useZodForm } from '../../src/hooks/useZodForm';
import { errorMessage, post } from '../../src/services/api';

export default function ResetPassword() {
  const router = useRouter();
  const { email = '' } = useLocalSearchParams<{ email: string }>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { control, handleSubmit, formState } = useZodForm<{ email: string; code: string; newPassword: string }>(resetPasswordSchema, { email, code: '', newPassword: '' });
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await post('/auth/reset-password', values, { auth: false, org: false });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Enter your code" subtitle={email ? `Sent to ${email}` : undefined} back={() => router.back()} />
      {done ? (
        <>
          <Banner tone="success" title="Password updated" message="All other sessions were signed out. Sign in with your new password." />
          <Button title="Sign in" onPress={() => router.replace('/(auth)/login')} />
        </>
      ) : (
        <>
          {error ? <Banner tone="danger" title="Couldn’t reset" message={error} /> : null}
          <FormInput control={control} name="code" label="6-digit code" keyboardType="number-pad" maxLength={6} />
          <FormInput control={control} name="newPassword" label="New password" secureTextEntry hint="At least 10 characters with a letter and a number." />
          <Button title="Update password" onPress={onSubmit} loading={formState.isSubmitting} />
          <DevMailbox email={email} />
        </>
      )}
    </Screen>
  );
}
