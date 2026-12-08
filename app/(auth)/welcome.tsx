import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import ServiceInitializer from '../../services/ServiceInitializer';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';

const { width } = Dimensions.get('window');

export default function WelcomeScreen() {
  const router = useRouter();
  const { colors, fonts, spacing, isDark, isHighContrast } = useTheme();
  const [initializing, setInitializing] = useState(false);

  const glass = useMemo(
    () => getGlassTokens(isDark, colors, isHighContrast),
    [isDark, colors, isHighContrast],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          backgroundColor: colors.background,
        },
        scroll: { flexGrow: 1, justifyContent: 'center' },
        contentContainer: {
          alignItems: 'center',
          paddingHorizontal: spacing.xl,
          paddingVertical: spacing.xxl,
          width: '100%',
        },
        iconContainer: {
          width: 132,
          height: 132,
          borderRadius: 66,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.successSoft,
          borderWidth: 1,
          borderColor: glass.border,
          marginBottom: spacing.xl,
        },
        title: {
          fontSize: fonts.xxlarge,
          fontWeight: '800',
          color: colors.text,
          marginBottom: spacing.sm,
          textAlign: 'center',
        },
        subtitle: {
          fontSize: fonts.medium,
          color: colors.textSecondary,
          marginBottom: spacing.xl,
          textAlign: 'center',
          lineHeight: 22,
        },
        featuresContainer: {
          width: '100%',
          gap: 12,
          marginBottom: spacing.xl,
        },
        featureItem: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 14,
          paddingHorizontal: spacing.md,
          borderRadius: 18,
          minHeight: 56,
        },
        featureText: {
          fontSize: fonts.medium,
          color: colors.text,
          marginLeft: spacing.md,
          fontWeight: '600',
        },
        okayButton: {
          backgroundColor: colors.primary,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          paddingVertical: 16,
          paddingHorizontal: 40,
          borderRadius: 999,
          width: Math.min(width * 0.8, 360),
          minHeight: 52,
          shadowColor: glass.shadowColor,
          shadowOffset: glass.shadowOffset,
          shadowOpacity: glass.shadowOpacity,
          shadowRadius: glass.shadowRadius,
          elevation: 5,
        },
        disabledButton: {
          opacity: 0.6,
        },
        buttonText: {
          color: colors.textOnPrimary,
          fontSize: fonts.medium,
          fontWeight: '700',
        },
      }),
    [colors, fonts, spacing, glass, isDark],
  );

  const handleOkayPress = async () => {
    setInitializing(true);

    try {
      console.log('Initializing services from welcome screen…');
      const serviceInitializer = ServiceInitializer.getInstance();
      await serviceInitializer.initializeServices();
      console.log('Services initialized successfully');

      // Navigate to the home screen.
      router.replace('/(tabs)/Main');
    } catch (error) {
      console.error('Service initialization failed:', error);
      // Navigate anyway so setup problems never trap the user here.
      router.replace('/(tabs)/Main');
    }
  };

  const features: { icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
    { icon: 'eye-outline', label: 'Track screen time' },
    { icon: 'fitness-outline', label: 'Guided eye exercises' },
    { icon: 'shield-checkmark-outline', label: 'Secure and private' },
  ];

  return (
    <View style={styles.container}>
      <AmbientBackdrop />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.contentContainer}>
          {/* Success icon */}
          <View style={styles.iconContainer}>
            <Ionicons name="checkmark-circle" size={72} color={colors.success} />
          </View>

          {/* Welcome message */}
          <Text style={styles.title}>Welcome to VisionGuard</Text>
          <Text style={styles.subtitle}>Your eye health journey starts now.</Text>

          {/* Feature highlights */}
          <View style={styles.featuresContainer}>
            {features.map(feature => (
              <GlassSurface
                key={feature.label}
                variant="card"
                blur={false}
                radius={18}
                contentStyle={styles.featureItem}
              >
                <Ionicons name={feature.icon} size={24} color={colors.primary} />
                <Text style={styles.featureText}>{feature.label}</Text>
              </GlassSurface>
            ))}
          </View>

          {/* Continue button */}
          <TouchableOpacity
            style={[styles.okayButton, initializing && styles.disabledButton]}
            onPress={handleOkayPress}
            disabled={initializing}
            accessibilityRole="button"
            activeOpacity={0.85}
          >
            {initializing ? (
              <>
                <ActivityIndicator color={colors.textOnPrimary} size="small" style={{ marginRight: 10 }} />
                <Text style={styles.buttonText}>Setting up…</Text>
              </>
            ) : (
              <>
                <Text style={styles.buttonText}>Get started</Text>
                <Ionicons
                  name="arrow-forward"
                  size={22}
                  color={colors.textOnPrimary}
                  style={{ marginLeft: 10 }}
                />
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}
