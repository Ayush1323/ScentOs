import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type DefaultValues, type FieldValues } from 'react-hook-form';
import type { ZodType } from 'zod';

/** react-hook-form bound to a shared Zod schema from @scent/validation (same rules as the API). */
export function useZodForm<T extends FieldValues>(schema: ZodType<T, any, any>, defaultValues?: DefaultValues<T>) {
  return useForm<T>({ resolver: zodResolver(schema as never) as never, defaultValues, mode: 'onTouched' });
}
