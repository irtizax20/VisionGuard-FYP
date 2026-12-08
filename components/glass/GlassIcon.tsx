import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import GlassSurface from './GlassSurface';

interface GlassIconProps {
  name: keyof typeof Ionicons.glyphMap;
  size?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Small tinted icon chip used beside card titles and in list rows. It keeps the
 * same glass family as the cards without adding another shadow or blur layer.
 */
export default function GlassIcon({ name, size = 20, color, style }: GlassIconProps): React.JSX.Element {
  const chipSize = size + 14;
  return (
    <GlassSurface
      variant="pill"
      radius={chipSize / 2}
      blur={false}
      sheen={false}
      highlight={false}
      shadow={false}
      style={[{ width: chipSize, height: chipSize, alignItems: 'center', justifyContent: 'center' }, style]}
      contentStyle={{ alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}
    >
      <Ionicons name={name} size={size} color={color} />
    </GlassSurface>
  );
}
