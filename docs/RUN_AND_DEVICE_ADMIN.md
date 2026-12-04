# Run, device admin and enforced rest

This guide covers the Android-only device administration used by VisionGuard's
mandatory rest breaks and guardian lock, plus the checks to run on a physical
device.

## What VisionGuard asks for

The app declares two narrow device-administrator policies in
`android/app/src/main/res/xml/device_admin.xml`:

| Policy | Why it is used |
| --- | --- |
| `force-lock` | Calls `DevicePolicyManager.lockNow()` when a mandatory rest starts or a guardian locks the child device. |
| `watch-login` | Lets Android report login events so the app can restore the rest state after the phone is unlocked. |

The app does **not** request password, wipe, camera or encryption policies. The
system confirmation screen explains this, and users can revoke access at any
time.

Device admin is not the same as device owner. A normal device-admin app can
lock the screen, but the user can still unlock it with their PIN. Full kiosk
mode that survives unlock and prevents uninstall requires device-owner (MDM)
provisioning; see the last section.

## Build and install

The device-admin module is native, so use a development build or the generated
APK, not Expo Go.

```powershell
npm install
node node_modules\typescript\bin\tsc --noEmit
npm.cmd test

cd android
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
.\gradlew.bat :app:assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

Package name: `com.wajahat001.blinkfit`.

## Enable device admin

1. Sign in to the Android app.
2. Open **Settings → Eye Rest Protection**.
3. Tap **Enable Device Administrator**.
4. On the Android screen, tap **Activate this device admin app**.
5. Return to VisionGuard. The row changes to **Active** automatically.

Use **Manage Device Administrator** to open Android's Security settings and
revoke access. **Lock Screen Now** tests the same `lockNow()` call used by the
guardian controls.

## Test the enforced rest lock

1. Settings → **Vision Guard Service** → enable **Presentation Demo Mode**.
2. Tap **Trigger Blackout Screen Now**.
3. Confirm the guided rest overlay covers the app and that Back/swipe does not
   dismiss it.
4. If device admin is active, the phone screen also locks. Unlock the phone;
   the overlay is still waiting with the remaining time.
5. Let the 30-second demo rest finish. The overlay releases and care points are
   awarded once.

Normal mode uses 2 hours of continuous use followed by a 5-minute rest. Demo
mode uses 2 minutes followed by 30 seconds. A 5-minute background break resets
the continuous-use clock, and a fresh app launch always starts from zero.

The native background clock follows the same rule and is armed only after
sign-in. Signing out disarms it and clears any pending rest, so the boot-started
service can never cover the login screen. If you force-stop the app during a
rest, the rest deadline is persisted and the overlay returns when the service
restarts (as long as "Display over other apps" is granted).

## Test the guardian lock

1. Sign in as a parent on another device and open **Parent Dashboard**.
2. Link a child account (parent email must match the child profile).
3. Toggle **Lock** on the child card.
4. The child app subscribes to `user/{childUid}` and immediately opens the lock
   screen. If device admin is active, the phone also locks.
5. Unlock the phone from the parent dashboard.

The child app must be running (foreground or a foreground service) and online
for the Firestore listener to receive the change. A force-stopped app cannot be
woken by a normal Firestore listener; that is an Android platform limit.

## Remove device admin

- In VisionGuard: **Settings → Eye Rest Protection → Manage Device
  Administrator**, then turn VisionGuard off.
- Or Android **Settings → Security → Device admin apps → Vision Guard**.

Removing admin access does not uninstall the app or delete data. Enforced rest
still works inside the app; only the whole-phone lock stops.

## Known limits (state these in the report)

- A normal app cannot silently turn Wi-Fi on or off on Android 10+. The parent
  "pause connectivity" control blocks the child app and offers a settings
  shortcut; true silent control needs device owner/MDM.
- A device-admin lock is a normal lock screen. A user with the PIN can unlock
  it, but VisionGuard restores the rest overlay with the correct remaining time.
- Force-stopping the app, revoking camera/overlay permissions, or uninstalling
  it stops enforcement. Device-owner provisioning is required for a
  tamper-resistant kiosk.
- Battery optimisation can stop the foreground service on some OEM builds.
  Set VisionGuard to **Unrestricted** in Android battery settings.

## Optional: device-owner / kiosk provisioner

Only use this on a disposable emulator or a factory-reset test device. It
removes existing accounts and is not reversible without a factory reset.

```powershell
adb shell dpm set-device-owner com.wajahat001.blinkfit/.VisionGuardDeviceAdminReceiver
```

After provisioning, Android treats VisionGuard as the device policy controller.
A true kiosk still needs lock-task mode (`startLockTask()`) and a policy for
which apps are allowed; the current FYP build uses the narrower device-admin
flow so the demo remains safe and reversible.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| "Enable Device Administrator" does nothing | Build the native APK; Expo Go has no `DeviceAdmin` module. Check `adb logcat` for `VisionGuardDeviceAdmin`. |
| Status stays "Not enabled" | Return to the app from the system screen; the status refreshes on `AppState` active. Pull down to refresh or reopen Settings. |
| Blackout appears but phone does not lock | Device admin is not active, or the test device is running the app in a work profile. |
| Parent lock does not reach the child | Both devices online, child app not force-stopped, and Firestore rules deployed. |
| Permission denied on parent controls | Deploy the current `firestore.rules`; guardian updates are limited to `isLocked`, `screenTimeLimitEnabled`, `screenTimeLimitHours` and `networkPaused`. |
