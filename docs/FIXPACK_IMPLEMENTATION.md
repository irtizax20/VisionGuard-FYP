# VisionGuard — Fix Pack Implementation Brief (for Antigravity)

> **How to use this:** Hand **one section at a time** to the Antigravity agent. After each section, build (`npx expo run:android`) and verify on the phone, **then** do the next. Do NOT batch all 8 fixes at once — if something breaks, you'll know exactly which fix caused it.
>
> This targets the **base** project (the GitHub `master` zip). All file paths are exact.
> **Arena is the backup** for any error Antigravity can't resolve — paste the error here and it gets fixed the same way.

---

## PREREQUISITES — do these FIRST, or the app won't run

### P1 — `signup.tsx` missing Fragment (blocks the JS bundle)
`app/(auth)/signup.tsx` has **two root elements** in its `return` (a `<KeyboardAvoidingView>` and, after it, the `{verificationToken && (<ParentAuthModal …/>)}` block). JSX allows only one root, so wrap the return body in a Fragment:
- **After** the line `return (`, add one line: `    <>`  (4 spaces + `<>`)
- **Before** the final `  );` of that component — the `);` that comes right after the `<ParentAuthModal … />` / `)}` block (the one just below the `// Keep status as pending so they can re-open the modal` comment) — add one line: `    </>`

**Verify:** `npx expo run:android` bundles with **no** `signup.tsx` SyntaxError.

### P2 — `expo-linear-gradient` (version mismatch → native crash)
The base `package.json` does **not** list `expo-linear-gradient`, but the code imports it. Install the **SDK-matched** version — **do NOT use plain `npm install`** (that grabs a version whose Kotlin expects a newer Expo API and crashes at runtime):
```
npx expo install expo-linear-gradient
```
**Verify:** `node -p "require('./node_modules/expo-linear-gradient/package.json').version"` prints a **14.x** (not a 5x.x).

### P3 — `.env` (7 Firebase vars — required at load)
Create `.env` in the **project root** (it is gitignored, so it's not in the zip — these are the exact values):
```
FIREBASE_API_KEY=AIzaSyDM0pbu8ye7xKADzRbK8EMdBdmFGvej2u0
FIREBASE_AUTH_DOMAIN=vision-guard-f0daa.firebaseapp.com
FIREBASE_PROJECT_ID=vision-guard-f0daa
FIREBASE_STORAGE_BUCKET=vision-guard-f0daa.firebasestorage.app
FIREBASE_MESSAGING_SENDER_ID=1037048435719
FIREBASE_APP_ID=1:1037048435719:web:1b171dbfbaa0d75addc6a2
FIREBASE_MEASUREMENT_ID=G-5E723L1J59
```
Without this, `firebase/firebaseConfig.ts` throws on startup.

> **Baseline gate:** after `npm install --legacy-peer-deps` + P1–P3, `npx expo run:android` should launch the app on the phone. **Only proceed to the fixes once the baseline runs.**

---

## STEP A — New UI components + theme (additive, build-safe)
> These aren't referenced by anything yet, so adding them can't break the build. Do all of A, then build.

### A1 · `constants/Theme.ts` (NEW)
Design-system tokens (plain exported consts). Include:
- `Spacing`: xs 4, sm 8, md 12, lg 16, xl 24, xxl 32, xxxl 48
- `Typography`: displayLg {40,800}, displayMd {32,700}, h1 {28,700}, h2 {22,700}, h3 {18,600}, body {16,400}, bodySm {14,400}, bodyBold {16,600}, caption {12,500}, captionUpper {11,700,uppercase}, statLg {48,800}, statMd {32,700}
- `Radius`: sm 8, md 12, lg 16, xl 24, pill 999
- `Gradients` (arrays of hex): primary `['#6366F1','#8B5CF6']`, accent `['#06B6D4','#3B82F6']`, hero `['#6366F1','#8B5CF6','#EC4899']`, success `['#10B981','#059669']`, warning `['#F59E0B','#D97706']`, danger `['#EF4444','#DC2626']`, card `['#151B2C','#1E2540']`, darkBg `['#0B0F1A','#151B2C']`
- `Colors.dark`: bg `#0B0F1A`, surface `#151B2C`, surfaceElevated `#1E2540`, border `#252B45`; `Colors.light`: bg `#FAFAFE`, surface `#FFFFFF`, border `#E5E7EB`
- `Health`: good `#10B981`, warning `#F59E0B`, bad `#EF4444`
- `Animation`: fast 150, normal 250, slow 400, spring `{damping:14, stiffness:120}`

### A2 · `constants/Colors.ts` (MODIFY)
Add the premium palette (brand, health good/warning/bad, dark + light surfaces) as named exports. **Keep every export the existing screens already import** — additive only, so nothing else breaks.

### A3 · `components/GradientCard.tsx` (NEW)
Reusable card with a `LinearGradient` background (expo-linear-gradient).
Props: `gradient` ('primary'|'accent'|'success'|'warning'|'danger'|'hero'|'card'|'darkBg'), `glow` ('purple'|'cyan'|'none'), `onPress?`, `padding?`, `borderRadius?`, `style?`, `children`.
`glow` adds a colored `shadow`/`elevation` (glowPurple / glowCyan). If `onPress` is set, wrap in `TouchableOpacity` (or Pressable).

### A4 · `components/AnimatedButton.tsx` (NEW)
Spring-animated button (react-native-reanimated) + haptics (expo-haptics on press).
Props: `title`, `variant` ('primary'|'accent'|'success'|'danger'|'ghost'), `size` ('sm'|'md'|'lg'), `icon?`, `onPress`, `disabled?`.

### A5 · `components/EyeIcon.tsx` (NEW)
Animated brand eye logo (react-native-reanimated, **no SVG dependency**).
Props: `size`, `glowing?`, `blinking?`. Idle = calm breathing; `blinking` = periodic lid close.

### A6 · `components/SmartNotification.tsx` (NEW)
In-app toast. `forwardRef` + `useImperativeHandle` exposing `show({ title, message, type })` where `type` is 'info'|'success'|'warning'|'error'. Non-intrusive, auto-dismiss (~3.5s), slide/fade via reanimated. Mounted once in `_layout.tsx` (see C1).

**Build after Step A** (should still run — nothing references these yet). Continue.

---

## STEP B — New logic services + session (additive, build-safe)
> Also not wired yet. Do all of B, then build.

### B1 · `services/DistanceCalculator.ts` (NEW)
Fixes jumpy distance. A class:
- Rolling **median over the last 5 frames** (median > mean; ignores outliers)
- **Confidence score** from the standard deviation of recent measurements
- **IPD reference**: 63 mm (adult) / 55 mm (child); `setUserAge(age)` to choose
- **Sanity bounds**: reject any measurement `< 10 cm` or `> 150 cm` as a detection error
- `measure({ leftEye, rightEye }) → { distanceCm, confidence, isTooClose }`

### B2 · `services/NotificationService.ts` (NEW)
Fixes spammy/late/disturbing notifications. Wraps expo-notifications:
- **Per-category cooldowns**: `distance` 5 min, `blink` 20 min, etc.
- **Adaptive cooldown**: if the user dismisses 2+ in a row, double the cooldown
- **Quiet hours** 10 pm–7 am: still show, but silent + no vibration
- **Android channels** with `IMPORTANCE_HIGH / DEFAULT / LOW`
- **Reset on engagement** (tapping the notification resets the dismiss count)
- API: `await NotificationService.notify({ category, title, body })`

### B3 · `services/ParentChildService.ts` (NEW)
Fixes the broken child→parent flow (was using one-time `getDoc`). Use live `onSnapshot`:
- `requestParentApproval()` → creates `pending_approvals/{childUid}`
- `subscribeToParentApprovals()` → live query of pending requests
- `approveChild()` → updates user docs + deletes the pending doc
- `rejectChild()` → updates flags
- `subscribeToChildStatus()` → live update of the child's own user doc
- **Register every listener with `SessionCleanup`** (B4) so it auto-detaches on logout.

### B4 · `utils/SessionCleanup.ts` (NEW)
Fixes data bleeding between users. A single `runFullLogout()` that:
- Wipes the app's AsyncStorage keys
- Detaches all registered Firestore `onSnapshot` listeners
- Resets React context state
Provide a small registry: `registerListener(unsub)` + `unregisterAll()` that services use.

### B5 · `contexts/SessionManager.tsx` (NEW)
Replaces scattered `onAuthStateChanged` with **one** that detects a user change and:
- runs `SessionCleanup.runFullLogout()` on sign-out / user-switch
- re-initializes for the new user
Expose `<SessionManager>` provider + a `useSession()` hook.

**Build after Step B** (still safe). Continue.

---

## STEP C — Wire the JS (modify existing; this is where it goes live)
> ⚠️ This is where imports of the new files resolve. If Metro reports **"Cannot find module …"** or **"export 'X' was not found in …"**, it's a wiring/name mismatch — paste the exact error and it gets fixed.

### C1 · `app/_layout.tsx` (MODIFY)
Wrap the app's existing providers with `<SessionManager>` (from `contexts/SessionManager`) and keep `<ScreenTimeProvider>`. Mount `<SmartNotification ref={…} />` once here. Preserve the existing `gesture-handler` / `SafeArea` / expo-router structure.

### C2 · `contexts/ScreenTimeContext.tsx` (MODIFY)
Fix lifecycle/race conditions: start/stop screen-time tracking on mount/unmount **and** app foreground/background; clean up listeners properly. Keep the public `useScreenTime()` API stable so existing screens don't change.

### C3 · `app/index.tsx` (MODIFY)
Rebuild the landing as the premium hero: full-bleed `LinearGradient` (`Gradients.hero`), brand `EyeIcon`, headline, a stat/feature row of `GradientCard`s, and the primary CTA as `AnimatedButton`. Use `Spacing`/`Typography` tokens from `Theme`.

### C4 · `app/blink-test.tsx` (MODIFY) — *"blink-test showed a still image"*
Replace the static placeholder with a real `<CameraView facing="front" active={isDetecting}>` (expo-camera) as a **mirror preview only** — the existing native ML Kit `BlinkDetectionService` remains the detection brain (the camera does **not** process frames itself). Add an animated **scan-line overlay** + **face outline**, and a header toggle to hide the preview.

### C5 · `app/lock-screen.tsx` (MODIFY)
Better lock-screen UI (hero gradient, `EyeIcon`, clear reason + remaining-time), and make sure it renders reliably when the 2-hour trigger fires.

### C6 · wire distance + notifications into detection (MODIFY)
In the service that computes distance (likely `services/BlinkDetectionService.ts`):
- Replace the raw single-frame distance with `DistanceCalculator.measure(...)` (B1); only alert when `confidence > 0.6 && isTooClose`
- Route alerts through `NotificationService.notify({ category: 'distance' | 'blink', … })` (B2) instead of direct `Notifications.scheduleNotificationAsync`

### C7 · ML Kit ACCURATE face (MODIFY)
Wherever the ML Kit `FaceDetectorOptions` are built (native face helper / blink module), set:
```kotlin
.setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
.setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
.setClassificationMode(FaceDetectorOptions.CLASSIFICATION_MODE_ALL)
.setMinFaceSize(0.15f)
.enableTracking()
```
(Optional JS: briefly raise screen brightness via expo-brightness during low-light detection.)

### C8 · centralize logout (MODIFY)
Wherever the app calls sign-out, replace it with `await SessionCleanup.runFullLogout()` (or the SessionManager logout action) so no data bleeds between users.

**Build + test after Step C** — the visual upgrade and session/parent flows should be live. Verify: landing hero · live blink camera · lock screen · child→parent updates live · logout doesn't bleed. **Stop and commit here before Step D (native).**

---

## STEP D — Native: 2-hour lock + boot (FULL native rebuild)
> ⚠️ **Namespace first.** The base Android package is `com.wajahat001.blinkfit`. Decide **before** dropping the `.kt` files:
> - **Option 1 (fastest for this backup build):** keep `com.wajahat001.blinkfit` — drop the files under the existing path, no rename.
> - **Option 2 (matches app.json):** reconcile the whole package to `com.irtiza001.visionguard` (namespace in `android/app/build.gradle` + `AndroidManifest` `package` + every `.kt` `package` line + the java folder path) **first**.
> Tell Arena which, and the exact steps get provided.

### D1 · `android/app/src/main/java/com/wajahat001/Blinkfit/ScreenTimeService.kt` (REPLACE)
- `AlarmManager.setExactAndAllowWhileIdle` for the exact 2 h wakeup (the only API that survives Doze/Idle)
- Persist `startTimestamp` in SharedPreferences (survives process kill; on restart, recompute remaining time)
- Return `START_STICKY` (restart with null intent if killed)
- Override `onTaskRemoved` → reschedule via AlarmManager ~2 s later
- Pair with a `ScreenLockAlarmReceiver` that checks screen-on, then shows the lock overlay
- (Demo tip: temporarily set `DEFAULT_BREAK_INTERVAL_MS = 2 * 60 * 1000L` to test in 2 minutes.)

### D2 · `android/app/src/main/java/com/wajahat001/Blinkfit/BootReceiver.kt` (NEW)
`RECEIVE_BOOT_COMPLETED` → restart the screen-time service after reboot if tracking was enabled.
(Also add `ScreenLockAlarmReceiver.kt` if the pack includes it.)

### D3 · `android/app/src/main/AndroidManifest.xml` (MODIFY)
Add permissions: `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM` (+ `USE_EXACT_ALARM`), `FOREGROUND_SERVICE`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`. Register `BootReceiver` + `ScreenLockAlarmReceiver`.
> On first launch, prompt the user to **disable battery optimization** (`Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) — required on aggressive OEMs; no way around the user opt-in.

**Build after Step D** — full native recompile. Test: lock fires (2-min demo value) · survives background · survives reboot.

---

## Summary — 8 fixes → steps

| # | Fix | Step | Type |
|---|-----|------|------|
| 1 | Live blink camera | C4 | modify |
| 2 | Distance smoothing (IPD) | B1 + C6 | new + modify |
| 3 | 2-hour lock trigger | D1 + D2 + D3 | native |
| 4 | Notification cooldown / quiet | B2 + C6 | new + modify |
| 5 | ML Kit ACCURATE face | C7 | modify |
| 6 | Child→parent live (onSnapshot) | B3 | new |
| 7 | Session no cross-login bleed | B4 + B5 + C8 | new + modify |
| 8 | Background service survival + boot | D1 + D2 | native |

**Do NOT replace** (keep originals): `firebase/firebaseConfig.ts`, `google-services.json`, `app.json` / `app.config.js`, `package.json`, `.env`.
