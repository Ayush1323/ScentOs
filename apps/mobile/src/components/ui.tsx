import type React from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text as RNText,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, type Colors } from '../theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

// ---------------------------------------------------------------------------
// Typography
// ---------------------------------------------------------------------------

type Variant = 'display' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'caption' | 'label' | 'mono';

export function Text({
  variant = 'body',
  color,
  muted,
  style,
  children,
  numberOfLines,
  selectable,
  accessibilityLabel,
}: {
  accessibilityLabel?: string;
  variant?: Variant;
  color?: keyof Colors | string;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  const t = useTheme();
  const resolved = color ? ((t.colors as unknown as Record<string, string>)[color] ?? color) : muted ? t.colors.textMuted : t.colors.text;
  return (
    <RNText accessibilityLabel={accessibilityLabel} numberOfLines={numberOfLines} selectable={selectable} style={[t.type[variant], { color: resolved }, style]}>
      {children}
    </RNText>
  );
}

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const t = useTheme();
  return <Ionicons name={name} size={size} color={color ?? t.colors.text} />;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function Screen({
  children,
  scroll = true,
  refreshing,
  onRefresh,
  padded = true,
  edges = ['top'],
  footer,
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  padded?: boolean;
  edges?: Array<'top' | 'bottom'>;
  footer?: ReactNode;
}) {
  const t = useTheme();
  const content = { padding: padded ? t.spacing.lg : 0, paddingBottom: t.spacing.xxxl, gap: t.spacing.lg };
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {scroll ? (
          <ScrollView
            contentContainerStyle={content}
            keyboardShouldPersistTaps="handled"
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.colors.primary} /> : undefined}
          >
            {children}
          </ScrollView>
        ) : (
          <View style={[{ flex: 1 }, content]}>{children}</View>
        )}
        {footer ? <View style={{ padding: t.spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Row({ children, gap = 8, style, align = 'center', justify }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; align?: ViewStyle['alignItems']; justify?: ViewStyle['justifyContent'] }) {
  return <View style={[{ flexDirection: 'row', alignItems: align, gap, justifyContent: justify }, style]}>{children}</View>;
}

export function Card({ children, style, onPress, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; padded?: boolean }) {
  const t = useTheme();
  const base: ViewStyle = {
    backgroundColor: t.colors.surface,
    borderRadius: t.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.colors.border,
    padding: padded ? t.spacing.lg : 0,
    gap: t.spacing.md,
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }, style]}>
      {children}
    </Pressable>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.sm }}>
      <Row justify="space-between">
        <Text variant="label" muted>
          {title}
        </Text>
        {action}
      </Row>
      {children}
    </View>
  );
}

export function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.colors.border }} />;
}

export function Header({ title, subtitle, right, back }: { title: string; subtitle?: string; right?: ReactNode; back?: () => void }) {
  const t = useTheme();
  return (
    <Row justify="space-between" align="flex-start">
      <Row gap={t.spacing.sm} style={{ flex: 1 }} align="center">
        {back ? (
          <IconButton icon="chevron-back" label="Back" onPress={back} />
        ) : null}
        <View style={{ flex: 1 }}>
          <Text variant="title" numberOfLines={2}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="caption" muted numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </Row>
      {right}
    </Row>
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  loading,
  disabled,
  compact,
  style,
  testID,
}: {
  title: string;
  onPress?: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const t = useTheme();
  const c = t.colors;
  const palette: Record<ButtonKind, { bg: string; fg: string; border: string }> = {
    primary: { bg: c.primary, fg: c.onPrimary, border: c.primary },
    secondary: { bg: c.surface, fg: c.text, border: c.border },
    ghost: { bg: 'transparent', fg: c.primary, border: 'transparent' },
    danger: { bg: c.dangerSoft, fg: c.danger, border: c.dangerSoft },
  };
  const p = palette[kind];
  const isDisabled = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      accessibilityLabel={title}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: compact ? 36 : 48,
          paddingHorizontal: compact ? t.spacing.md : t.spacing.lg,
          borderRadius: t.radius.md,
          backgroundColor: kind === 'primary' && pressed ? c.primaryPressed : p.bg,
          borderWidth: 1,
          borderColor: p.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: t.spacing.sm,
          opacity: isDisabled ? 0.5 : pressed && kind !== 'primary' ? 0.75 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={p.fg} size="small" /> : icon ? <Ionicons name={icon} size={compact ? 16 : 18} color={p.fg} /> : null}
      <Text variant="bodyStrong" color={p.fg} style={compact ? { fontSize: 14 } : undefined}>
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, tone }: { icon: IconName; label: string; onPress: () => void; tone?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => ({ width: 40, height: 40, borderRadius: t.radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? t.colors.surfaceAlt : 'transparent' })}
    >
      <Ionicons name={icon} size={22} color={tone ?? t.colors.text} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const Input = forwardRef<React.ComponentRef<typeof TextInput>, TextInputProps & { label?: string; error?: string; hint?: string }>(function Input(
  { label, error, hint, style, secureTextEntry, ...props },
  ref,
) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  const [reveal, setReveal] = useState(false);
  return (
    <View style={{ gap: t.spacing.xs }}>
      {label ? <Text variant="caption" style={{ fontWeight: '600' }}>{label}</Text> : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: 1,
          borderRadius: t.radius.md,
          borderColor: error ? t.colors.danger : focused ? t.colors.primary : t.colors.border,
          backgroundColor: t.colors.surface,
          paddingHorizontal: t.spacing.md,
        }}
      >
        <TextInput
          ref={ref as never}
          placeholderTextColor={t.colors.textMuted}
          accessibilityLabel={label}
          secureTextEntry={secureTextEntry && !reveal}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[{ flex: 1, minHeight: 48, color: t.colors.text, fontSize: 16 }, style]}
          {...props}
        />
        {secureTextEntry ? <IconButton icon={reveal ? 'eye-off-outline' : 'eye-outline'} label={reveal ? 'Hide password' : 'Show password'} onPress={() => setReveal(!reveal)} /> : null}
      </View>
      {error ? (
        <Text variant="caption" color="danger">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" muted>
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

export function SegmentedControl<T extends string>({ options, value, onChange }: { options: Array<{ value: T; label: string }>; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceAlt, borderRadius: t.radius.md, padding: 3 }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, paddingVertical: 8, borderRadius: t.radius.sm, alignItems: 'center', backgroundColor: active ? t.colors.surface : 'transparent' }}
          >
            <Text variant="caption" style={{ fontWeight: active ? '700' : '500' }} color={active ? 'text' : 'textMuted'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        gap: 4,
        alignItems: 'center',
        paddingHorizontal: t.spacing.md,
        paddingVertical: 7,
        borderRadius: t.radius.pill,
        borderWidth: 1,
        borderColor: selected ? t.colors.primary : t.colors.border,
        backgroundColor: selected ? t.colors.primarySoft : t.colors.surface,
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={selected ? t.colors.primary : t.colors.textMuted} /> : null}
      <Text variant="caption" color={selected ? 'primary' : 'text'} style={{ fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SwitchRow({ label, description, value, onValueChange, disabled }: { label: string; description?: string; value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Row justify="space-between" gap={t.spacing.md}>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{label}</Text>
        {description ? (
          <Text variant="caption" muted>
            {description}
          </Text>
        ) : null}
      </View>
      <Switch accessibilityLabel={label} disabled={disabled} value={value} onValueChange={onValueChange} trackColor={{ true: t.colors.primary, false: t.colors.border }} />
    </Row>
  );
}

/** Discrete stepper used for intensity and durations; shows the level as a segmented meter. */
export function LevelStepper({ value, min, max, step = 1, onChange, disabled, unit }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; disabled?: boolean; unit?: string }) {
  const t = useTheme();
  const levels = Math.round((max - min) / step) + 1;
  const showMeter = levels <= 12;
  return (
    <View style={{ gap: t.spacing.sm }}>
      <Row justify="space-between">
        <IconButton icon="remove-circle-outline" label="Decrease" onPress={() => !disabled && onChange(Math.max(min, value - step))} />
        <Text variant="display" accessibilityLabel={`${value}${unit ?? ''}`}>
          {value}
          {unit ? <Text variant="body" muted>{` ${unit}`}</Text> : null}
        </Text>
        <IconButton icon="add-circle-outline" label="Increase" onPress={() => !disabled && onChange(Math.min(max, value + step))} />
      </Row>
      {showMeter ? (
        <Row gap={4}>
          {Array.from({ length: levels }).map((_, i) => {
            const level = min + i * step;
            return (
              <Pressable
                key={level}
                accessibilityLabel={`Set ${level}`}
                disabled={disabled}
                onPress={() => onChange(level)}
                style={{ flex: 1, height: 10, borderRadius: 3, backgroundColor: level <= value ? t.colors.primary : t.colors.surfaceAlt }}
              />
            );
          })}
        </Row>
      ) : null}
      <Row justify="space-between">
        <Text variant="caption" muted>{`${min}${unit ? ` ${unit}` : ''}`}</Text>
        <Text variant="caption" muted>{`${max}${unit ? ` ${unit}` : ''}`}</Text>
      </Row>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'simulated' | 'primary';

export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const t = useTheme();
  const map: Record<Tone, [string, string]> = {
    success: [t.colors.successSoft, t.colors.success],
    warning: [t.colors.warningSoft, t.colors.warning],
    danger: [t.colors.dangerSoft, t.colors.danger],
    info: [t.colors.infoSoft, t.colors.info],
    neutral: [t.colors.surfaceAlt, t.colors.textMuted],
    simulated: [t.colors.simulatedSoft, t.colors.simulated],
    primary: [t.colors.primarySoft, t.colors.primary],
  };
  const [bg, fg] = map[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: t.radius.pill, alignSelf: 'flex-start' }}>
      {icon ? <Ionicons name={icon} size={12} color={fg} /> : null}
      <Text variant="caption" color={fg} style={{ fontWeight: '700', fontSize: 11 }}>
        {label}
      </Text>
    </View>
  );
}

/** Mandatory marker for anything coming from the simulator. */
export function SimulatedTag() {
  return <Badge label="SIMULATED" tone="simulated" icon="flask-outline" />;
}

export function StatusDot({ tone }: { tone: Tone }) {
  const t = useTheme();
  const color = { success: t.colors.success, warning: t.colors.warning, danger: t.colors.danger, info: t.colors.info, neutral: t.colors.textMuted, simulated: t.colors.simulated, primary: t.colors.primary }[tone];
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
}

export function Stat({ label, value, tone, icon, onPress }: { label: string; value: string | number; tone?: Tone; icon?: IconName; onPress?: () => void }) {
  const t = useTheme();
  const color = tone === 'danger' ? t.colors.danger : tone === 'warning' ? t.colors.warning : tone === 'success' ? t.colors.success : t.colors.text;
  return (
    <Card onPress={onPress} style={{ flex: 1, minWidth: 96, gap: 4, padding: t.spacing.md }}>
      <Row gap={6}>
        {icon ? <Ionicons name={icon} size={14} color={t.colors.textMuted} /> : null}
        <Text variant="caption" muted numberOfLines={1}>
          {label}
        </Text>
      </Row>
      <Text variant="title" color={color}>
        {String(value)}
      </Text>
    </Card>
  );
}

export function KeyValue({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  const t = useTheme();
  return (
    <Row justify="space-between" align="flex-start" gap={t.spacing.md}>
      <Text variant="caption" muted style={{ flexShrink: 0 }}>
        {label}
      </Text>
      {typeof value === 'string' || typeof value === 'number' ? (
        <Text variant={mono ? 'mono' : 'caption'} style={{ flex: 1, textAlign: 'right', fontWeight: '600' }} selectable>
          {String(value)}
        </Text>
      ) : (
        <View style={{ flex: 1, alignItems: 'flex-end' }}>{value}</View>
      )}
    </Row>
  );
}

export function ListItem({
  title,
  subtitle,
  icon,
  right,
  onPress,
  tone,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  right?: ReactNode;
  onPress?: () => void;
  tone?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md, paddingVertical: t.spacing.md, opacity: pressed ? 0.7 : 1 })}
    >
      {icon ? (
        <View style={{ width: 36, height: 36, borderRadius: t.radius.md, backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icon} size={18} color={tone ?? t.colors.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" muted numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={t.colors.textMuted} /> : null)}
    </Pressable>
  );
}

export function Banner({ tone = 'info', title, message, icon, action }: { tone?: Tone; title: string; message?: string; icon?: IconName; action?: ReactNode }) {
  const t = useTheme();
  const map: Record<Tone, [string, string]> = {
    success: [t.colors.successSoft, t.colors.success],
    warning: [t.colors.warningSoft, t.colors.warning],
    danger: [t.colors.dangerSoft, t.colors.danger],
    info: [t.colors.infoSoft, t.colors.info],
    neutral: [t.colors.surfaceAlt, t.colors.textMuted],
    simulated: [t.colors.simulatedSoft, t.colors.simulated],
    primary: [t.colors.primarySoft, t.colors.primary],
  };
  const [bg, fg] = map[tone];
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: bg, borderRadius: t.radius.md, padding: t.spacing.md, flexDirection: 'row', gap: t.spacing.md, alignItems: 'flex-start' }}>
      <Ionicons name={icon ?? (tone === 'danger' ? 'alert-circle' : tone === 'warning' ? 'warning' : tone === 'success' ? 'checkmark-circle' : 'information-circle')} size={20} color={fg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" color={fg}>
          {title}
        </Text>
        {message ? <Text variant="caption">{message}</Text> : null}
        {action}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  const t = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={{ padding: t.spacing.xxxl, alignItems: 'center', gap: t.spacing.md }}>
      <ActivityIndicator color={t.colors.primary} />
      <Text variant="caption" muted>
        {label}
      </Text>
    </View>
  );
}

export function EmptyState({ icon = 'leaf-outline', title, message, action }: { icon?: IconName; title: string; message?: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ padding: t.spacing.xxl, alignItems: 'center', gap: t.spacing.sm }}>
      <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: t.colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={26} color={t.colors.primary} />
      </View>
      <Text variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </Text>
      {message ? (
        <Text variant="caption" muted style={{ textAlign: 'center', maxWidth: 300 }}>
          {message}
        </Text>
      ) : null}
      {action ? <View style={{ marginTop: t.spacing.sm }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTheme();
  const message = error instanceof Error ? error.message : 'Something went wrong';
  return (
    <View style={{ padding: t.spacing.xl, alignItems: 'center', gap: t.spacing.sm }}>
      <Ionicons name="cloud-offline-outline" size={32} color={t.colors.danger} />
      <Text variant="heading">Couldn’t load this</Text>
      <Text variant="caption" muted style={{ textAlign: 'center' }}>
        {message}
      </Text>
      {onRetry ? <Button title="Try again" kind="secondary" compact icon="refresh" onPress={onRetry} /> : null}
    </View>
  );
}

/** Renders loading / error / content for a react-query result. */
export function QueryView<T>({
  query,
  children,
  loadingLabel,
}: {
  query: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown };
  children: (data: T) => ReactNode;
  loadingLabel?: string;
}) {
  if (query.isLoading && query.data === undefined) return <LoadingState label={loadingLabel} />;
  if (query.data === undefined) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  return <>{children(query.data)}</>;
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

export function BottomSheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: t.colors.overlay }} />
      <View
        style={{
          backgroundColor: t.colors.surface,
          borderTopLeftRadius: t.radius.lg + 6,
          borderTopRightRadius: t.radius.lg + 6,
          padding: t.spacing.lg,
          paddingBottom: insets.bottom + t.spacing.lg,
          gap: t.spacing.lg,
          maxHeight: '85%',
        }}
      >
        <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: t.colors.border }} />
        <Row justify="space-between">
          <Text variant="heading">{title}</Text>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </Row>
        <ScrollView contentContainerStyle={{ gap: t.spacing.md }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive,
  onConfirm,
  onCancel,
  loading,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
}) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: t.colors.overlay, alignItems: 'center', justifyContent: 'center', padding: t.spacing.xl }}>
        <View accessibilityRole="alert" style={{ backgroundColor: t.colors.surface, borderRadius: t.radius.lg, padding: t.spacing.xl, gap: t.spacing.md, width: '100%', maxWidth: 420 }}>
          <Text variant="heading">{title}</Text>
          <Text variant="body" muted>
            {message}
          </Text>
          <Row justify="flex-end" gap={t.spacing.sm}>
            <Button title="Cancel" kind="secondary" compact onPress={onCancel} />
            <Button title={confirmLabel} kind={destructive ? 'danger' : 'primary'} compact loading={loading} onPress={onConfirm} />
          </Row>
        </View>
      </View>
    </Modal>
  );
}

export const styles = StyleSheet.create({ flex: { flex: 1 } });
