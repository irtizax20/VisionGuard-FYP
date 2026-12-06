# VisionGuard feature notes

This document explains how the new care, assistant, doctor, rewards and parental
features are put together, plus the platform limits you need to know for the FYP
demo and report.

## 1. Design system

- `constants/design.ts` defines the palette, type scale, weights and card
  elevation for light, dark and high-contrast modes.
- `hooks/useTheme.ts` exposes those tokens with the existing accessibility
  font-size setting, so every screen scales consistently.
- The home, activities, exercise, assistant, doctor and parent screens use
  Ionicons and real UI elements instead of emoji. Emoji remaining in the
  codebase are console log markers only.

## 2. Guided activities and exercise screens

Routes:

| Route | Purpose |
| --- | --- |
| `/activities` | Care hub with one Start button per activity |
| `/eye-exercise` | List of the seven guided routines |
| `/exercise/[id]` | Dedicated timer + animated guide for one routine |
| `/rest-break` | Standalone 20-20-20 reset |

- Exercise definitions and animated guides live in
  `components/ExerciseGuide.tsx` (Animated API + Ionicons, no emoji).
- The dedicated `/exercise/[id]` screen starts the native camera verification
  through `VisionGuardOverlayService.startExerciseVerification()`. The progress
  bar only advances while the front camera can verify the action, and turns red
  with a coaching message whenever it cannot. The screen polls
  `getExerciseProgress()` every 500 ms.
- Verification rules: palming needs closed eyes (or a covered camera after the
  face was seen), the blink burst counts real blinks, near-far needs measured
  distance changes, figure-8/eye-rolling need open eyes with a steady head, and
  20-20-20 needs the user to look away from the screen.
- Backgrounding the app banks the verified segment and pauses; it cannot earn
  points unattended. A forced routine also consumes the hardware back button.
- Completion writes a document to the `eyeExercises` collection, calls
  `EyeHealthHistoryService.recordExercise()` and awards points through
  `RewardService.award('eye_exercise')`.

## 3. Rewards

- `services/RewardService.ts` is a local-first points/streak engine backed by
  AsyncStorage.
- Actions: guided exercise (15), blink check (10), enforced break (20),
  20-20-20 reset (5) and daily check-in (5).
- Each action awards points once per calendar day. The streak increments on
  consecutive active days.
- `contexts/RewardsContext.tsx` shares the state with screens and mirrors the
  totals to the user document (`carePoints`, `careStreak`) so the parent
  dashboard can display them.

## 4. Nearby eye doctors

- `services/PlacesService.ts` calls the Google **Places API (New)**
  `places:searchText` endpoint with a `locationBias` circle and a field mask
  for name, address, coordinates, rating, phone, website, Maps URL and opening
  hours.
- `app/eye-doctors.tsx` requests device location, asks Places for nearby eye
  care, maps the results into the existing card model and computes distance.
- If no API key is configured, or the request fails, the screen falls back to
  the curated Islamabad/Rawalpindi directory, so the demo always works offline.
- A banner tells the user which source is active.

### Setup

1. Enable **Places API (New)** in Google Cloud for `vision-guard-f0daa`.
2. Create an API key and restrict it to the Android package
   `com.wajahat001.blinkfit`, your release SHA-1, and the Places API.
3. Add `GOOGLE_PLACES_API_KEY=...` to `.env`.
4. `app.config.js` exposes it as `expo.extra.googlePlacesApiKey`.

For a public release, proxy Places through a Cloud Function and keep the key
server-side. A client-side key is visible in the APK.

### What Google can and cannot provide

Places returns clinic-level data: clinic name, address, coordinates, rating,
phone, website, Maps link and opening hours. It does **not** expose individual
doctor names or doctor-level sub-specialties. The app labels clinic-level
specialisation and keeps the named consultants in the bundled directory.

## 5. Aria, the in-app assistant

- `app/assistant.tsx` is an offline, rule-based assistant with quick prompts,
  voice output (`expo-speech`) and one-tap actions that deep-link into the app.
- `components/AssistantAvatar.tsx` is a lightweight animated avatar (blinking
  eyes, speaking mouth). It appears on the home screen and in the assistant.
- `buildReply()` maps intents (strain, exercises, doctors, screen time, points,
  breaks) to answers using live context from `ScreenTimeContext` and
  `RewardsContext`.

### Upgrade path to a photoreal streaming avatar

1. Create a conversation session on Tavus, HeyGen or D-ID from a small backend.
2. Render the returned conversation URL in a `react-native-webview`.
3. Replace `buildReply()` with a Gemini/OpenAI call that receives the user's
   screen time, fatigue and recent activity as a system prompt.
4. Add speech-to-text (`expo-av` / a native module) for voice input.
5. Keep the current avatar as the offline fallback.

## 6. Background monitoring and enforced rest

- `EnforcedBreakService.ts` tracks continuous usage. The schedule lives in one
  place, `constants/screenTimeSchedule.ts`: a distance reminder every **30
  minutes** of continuous use, a break reminder every **60 minutes**, an enforced
  rest after **2 hours**, and a rest duration of **5 minutes**. A background (or
  screen-off) break of **5 minutes or more** resets the continuous-use clock.
  Every app launch starts a fresh usage window, so signing in can never inherit
  an old timer.
- The native `ScreenTimeService` mirrors the same numbers and runs an independent
  wall-clock continuous-use clock for device-wide coverage. Elapsed time is
  recomputed from absolute timestamps, so backgrounding, app switching, screen
  off and doze do not stop or fast-forward the clock. An `AlarmManager` check
  wakes the service at the next reminder/lock boundary, `BootReceiver` restores
  the armed state after a reboot, and `ScreenStateReceiver` pauses the clock
  while the screen is off. It is **armed only after sign-in** by
  `NativeScreenTrackingService.setEnforcedBreakArmed(true)`, and disarmed on
  sign-out, so the boot-started service cannot cover the login screen.
- `components/BlackoutOverlay.tsx` is a non-dismissible modal: it swallows
  swipes with a PanResponder, intercepts the hardware back button, hides the
  status bar and only releases when the timer ends. Completing the rest awards
  points and resets the usage clock.
- The native `ScreenLockView` rest overlay is touch- and key-consuming, hides
  the system bars, keeps the screen awake and restores itself if the app process
  is killed mid-rest. Home/Recents cannot be fully blocked by a normal overlay;
  use the device-admin lock for an unlock-proof rest.
- The rest duration is 5 minutes in normal mode and 30 seconds in presentation
  demo mode. Demo mode compresses the reminder/lock schedule 60x (distance 30 s,
  break 60 s, lock 2 min) and is mirrored to the native service
  (`setEnforcedBreakDemoMode`), so the real non-dismissible lock uses the same
  demo timings.
- A hidden `OVERRIDE` input remains in `__DEV__` builds only, for development
  testing. Release builds have no unlock button.
- Native monitoring (`VisionGuardOverlayService`, `ScreenTimeService`,
  `BlinkDetectionHelper`) tracks foreground app usage, screen distance, blink
  behaviour, fatigue, redness and drowsiness continuously. Readings are written
  to a shared preferences store and polled by `MonitoringContext`, which also
  feeds `EyeHealthHistoryService` for the reports.
- On Android the overlay foreground service can stay active outside the app,
  so proximity, blink and drowsiness alerts keep working while other apps are
  open. Camera permission and "Display over other apps" are required.

## 7. Parent dashboard

- `app/(tabs)/ParentDashboard.tsx` subscribes to children linked by parent
  email, shows live screen time, eye health score, blink stats, exercises,
  reward points and a 24-hour activity feed.
- Controls: lock/unlock a device, lock all devices, toggle a daily screen-time
  limit and slider, pause connectivity, and open a per-child report.
- `app/parent-report.tsx` renders a read-only 7-day report with screen time,
  care points, blink sessions, exercise completions and status rows.
- Blink checks write a dated row to `blinkSessions`, and exercises, blink checks
  and completed rests write to `activityLog` with the child's `parentUid`, so
  the guardian feed and blink summary show real activity instead of placeholders.
- `app/_layout.tsx` listens to the child's user document. `isLocked` redirects
  to the lock screen and `networkPaused` shows `NetworkPausedOverlay`.
- Guardian controls are also mirrored into the native `ScreenTimeService`:
  `setParentalLimit(enabled, hours)` enforces the daily limit every minute even
  when React Native is backgrounded, and `setParentalLock(true)` shows a
  parent-lock overlay with no countdown. Only the guardian clearing `isLocked`
  (or disabling the limit) removes it; a limit lock and a manual guardian lock
  are tracked separately so changing one never silently clears the other.

### Android limits you must state in the report

- A normal app **cannot silently switch Wi-Fi off**. The parent "Pause
  connectivity" control blocks the child app with a full-screen notice and
  offers a shortcut to the system Wi-Fi settings. True silent control needs
  device-owner/MDM provisioning.
- A normal app **cannot lock the whole phone** without device administrator
  access. Enable it in **Settings → Eye Rest Protection**; the app then calls
  `DevicePolicyManager.lockNow()` for guardian locks and mandatory rests. The
  user can still unlock with their PIN, but the rest overlay returns with the
  correct remaining time. Full kiosk mode still needs device-owner/MDM
  provisioning; see `docs/RUN_AND_DEVICE_ADMIN.md`.
- Turning the screen off, force-stopping the app or revoking permissions will
  stop enforcement on a consumer device. Document these as bypasses rather
  than claiming tamper-proof control.

### Deploying rules and indexes

`firestore.rules` now covers the report collections (`eye_health_daily`,
`eyeExercises`, `blinkSessions`, `activityLog`) and limits guardian updates to
`isLocked`, `screenTimeLimitEnabled`, `screenTimeLimitHours` and
`networkPaused`. `firestore.indexes.json` contains the composite indexes used by
the parent dashboard and report queries. Deploy both before testing on a device:

```powershell
npx --yes firebase-tools deploy --only firestore:rules,firestore:indexes
```

Index creation can take a few minutes. Until it finishes, the affected parent
queries fail with `failed-precondition` and the screen shows empty data.

## 8. Eye health reports

- `app/(tabs)/report.tsx` is the in-app report screen. It has a Day / Week /
  Month switcher, period navigation, a trend chart, tappable day chips and a
  date drill-down for any recorded day.
- Data comes from `services/EyeHealthHistoryService.ts`, which aggregates live
  monitoring samples into per-day summaries in AsyncStorage and mirrors them
  to the `eye_health_daily` collection on a best-effort basis.
- `utils/eyeHealthMetrics.ts` contains the pure scoring, date-key and summary
  logic covered by the test suite.
- The share button opens `app/report-export.tsx`, which renders the summary with
  `expo-print` into a real PDF named `VisionGuard_Eye_Report_<date>.pdf`. The
  file is written to the app's documents directory and handed to the system
  share sheet with `expo-sharing`, so it can be saved to Files/Drive or sent to a
  doctor. There is no browser or email fallback.
- The app icon, adaptive icon, splash icon and web favicon all use the supplied
  eye-shield emblem, resized into every Android density bucket and Expo asset.

## 9. Authentication

Face verification is no longer part of sign-up or sign-in. `Login.tsx`,
`signup.tsx`, `useAuth.ts` and `ProtectedRoute.tsx` authenticate with Firebase
Auth only, and `RegistrationService.ts` creates the Auth and Firestore records
directly. Legacy face screens remain as optional routes but are unreachable
from the main flow.

## 10. Verification checklist

```powershell
npm run type-check
npm test
```

Then on a device:

1. Sign up or sign in → confirm the app opens on Home without a face prompt.
2. Home → confirm the daily score, live monitoring and continuous-use cards,
   points and Aria card. Aria's welcome appears once per day.
3. Grant camera + overlay permission → live distance/blink/fatigue/redness
   readings update (the comfortable distance is **35 cm**), and the overlay
   service keeps running in other apps.
4. Home → Care activities → start an exercise → finish it → confirm points.
5. Settings → enable **Eye Rest Protection → Device Administrator**, then enable
   presentation demo mode → trigger blackout → confirm the overlay cannot be
   swiped away, the phone locks when admin is active, and the overlay releases
   after the demo duration.
6. Reports → switch Day/Week/Month, move between periods, tap a day, open a
   past date, and press **Download PDF report** → confirm a real `.pdf` file is
   saved and the system share sheet opens.
7. Parent account → open a linked child → toggle lock, pause connectivity and
   open reports.
8. Eye doctors → with a Places key present, confirm live results; without a
   key, confirm the bundled fallback banner.
