/**
 * DeviceAdminService.ts
 *
 * JavaScript bridge for the native `DeviceAdmin` Android module.
 *
 * On Android, a normal app cannot lock the whole phone. Once the user grants
 * device-administrator access, `lockDevice()` calls DevicePolicyManager.lockNow()
 * which locks the screen exactly like the power button. Full kiosk mode that
 * cannot be unlocked still requires device-owner provisioning (see
 * docs/RUN_AND_DEVICE_ADMIN.md).
 *
 * On iOS/web every call resolves to false / not-supported so callers can stay
 * platform-agnostic.
 */

import { NativeModules, Platform } from 'react-native';

const { DeviceAdmin } = NativeModules;

const isAndroid = Platform.OS === 'android';
const isAvailable = isAndroid && !!DeviceAdmin;

class DeviceAdminService {
  /** True when the native module exists on this build. */
  get supported(): boolean {
    return isAvailable;
  }

  /** True when this app is currently an active device administrator. */
  async isAdminActive(): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.isAdminActive());
    } catch (error) {
      console.warn('DeviceAdmin.isAdminActive failed:', error);
      return false;
    }
  }

  /** True only on device-owner / fully managed (MDM) installs. */
  async isDeviceOwner(): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.isDeviceOwner());
    } catch (error) {
      console.warn('DeviceAdmin.isDeviceOwner failed:', error);
      return false;
    }
  }

  /**
   * Opens the system confirmation screen where the user grants device-admin
   * access. Resolves true when the intent was launched (not when granted).
   */
  async requestAdmin(): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.requestAdmin());
    } catch (error) {
      console.warn('DeviceAdmin.requestAdmin failed:', error);
      return false;
    }
  }

  /** Opens the system Security settings so the user can remove admin access. */
  async openAdminSettings(): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.openAdminSettings());
    } catch (error) {
      console.warn('DeviceAdmin.openAdminSettings failed:', error);
      return false;
    }
  }

  /**
   * Locks the screen immediately. Rejects (resolves false here) if admin access
   * has not been granted, so callers should check isAdminActive() first.
   */
  async lockDevice(): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.lockDevice());
    } catch (error) {
      console.warn('DeviceAdmin.lockDevice failed:', error);
      return false;
    }
  }

  /**
   * Best-effort Wi-Fi toggle. Android 10+ always rejects this because normal
   * apps can no longer change Wi-Fi state; use the system settings shortcut or
   * device-owner policy instead.
   */
  async setWifiEnabled(enabled: boolean): Promise<boolean> {
    if (!isAvailable) return false;
    try {
      return Boolean(await DeviceAdmin.setWifiEnabled(enabled));
    } catch (error) {
      console.warn('DeviceAdmin.setWifiEnabled failed:', error);
      return false;
    }
  }
}

export default new DeviceAdminService();
