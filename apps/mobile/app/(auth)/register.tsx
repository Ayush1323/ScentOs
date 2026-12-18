import * as Localization from 'expo-localization';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Controller } from 'react-hook-form';
import { registerSchema, type RegisterInput } from '@scent/validation';
import { FormInput } from '../../src/components/FormInput';
import { Banner, Button, Header, Screen, SegmentedControl, Text } from '../../src/components/ui';
import { useZodForm } from '../../src/hooks/useZodForm';
import { errorMessage, post } from '../../src/services/api';
import { useSession, type Me } from '../../src/stores/session';

export default function Register() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const timezone = Localization.getCalendars()[0]?.timeZone ?? 'UTC';
  const { control, handleSubmit, watch, formState } = useZodForm<RegisterInput>(registerSchema, { email: '', password: '', fullName: '', accountType: 'INDIVIDUAL', timezone });
  const accountType = watch('accountType');
  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const res = await post<{ accessToken: string; refreshToken: string; user: Me }>('/auth/register', values, { auth: false, org: false });
      await useSession.getState().setTokens(res.accessToken, res.refreshToken);
      await useSession.getState().setUser(res.user);
      router.replace('/(app)/verify-email');
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Create your account" subtitle={`Timezone: ${timezone}`} back={() => router.back()} />
      {error ? <Banner tone="danger" title="Couldn’t create the account" message={error} /> : null}
      <Text variant="caption" style={{ fontWeight: '600' }}>
        I’m setting this up for
      </Text>
      <Controller
        control={control}
        name="accountType"
        render={({ field }) => (
          <SegmentedControl options={[{ value: 'INDIVIDUAL', label: 'Myself / home' }, { value: 'BUSINESS', label: 'A business' }]} value={field.value} onChange={field.onChange} />
        )}
      />
      <FormInput control={control} name="fullName" label="Full name" autoComplete="name" textContentType="name" />
      {accountType === 'BUSINESS' ? <FormInput control={control} name="organizationName" label="Business name" hint="You can add locations and invite staff after signing up." /> : null}
      <FormInput control={control} name="email" label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      <FormInput control={control} name="password" label="Password" secureTextEntry hint="At least 10 characters with a letter and a number." autoComplete="new-password" textContentType="newPassword" />
      <Button title="Create account" onPress={onSubmit} loading={formState.isSubmitting} />
    </Screen>
  );
}
