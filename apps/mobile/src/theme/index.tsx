import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { usePreferences } from '../stores/preferences';

/**
 * ScentOS design tokens. Calm, operational palette: deep evergreen accent, warm neutrals,
 * unambiguous status colours. Simulator content uses a distinct violet so it can never be
 * mistaken for real hardware.
 */
const palette = {
  evergreen900: '#0F2E28',
  evergreen700: '#1F4E45',
  evergreen600: '#2A6457',
  evergreen500: '#3B7D6E',
  evergreen100: '#E3EFEB',
  sand50: '#FAF9F6',
  sand100: '#F3F1EC',
  sand200: '#E6E2D9',
  sand400: '#B9B3A6',
  ink900: '#161B19',
  ink700: '#3A423F',
  ink500: '#66706B',
  night950: '#0C0F0E',
  night900: '#131817',
  night800: '#1B2220',
  night700: '#27302D',
  night500: '#4A5550',
  green: '#2E7D4F',
  amber: '#B7791F',
  red: '#B4442F',
  blue: '#2F6690',
  violet: '#6D44C9',
};

export interface Colors {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textInverse: string;
  primary: string;
  primaryPressed: string;
  primarySoft: string;
  onPrimary: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  simulated: string;
  simulatedSoft: string;
  overlay: string;
}

const light: Colors = {
  background: palette.sand50,
  surface: '#FFFFFF',
  surfaceAlt: palette.sand100,
  border: palette.sand200,
  text: palette.ink900,
  textMuted: palette.ink500,
  textInverse: '#FFFFFF',
  primary: palette.evergreen700,
  primaryPressed: palette.evergreen900,
  primarySoft: palette.evergreen100,
  onPrimary: '#FFFFFF',
  success: palette.green,
  successSoft: '#E4F2EA',
  warning: palette.amber,
  warningSoft: '#F8EEDC',
  danger: palette.red,
  dangerSoft: '#F7E3DE',
  info: palette.blue,
  infoSoft: '#E2ECF4',
  simulated: palette.violet,
  simulatedSoft: '#EEE8FA',
  overlay: 'rgba(15,20,18,0.45)',
};

const dark: Colors = {
  background: palette.night950,
  surface: palette.night900,
  surfaceAlt: palette.night800,
  border: palette.night700,
  text: '#EDF0EE',
  textMuted: '#98A29D',
  textInverse: palette.ink900,
  primary: '#5FA894',
  primaryPressed: '#4C9180',
  primarySoft: '#1C3430',
  onPrimary: '#0C1412',
  success: '#5CB384',
  successSoft: '#17291F',
  warning: '#DDA24A',
  warningSoft: '#2E2414',
  danger: '#E0775F',
  dangerSoft: '#341C17',
  info: '#6FA3CC',
  infoSoft: '#16232E',
  simulated: '#A98BEA',
  simulatedSoft: '#241B38',
  overlay: 'rgba(0,0,0,0.6)',
};

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, xxxl: 40 } as const;
export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;
export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.4 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '700' as const, letterSpacing: -0.2 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '400' as const },
  bodyStrong: { fontSize: 15, lineHeight: 21, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const, letterSpacing: 0.4, textTransform: 'uppercase' as const },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: 'Courier' },
};

export interface Theme {
  dark: boolean;
  colors: Colors;
  spacing: typeof spacing;
  radius: typeof radius;
  type: typeof type;
}

const ThemeContext = createContext<Theme>({ dark: false, colors: light, spacing, radius, type });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const pref = usePreferences((s) => s.theme);
  const isDark = pref === 'dark' || (pref === 'system' && system === 'dark');
  const value = useMemo<Theme>(() => ({ dark: isDark, colors: isDark ? dark : light, spacing, radius, type }), [isDark]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
export const themes = { light, dark };
