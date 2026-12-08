import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import GlassTabBarBackground from './GlassTabBarBackground';

export default GlassTabBarBackground;

export function useBottomTabOverflow() {
  return useBottomTabBarHeight();
}
