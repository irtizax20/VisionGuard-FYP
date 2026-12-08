import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

interface AmbientBackdropProps {
  style?: StyleProp<ViewStyle>;
}

/**
 * A very soft teal/cyan wash behind a screen. It gives translucent cards
 * something to pick up without using a full-screen blur (which is expensive on
 * Android). High-contrast mode renders nothing.
 */
export default function AmbientBackdrop({ style }: AmbientBackdropProps): React.JSX.Element | null {
  const { colors, isDark, isHighContrast } = useTheme();
  const tokens = getGlassTokens(isDark, colors, isHighContrast);

  if (isHighContrast) return null;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <LinearGradient
        colors={tokens.ambientGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
