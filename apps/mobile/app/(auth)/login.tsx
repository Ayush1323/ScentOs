import { useRouter } from 'expo-router';
import { useState } from 'react';
import { loginSchema, type LoginInput } from '@scent/validation';
import { FormInput } from '../../src/components/FormInput';
import { Banner, Button, Header, Screen } from '../../src/components/ui';
import { useZodForm } from '../../src/hooks/useZodForm';
import { errorMessage, post } from '../../src/services/api';
import { useSession, type Me } from '../../src/stores/session';

export default function Login() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useZodForm<LoginInput>(loginSchema, { email: '', password: '' });
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await post<{ accessToken: string; refreshToken: string; user: Me }>('/auth/login', values, { auth: false, org: false });
      await useSession.getState().setTokens(res.accessToken, res.refreshToken);
      await useSession.getState().setUser(res.user);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Sign in" subtitle="Welcome back" back={() => router.back()} />
      {error ? <Banner tone="danger" title="Couldn’t sign in" message={error} /> : null}
      <FormInput control={control} name="email" label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
      <FormInput control={control} name="password" label="Password" secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={() => void onSubmit()} />
      <Button title="Sign in" onPress={onSubmit} loading={formState.isSubmitting} testID="login-submit" />
      <Button title="Forgot password?" kind="ghost" onPress={() => router.push('/(auth)/forgot-password')} />
    </Screen>
  );
}
