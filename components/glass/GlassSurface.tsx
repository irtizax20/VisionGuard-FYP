/**
 * GlassSurface
 *
 * A single, reusable "quiet glass" surface. Real blur is optional and is only
 * enabled on iOS and Android 12+; everywhere else the surface falls back to a
 * translucent fill, hairline highlight and soft shadow. High-contrast mode and
 * Reduce Transparency both switch to an opaque surface so text stays legible.
 */

import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {
  canUseGlassBlur,
  getGlassTokens,
  glassBlurIntensity,
  glassBorderWidth,
  glassRadius,
  type GlassVariant,
  type GradientColors,
} from '../../constants/glass';
import { useReduceTransparency } from '../../hooks/useReduceTransparency';
import { useTheme } from '../../hooks/useTheme';

export interface GlassSurfaceProps extends ViewProps {
  variant?: GlassVariant;
  /** Force blur on or off. Defaults to on for hero/panel. */
  blur?: boolean;
  intensity?: number;
  radius?: number;
  gradientColors?: GradientColors;
  /** Diagonal specular sweep. Defaults to on for hero/card. */
  sheen?: boolean;
  highlight?: boolean;
  shadow?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}

export default function GlassSurface({
  variant = 'card',
  blur,
  intensity,
  radius,
  gradientColors,
  sheen,
  highlight = true,
  shadow,
  contentStyle,
  style,
  children,
  ...rest
}: GlassSurfaceProps) {
  const { colors, isDark, isHighContrast } = useTheme();
  const reduceTransparency = useReduceTransparency();
  const tokens = getGlassTokens(isDark, colors, isHighContrast);

  const resolvedRadius = radius ?? glassRadius[variant];
  const gradient = gradientColors ?? (variant === 'hero' ? tokens.heroGradient : undefined);
  const fill =
    variant === 'hero' ? 'transparent' : variant === 'pill' ? tokens.fillStrong : tokens.fill;
  const useBlur =
    (blur ?? (variant === 'hero' || variant === 'panel')) &&
    canUseGlassBlur &&
    !reduceTransparency &&
    !isHighContrast;
  const showSheen = sheen ?? (variant === 'hero' || variant === 'card');
  const showShadow = shadow ?? variant !== 'pill';
  const sheenColors: GradientColors = [tokens.sheen, tokens.sheenEnd];

  return (
    <View
      {...rest}
      style={[
        {
          borderRadius: resolvedRadius,
          borderWidth: glassBorderWidth,
          borderColor: tokens.border,
        },
        showShadow
          ? {
              shadowColor: tokens.shadowColor,
              shadowOpacity: tokens.shadowOpacity,
              shadowRadius: tokens.shadowRadius,
              shadowOffset: tokens.shadowOffset,
              elevation: isDark ? 3 : 5,
            }
          : null,
        style,
      ]}
    >
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius: resolvedRadius, overflow: 'hidden' }]}
      >
        {useBlur ? (
          <BlurView
            tint={tokens.blurTint}
            intensity={intensity ?? glassBlurIntensity[variant]}
            experimentalBlurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} />
        {gradient ? (
          <LinearGradient
            colors={gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {showSheen ? (
          <LinearGradient
            colors={sheenColors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.sheen}
          />
        ) : null}
        {highlight ? (
          <View style={[styles.highlight, { backgroundColor: tokens.highlight }]} />
        ) : null}
      </View>
      <View style={[{ borderRadius: resolvedRadius, overflow: 'hidden' }, contentStyle]}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheen: {
    position: 'absolute',
    top: '-22%',
    left: '-18%',
    width: '136%',
    height: '78%',
    transform: [{ rotate: '-18deg' }],
  },
  highlight: {
    position: 'absolute',
    top: 0.5,
    left: 14,
    right: 14,
    height: 1,
    borderRadius: 1,
  },
});
