/**
 * NotificationService.ts
 * 
 * Provides intelligent, adaptive notification throttling and channel management:
 * 1. Category cooldowns (distance alerts max once per 5 min, blink alerts max once per 15 min).
 * 2. Adaptive cooldown doubling if previous alerts are repeatedly dismissed.
 * 3. Quiet hours logic (10 PM - 7 AM) suppresses vibration and sound for bedtime comfort.
 * 4. Distinct Android notification priority channels.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export type NotificationCategory = 'distance' | 'blink' | 'screen_time' | 'break';

interface NotifyOptions {
  category: NotificationCategory;
  title: string;
  body: string;
  data?: Record<string, any>;
}

class NotificationService {
  private lastFired: Record<NotificationCategory, number> = {
    distance: 0,
    blink: 0,
    screen_time: 0,
    break: 0,
  };

  // Cooldown durations in milliseconds. These mirror the shared screen-time
  // schedule: distance checks every 30 minutes, breaks every hour.
  private baseCooldowns: Record<NotificationCategory, number> = {
    distance: 30 * 60 * 1000,
    blink: 15 * 60 * 1000,    // 15 minutes
    screen_time: 60 * 60 * 1000, // 60 minutes
    break: 60 * 60 * 1000,    // 60 minutes
  };

  private dismissCount: Record<NotificationCategory, number> = {
    distance: 0,
    blink: 0,
    screen_time: 0,
    break: 0,
  };

  constructor() {
    this.setupChannels();
  }

  private async setupChannels(): Promise<void> {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('visionguard-high', {
        name: 'VisionGuard Critical Alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#EF4444',
      });

      await Notifications.setNotificationChannelAsync('visionguard-default', {
        name: 'VisionGuard Eye Health Reminders',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 150, 150],
        lightColor: '#6366F1',
      });

      await Notifications.setNotificationChannelAsync('visionguard-quiet', {
        name: 'VisionGuard Quiet Reminders',
        importance: Notifications.AndroidImportance.LOW,
        enableVibrate: false,
        sound: undefined,
      });
    }
  }

  private isQuietHours(): boolean {
    const hour = new Date().getHours();
    return hour >= 22 || hour < 7; // 10 PM to 7 AM
  }

  public recordDismissal(category: NotificationCategory): void {
    this.dismissCount[category] = (this.dismissCount[category] || 0) + 1;
  }

  public recordEngagement(category: NotificationCategory): void {
    this.dismissCount[category] = 0;
  }

  public async notify(options: NotifyOptions): Promise<boolean> {
    const { category, title, body, data } = options;
    const now = Date.now();

    // Calculate adaptive cooldown (doubles if dismissed twice or more)
    const multiplier = this.dismissCount[category] >= 2 ? 2 : 1;
    const effectiveCooldown = this.baseCooldowns[category] * multiplier;

    if (now - this.lastFired[category] < effectiveCooldown) {
      console.log(`[NotificationService] Suppressed ${category} alert due to cooldown`);
      return false;
    }

    const quiet = this.isQuietHours();
    const channelId = quiet
      ? 'visionguard-quiet'
      : category === 'break' || category === 'distance'
      ? 'visionguard-high'
      : 'visionguard-default';

    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data: { ...data, category },
          sound: !quiet,
          vibrate: quiet ? undefined : [0, 250, 250, 250],
          priority: quiet
            ? Notifications.AndroidNotificationPriority.LOW
            : Notifications.AndroidNotificationPriority.HIGH,
        },
        trigger: null, // Send immediately
      });

      this.lastFired[category] = now;
      return true;
    } catch (error) {
      console.error('[NotificationService] Failed to schedule notification:', error);
      return false;
    }
  }
}

export default new NotificationService();
