import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import type { TextInputProps } from 'react-native';
import { Input } from './ui';

export function FormInput<T extends FieldValues>({ control, name, label, hint, ...props }: { control: Control<T>; name: Path<T>; label: string; hint?: string } & Omit<TextInputProps, 'value' | 'onChangeText'>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { value, onChange, onBlur }, fieldState: { error } }) => (
        <Input label={label} hint={hint} value={value == null ? '' : String(value)} onChangeText={onChange} onBlur={onBlur} error={error?.message} {...props} />
      )}
    />
  );
}
