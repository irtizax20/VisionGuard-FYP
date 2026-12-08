/**
 * design.ts
 *
 * Single source of truth for the VisionGuard design system.
 * Restrained clinical palette (deep teal + slate + warm amber), not gradients
 * and emoji. Every screen should pull colours from `useTheme()` so light,
 * dark and high-contrast modes stay consistent.
 */

export interface AppPalette {
  primary: string;
  secondary: string;
  background: string;
  surface: string;
  text: string;
  textSecondary: string;
  border: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  card: string;
  shadow: string;
  cardBackground: string;
  errorBackground: string;

  // Tinted helper surfaces used for badges, banners and icon chips.
  primarySoft: string;
  secondarySoft: string;
  successSoft: string;
  warningSoft: string;
  errorSoft: string;
  infoSoft: string;

  // Foreground used on top of `primary` / `secondary` fills.
  textOnPrimary: string;

  // Dimming layer behind modals.
  overlay: string;

  // Placeholder / skeleton blocks.
  skeleton: string;
}

export const lightPalette: AppPalette = {
  primary: '#0F766E',
  secondary: '#0EA5E9',
  background: '#F5F7F9',
  surface: '#FFFFFF',
  text: '#0B1B2B',
  textSecondary: '#61707F',
  border: '#E4E9EF',
  success: '#0E9F6E',
  warning: '#D97706',
  error: '#DC2626',
  info: '#0284C7',
  card: '#FFFFFF',
  shadow: '#0B1B2B',
  cardBackground: '#FFFFFF',
  errorBackground: '#FEF2F2',
  primarySoft: '#E6F4F1',
  secondarySoft: '#E0F2FE',
  successSoft: '#E7F7F0',
  warningSoft: '#FEF3E2',
  errorSoft: '#FEECEC',
  infoSoft: '#E0F2FE',
  textOnPrimary: '#FFFFFF',
  overlay: 'rgba(11, 27, 43, 0.55)',
  skeleton: '#EDF1F5',
};

export const darkPalette: AppPalette = {
  primary: '#2DD4BF',
  secondary: '#38BDF8',
  background: '#0B1220',
  surface: '#111A2C',
  text: '#E8EEF6',
  textSecondary: '#93A4B8',
  border: '#20304A',
  success: '#34D399',
  warning: '#FBBF24',
  error: '#F87171',
  info: '#38BDF8',
  card: '#111A2C',
  shadow: '#000000',
  cardBackground: '#111A2C',
  errorBackground: '#2A1418',
  primarySoft: '#0F2A2A',
  secondarySoft: '#0C2436',
  successSoft: '#0D2A22',
  warningSoft: '#2A2213',
  errorSoft: '#2A1418',
  infoSoft: '#0C2436',
  textOnPrimary: '#06231F',
  overlay: 'rgba(0, 0, 0, 0.65)',
  skeleton: '#16223A',
};

// Accessible high-contrast variants keep the same shape, but maximise
// legibility instead of aesthetics.
export const highContrastLightPalette: AppPalette = {
  primary: '#000000',
  secondary: '#2F5233',
  background: '#F5F5F0',
  surface: '#FFFFFF',
  text: '#000000',
  textSecondary: '#3D3D3D',
  border: '#000000',
  success: '#2F5233',
  warning: '#6B4E00',
  error: '#B00020',
  info: '#0B4F6C',
  card: '#FFFFFF',
  shadow: '#000000',
  cardBackground: '#FFFFFF',
  errorBackground: '#FBE9E7',
  primarySoft: '#E9E9E4',
  secondarySoft: '#E4EDE5',
  successSoft: '#E4EDE5',
  warningSoft: '#F4EEDC',
  errorSoft: '#FBE9E7',
  infoSoft: '#E1ECF1',
  textOnPrimary: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.7)',
  skeleton: '#E4E4DE',
};

export const highContrastDarkPalette: AppPalette = {
  primary: '#F5F5F0',
  secondary: '#7BE0A4',
  background: '#000000',
  surface: '#121212',
  text: '#F5F5F0',
  textSecondary: '#C9C9C4',
  border: '#F5F5F0',
  success: '#7BE0A4',
  warning: '#F5C542',
  error: '#FF8A80',
  info: '#8AD4F7',
  card: '#1A1A1A',
  shadow: '#F5F5F0',
  cardBackground: '#1A1A1A',
  errorBackground: '#2A0000',
  primarySoft: '#1F1F1F',
  secondarySoft: '#10241A',
  successSoft: '#10241A',
  warningSoft: '#2A2200',
  errorSoft: '#2A0000',
  infoSoft: '#0B2430',
  textOnPrimary: '#000000',
  overlay: 'rgba(0, 0, 0, 0.8)',
  skeleton: '#242424',
};

export const palettes = {
  light: lightPalette,
  dark: darkPalette,
  highContrastLight: highContrastLightPalette,
  highContrastDark: highContrastDarkPalette,
} as const;

/** Consistent type scale. Sizes are multiplied by the user's font-size preference. */
export const typeScale = {
  display: 32,
  title: 24,
  heading: 20,
  subheading: 17,
  body: 15,
  bodySmall: 14,
  caption: 12,
  micro: 11,
} as const;

export const fontWeights = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  heavy: '800',
} as const;

export const tabularNumbers = {
  fontVariant: ['tabular-nums'],
} as const;

export const textRoles = {
  display: { fontSize: typeScale.display, fontWeight: fontWeights.heavy, letterSpacing: -0.8 },
  title: { fontSize: typeScale.title, fontWeight: fontWeights.heavy, letterSpacing: -0.4 },
  heading: { fontSize: typeScale.heading, fontWeight: fontWeights.bold, letterSpacing: -0.25 },
  subheading: { fontSize: typeScale.subheading, fontWeight: fontWeights.semibold, letterSpacing: -0.1 },
  body: { fontSize: typeScale.body, fontWeight: fontWeights.regular, lineHeight: 22 },
  caption: { fontSize: typeScale.caption, fontWeight: fontWeights.medium, lineHeight: 17 },
} as const;

/** Shared card elevation. Subtle in light mode, near-flat in dark mode. */
export function cardShadow(isDark: boolean) {
  return {
    shadowColor: '#0B1B2B',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: isDark ? 0.28 : 0.06,
    shadowRadius: 14,
    elevation: isDark ? 2 : 3,
  } as const;
}
