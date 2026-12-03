import { useThemeContext } from './ThemeContext';
import { AppPalette, palettes, typeScale } from '../constants/design';

export type ThemeColors = AppPalette;

// Kept for backwards compatibility with imports elsewhere in the app.
export const lightTheme = palettes.light;
export const darkTheme = palettes.dark;
export const highContrastLightTheme = palettes.highContrastLight;
export const highContrastDarkTheme = palettes.highContrastDark;

export const useTheme = () => {
  const { settings, systemTheme } = useThemeContext();

  // Get font size multiplier
  const getFontSizeMultiplier = (): number => {
    switch (settings.fontSize) {
      case 'small':
        return 0.875;  // 87.5% - slightly smaller for compact view
      case 'large':
        return 1.25;   // 125% - significantly larger for accessibility
      default:
        return 1.0;    // 100% - default size
    }
  };

  // Scale font size based on accessibility settings
  const scaleFontSize = (baseSize: number): number => {
    return Math.round(baseSize * getFontSizeMultiplier());
  };

  // Determine current theme based on settings
  const getCurrentTheme = (): 'light' | 'dark' => {
    if (settings.themeMode === 'auto') {
      return systemTheme;
    }
    return settings.themeMode === 'dark' ? 'dark' : 'light';
  };

  const currentTheme = getCurrentTheme();

  // Get theme colors based on current theme and high contrast setting
  const getThemeColors = (): ThemeColors => {
    if (settings.highContrast) {
      return currentTheme === 'dark'
        ? palettes.highContrastDark
        : palettes.highContrastLight;
    }
    return currentTheme === 'dark' ? palettes.dark : palettes.light;
  };

  const colors = getThemeColors();

  // Font styles with accessibility scaling
  const fonts = {
    xsmall: scaleFontSize(10),
    tiny: scaleFontSize(typeScale.micro),
    small: scaleFontSize(typeScale.caption),
    bodySmall: scaleFontSize(typeScale.bodySmall),
    medium: scaleFontSize(typeScale.body),
    large: scaleFontSize(typeScale.subheading),
    xlarge: scaleFontSize(typeScale.heading),
    xxlarge: scaleFontSize(typeScale.title),
    xxxlarge: scaleFontSize(typeScale.display),
    huge: scaleFontSize(38),
  };

  // Common spacing values
  const spacing = {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32,
    xxl: 48,
  };

  // Common border radius values
  const borderRadius = {
    sm: 6,
    md: 10,
    lg: 14,
    xl: 18,
    xxl: 24,
    round: 999,
  };

  return {
    colors,
    fonts,
    spacing,
    borderRadius,
    isDark: currentTheme === 'dark',
    isHighContrast: settings.highContrast,
    scaleFontSize,
  };
};
