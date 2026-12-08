import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { canUseGlassBlur, getGlassTokens } from '../../constants/glass';
import { useReduceTransparency } from '../../hooks/useReduceTransparency';
import { useTheme } from '../../hooks/useTheme';

/**
 * The functional-layer glass for the floating tab bar. Keep this to one blur
 * surface: it is the only place in the tab bar that uses a backdrop filter.
 */
export default function GlassTabBarBackground(): React.JSX.Element {
  const { colors, isDark, isHighContrast } = useTheme();
  const reduceTransparency = useReduceTransparency();
  const tokens = getGlassTokens(isDark, colors, isHighContrast);
  const useBlur = canUseGlassBlur && !reduceTransparency && !isHighContrast;

  const gradient = isHighContrast
    ? ([colors.card, colors.card] as const)
    : isDark
      ? (['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.02)'] as const)
      : (['rgba(255, 255, 255, 0.40)', 'rgba(255, 255, 255, 0.12)'] as const);

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, { borderColor: tokens.border }]}>
      {useBlur ? (
        <BlurView
          tint={tokens.blurTint}
          intensity={70}
          experimentalBlurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tokens.fillStrong }]} />
      <LinearGradient
        colors={gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.highlight, { backgroundColor: tokens.highlight }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderRadius: 28,
    overflow: 'hidden',
    borderWidth: 1,
  },
  highlight: {
    position: 'absolute',
    top: 0.5,
    left: 18,
    right: 18,
    height: 1,
    borderRadius: 1,
  },
});
