/**
 * Glass design tokens.
 *
 * One place for the restrained "quiet glass" look used across VisionGuard.
 * The values are intentionally subtle: translucent fills, a hairline highlight
 * and a soft shadow, with real backdrop blur reserved for the tab bar, sheets
 * and the Home hero. High-contrast mode falls back to opaque surfaces.
 */

import { Platform } from 'react-native';
import type { AppPalette } from './design';

export type GlassVariant = 'hero' | 'card' | 'panel' | 'pill';
export type GradientColors = readonly [string, string, ...string[]];

export const glassRadius: Record<GlassVariant, number> = {
  hero: 28,
  card: 22,
  panel: 26,
  pill: 999,
};

export const glassBlurIntensity: Record<GlassVariant, number> = {
  hero: 55,
  card: 28,
  panel: 45,
  pill: 35,
};

export interface GlassTokens {
  fill: string;
  fillStrong: string;
  border: string;
  highlight: string;
  sheen: string;
  sheenEnd: string;
  shadowColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffset: { width: number; height: number };
  blurTint: 'light' | 'dark';
  ambientGradient: GradientColors;
  headerGradient: GradientColors;
  heroGradient: GradientColors;
}

export function getGlassTokens(
  isDark: boolean,
  colors: AppPalette,
  isHighContrast: boolean,
): GlassTokens {
  if (isHighContrast) {
    return {
      fill: colors.card,
      fillStrong: colors.card,
      border: colors.border,
      highlight: 'transparent',
      sheen: 'transparent',
      sheenEnd: 'transparent',
      shadowColor: colors.shadow,
      shadowOpacity: 0,
      shadowRadius: 0,
      shadowOffset: { width: 0, height: 0 },
      blurTint: isDark ? 'dark' : 'light',
      ambientGradient: [colors.background, colors.background],
      headerGradient: [colors.background, colors.background],
      heroGradient: [colors.primary, colors.primary],
    };
  }

  return {
    fill: isDark ? 'rgba(17, 26, 44, 0.62)' : 'rgba(255, 255, 255, 0.64)',
    fillStrong: isDark ? 'rgba(24, 36, 58, 0.76)' : 'rgba(255, 255, 255, 0.82)',
    border: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(11, 27, 43, 0.08)',
    highlight: isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.92)',
    sheen: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.46)',
    sheenEnd: 'rgba(255, 255, 255, 0)',
    shadowColor: colors.shadow,
    shadowOpacity: isDark ? 0.34 : 0.08,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    blurTint: isDark ? 'dark' : 'light',
    ambientGradient: isDark
      ? ['rgba(45, 212, 191, 0.10)', 'rgba(11, 18, 32, 0)', 'rgba(56, 189, 248, 0.08)']
      : ['rgba(15, 118, 110, 0.09)', 'rgba(245, 247, 249, 0)', 'rgba(14, 165, 233, 0.07)'],
    headerGradient: isDark
      ? ['rgba(17, 26, 44, 0.98)', 'rgba(11, 18, 32, 0.94)']
      : ['rgba(255, 255, 255, 0.98)', 'rgba(245, 247, 249, 0.94)'],
    heroGradient: isDark
      ? ['rgba(45, 212, 191, 0.96)', 'rgba(56, 189, 248, 0.82)']
      : ['rgba(15, 118, 110, 0.98)', 'rgba(13, 148, 136, 0.94)', 'rgba(14, 116, 144, 0.96)'],
  };
}

/** Blur is only worth its GPU cost on modern Android and on iOS. */
export const canUseGlassBlur =
  Platform.OS === 'ios' ||
  (Platform.OS === 'android' && Number(Platform.Version) >= 31);

/** A soft hairline border used by glass surfaces. */
export const glassBorderWidth = Platform.OS === 'android' ? 1 : 0.75;
