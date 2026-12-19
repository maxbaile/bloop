# Bloop

**A fully offline iPhone companion for the WHOOP 4.0 strap, built with Expo and React Native.**

Bloop talks to the strap directly over Bluetooth, stores every second of data in SQLite on the phone and
computes sleep, Recovery, Strain, stress and HRV on the device. There is no account, no server and no
subscription. Nothing leaves the phone except what the user chooses to write to Apple Health.

> Independent project, not affiliated with or endorsed by WHOOP, Inc. Not a medical device: every score is an estimate.
> The app's interface is in French.

<p align="center">
  <img src="docs/screenshots/welcome.png" width="160" alt="Welcome screen" />
  <img src="docs/screenshots/home.png" width="160" alt="Home: sleep, Recovery and Strain dials" />
  <img src="docs/screenshots/sleep.png" width="160" alt="Sleep performance" />
  <img src="docs/screenshots/strain.png" width="160" alt="Day strain" />
  <img src="docs/screenshots/live.png" width="160" alt="Live heart rate" />
</p>
<p align="center"><sub>Screenshots from demo mode (simulated data).</sub></p>

## Highlights

- **Custom native module.** A small Swift CoreBluetooth module (`modules/whoop-ble`, Expo Modules API) handles
  scan, bonding, notifications and writes. Everything above the byte level is TypeScript.
- **Binary protocol in pure TypeScript.** Frame reassembly, CRC8 / CRC32, packet decoding and a whitelist of safe
  commands, covered by unit tests against frames captured from a real strap.
- **Loss-free sync.** A history block is acknowledged (which lets the strap erase it) only after it is committed to
  SQLite. A block with a bad CRC is never acknowledged; an unknown record format is kept raw before it is.
- **On-device analytics.** Sleep detection, a sleep-stage model fitted on polysomnography, HRV (RMSSD), Recovery,
  Strain, calories, stress and activity detection, all as pure functions with 230+ tests.
- **A smart alarm on the strap itself.** It vibrates even when the phone is far away or the app is closed, and moves
  earlier when the heart rate shows light sleep.
- **iOS integrations.** Live Activity with a wall-clock timer during workouts (`expo-widgets`), local notifications,
  and a write-only Apple Health export through a second native module (`modules/bloop-health`).
- **Demo mode.** A physiological simulator feeds the real analytics engine, so the whole app runs on a simulator
  without a strap.

## Stack

Expo SDK 58 · React Native 0.88 (New Architecture) · React 19 · TypeScript · Expo Router (native tabs) ·
expo-sqlite · Expo Modules API (Swift) · expo-widgets (Live Activities) · expo-notifications · Bun (tests, scripts).

## Architecture

```
modules/whoop-ble/      Swift (CoreBluetooth): scan, connect, notify, write. Nothing else.
modules/bloop-health/   Swift (HealthKit): write-only export.
src/lib/protocol/       WHOOP 4.0 protocol in pure TS: CRC8/CRC32, frames, reassembly, decoding, safe commands
src/lib/ble/            Lifecycle: bond → handshake → history sync (safe-trim) → keep-alive, smart alarm
src/lib/db/             SQLite: raw 1 Hz streams, R-R intervals, daily results, migrations
src/lib/analytics/      Pure algorithms: sleep and stages, HRV, Recovery, Strain, calories, stress, activities
src/lib/demo/           Physiological simulator for demo mode
src/app/                Screens (Expo Router)
tools/                  Read-only Mac capture and decoder, sleep-stage benchmark, motion analysis
```

Data flow: strap → `WhoopBle` (base64 bytes) → `Reassembler` → `parseFrame` → SQLite → `analyzeDay` → screens.

### Engineering notes

- **Destructive commands are impossible.** `commandFrame` rejects any opcode outside a whitelist (no force-trim,
  reboot or firmware update).
- **One handshake per connection.** Sending it again during a sync stalls the strap.
- **No timers for anything that must happen at night.** In the background, iOS can hold JavaScript timers for a
  very long time (a 3 s delay once lasted 42 min). Everything related to the alarm is driven by the strap's heart-beat
  stream and events instead.
- **Analytics are versioned.** Raising `ANALYTICS_VERSION` recomputes past days from the stored raw streams, so an
  algorithm fix applies to the whole history.

## Algorithms

All scores are transparent estimates built from published methods; WHOOP's own formulas are not public.

| Score | Method |
|---|---|
| Sleep | Actigraphy (stillness of the gravity vector) confirmed by heart rate. Lying awake at the start or end of the night is trimmed. Two sleeps of at least 1 h, less than 1 h apart, count as one with an awakening. A sleep of 3 h or more is a night, shorter is a nap; naps at an awake heart rate or mostly scored awake are dropped |
| Sleep stages | Small neural network over per-epoch features (HR relative to rolling baselines, HR variability, wrist movement, position in the night, and the same 10 and 30 min before and after), smoothed by a hidden-Markov transition matrix (Viterbi). On 31 polysomnography nights, each person unseen: 70 % agreement, Cohen's κ 0.52 (95 % interval 0.47–0.57). A wrist movement with a rise in HR is then an awakening. Deep and REM minutes are estimates. Method, limits and data: [docs/SLEEP-MODEL.md](docs/SLEEP-MODEL.md) |
| Sleep performance | Composite like WHOOP's: hours vs. need 60 %, consistency 15 %, efficiency 15 %, sleep stress 10 % (Bloop's weights) |
| Sleep need | Baseline (profile, then blended with the median of alarm-free nights) + previous day's strain + debt − naps |
| Night HRV | RMSSD over 5-min windows sliding by 30 s across sleep, weighted towards deep sleep and the end of the night, outliers removed (Tukey on log RMSSD) |
| Recovery | z-scores against a 30-day baseline: HRV 60 %, resting HR 20 %, sleep 15 %, mapped through a logistic to 0–100. Calibrates over 4 nights |
| Strain | Edwards TRIMP on % heart-rate reserve against the resting-HR baseline, log scale 0–21 |
| Calories | Keytel (2005) during effort, Mifflin–St Jeor at rest |
| Stress (0–3) | Per 5 minutes: HR vs. resting HR and HRV vs. baseline, excluding movement and effort |
| R-R quality | The 4.0 measures beats optically. Only R-R intervals within ±25 % of the same second's HR are kept, and RMSSD only compares truly consecutive beats |
| Respiratory rate | Respiratory sinus arrhythmia: dominant frequency of the R-R tachogram (0.1–0.45 Hz) per 2-min window of sleep |
| Health monitor | Resting HR, HRV, respiratory rate and skin temperature against the last 30 nights |
| Journal | Mean Recovery difference between "yes" and "no" days for each logged behaviour |

## Smart alarm

The alarm is programmed **on the strap** (`SET_ALARM_TIME`), so it fires without the phone. Three modes: exact time,
light sleep, and sleep goal (wake as soon as 100 %, 85 % or 75 % of the night's sleep need is reached).

While the phone stays connected, Bloop watches the heart rate inside the wake window. When the median of the last
3 minutes rises clearly above the floor of the last hour (light sleep, REM or a micro-arousal), it moves the strap's
alarm to 20 s from now. Once it has rung, the planned time is re-armed as a backup until the app is opened.

## Running it

Bluetooth needs a **development build on a physical iPhone** (not Expo Go, not a simulator). Demo mode runs anywhere.

```bash
bun install
bunx expo run:ios --device      # local build on a cabled iPhone
bunx expo run:ios               # simulator: choose "demo mode" on the welcome screen
```

Before pairing, close the official app: the strap talks to one device at a time.

Apple Health with a free Apple account: the free team's wildcard profile refuses HealthKit, so let Xcode create an
app-specific profile once (`xcodebuild … -allowProvisioningUpdates -allowProvisioningDeviceRegistration`).

## Tests

```bash
bun test                        # protocol, analytics, live session and alarm logic
bunx tsc --noEmit
bunx expo lint
```

### Validating the decoder against a real strap (Mac)

```bash
python3 -m venv .venv && .venv/bin/pip install bleak
.venv/bin/python tools/capture.py --seconds 60   # read-only: never acknowledges, the strap keeps its history
bun tools/decode-capture.ts capture.jsonl
```

## Credits

The protocol facts come from the community's documentation: `johnmiddleton12/my-whoop` (4.0), `b-nnett/goose` (5.0)
and [NOOP](https://github.com/muftiarfan/noop), and were verified on a real strap. NOOP is licensed under PolyForm
Noncommercial 1.0.0; Bloop does not reuse its code and is an independent rewrite.

The sleep-stage model is trained on a PhysioNet dataset under the ODC-By 1.0 license: "Motion and heart rate from a
wrist-worn wearable and labeled sleep from polysomnography" (Walch et al., Sleep 2019).
The data is not included; only the model weights are. A restricted dataset, DREAMT, serves to test the model; nothing
trained on it is in this repository. Access, rules and citations: [docs/SLEEP-MODEL.md](docs/SLEEP-MODEL.md).

## License

[MIT](LICENSE) © 2026 Max Baile
