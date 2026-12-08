// Shared glass tab bar background. On web and Android the blur is gated inside
// GlassTabBarBackground; older devices keep the translucent gradient fallback.
export { default } from './GlassTabBarBackground';

// No-op hook for bottom tab overflow on platforms that do not support it.
export function useBottomTabOverflow() {
  return 0;
}
