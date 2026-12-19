# Taptrace

**Record what your phone feels while you type.** Taptrace is an Expo app and a tiny companion receiver that capture accelerometer and gyroscope streams alongside the text typed on the system keyboard, and save each session as a single self-contained JSON file.

It was built for tap-to-text experiments: collecting aligned motion + keystroke datasets to study how much of the typed text can be reconstructed from phone motion alone.

## How it works

```
iPhone (Expo Go)                              Computer (Node.js)
┌──────────────────────────┐   HTTP/JSON     ┌────────────────────────────┐
│ Accelerometer  ~100 Hz   │  POST /ingest   │ receiver/server.mjs        │
│ Gyroscope      ~100 Hz   │ ──────────────▶ │  • validates events        │
│ System keyboard edits    │  every 500 ms   │  • merges batches          │
│                          │                 │  • writes captures/<id>.json
└──────────────────────────┘                 └────────────────────────────┘
```

- **App** — a single-screen Expo/React Native app. While a session is recording, it subscribes to `expo-sensors` (accelerometer + gyroscope, requesting 100 Hz), diffs every edit of the system keyboard's `TextInput` into timestamped keystroke events, and batches both to the receiver every 500 ms.
- **Receiver** — a dependency-free Node.js server. It validates incoming events, ignores retried batches, and on `session_end` writes `captures/<sessionId>.json` atomically. It logs only counts, never the typed text.

## Requirements

- Node.js 20+
- A physical iPhone with [Expo Go](https://expo.dev/go) (SDK 58) — motion sensors are not available in the iOS Simulator
- For the optional Python tools: Python 3.10+ with `numpy`, `scipy`, `matplotlib`

## Quick start

```bash
# 1. Install JS dependencies
npm install

# 2. Start the receiver (prints LAN URLs, defaults to 0.0.0.0:8010)
npm run receiver

# 3. In a second terminal, start the Expo dev server
npm start
```

Scan the QR code with Expo Go. The phone and the computer must be on the same Wi-Fi network. If direct LAN access is blocked, start the dev server with a tunnel instead — Metro proxies the receiver API (`/health`, `/ingest`, `/sessions`) to `127.0.0.1:8010` through the same tunnel:

```bash
npx expo start --tunnel
```

In the app, wait for the **Receiver online** pill, press **Start recording**, type, then press **Stop & save**. The session appears as `captures/<sessionId>.json`.

## Configuration

| Where | Variable | Default | Purpose |
| --- | --- | --- | --- |
| App | `EXPO_PUBLIC_RECEIVER_URL` | auto-detected | Explicit receiver base URL, e.g. `http://192.168.1.10:8010`. Copy `.env.example` to `.env` to set it. |
| Receiver | `PORT` | `8010` | Port to listen on. |
| Receiver | `HOST` | `0.0.0.0` | Interface to bind. |
| Receiver | `CAPTURES_DIR` | `./captures` | Where final JSON captures are written. |
| Metro proxy | `RECEIVER_PORT` | `8010` | Local receiver port the tunnel proxies to; keep it in sync with `PORT`. |

Without `EXPO_PUBLIC_RECEIVER_URL`, the app derives the receiver URL from the Expo dev-server host:

- LAN IPv4 address or `.local` host → `http://<host>:8010`
- `localhost` / `127.0.0.1` → `http://127.0.0.1:8010`
- anything else (Expo tunnel host) → `https://<host>` (proxied by Metro)

## Capture format

One session = one JSON file: `captures/<sessionId>.json`. Timestamps are aligned on the session-start clock.

```json
{
  "schemaVersion": 1,
  "app": { "name": "Taptrace", "version": "1.0.0" },
  "sessionId": "s_20261218_215238",
  "startedAt": "2026-12-18T18:52:38.070Z",
  "endedAt": "2026-12-18T18:53:07.479Z",
  "durationMs": 29409,
  "device": { "model": "iPhone 15 Pro", "os": "ios 27.2.1" },
  "screen": { "width": 393, "height": 852 },
  "sensorIntervalMs": 10,
  "keyboard": "system",
  "counts": { "accelerometer": 2949, "gyroscope": 2949, "keys": 96 },
  "units": {
    "timeMs": "milliseconds since session start",
    "sensorTimeS": "native sensor timestamp in seconds since boot",
    "accelerometer": "g (includes gravity)",
    "gyroscope": "rad/s"
  },
  "columns": {
    "accelerometer": ["tMs", "sensorTimeS", "x", "y", "z"],
    "gyroscope": ["tMs", "sensorTimeS", "x", "y", "z"],
    "keys": ["tMs", "key", "inserted", "removed", "at", "textLen"]
  },
  "text": "hello world",
  "accelerometer": [[19.199, 123.45, -0.02991, -0.63295, -0.78915]],
  "gyroscope": [[19.052, 123.44, 0.09352, -0.0339, 0.02146]],
  "keys": [
    { "tMs": 1020.4, "key": "h", "inserted": "h", "removed": 0, "at": 0, "textLen": 1 }
  ]
}
```

- **`accelerometer` / `gyroscope`** — flat sample arrays. `tMs` is milliseconds since session start on the JS monotonic clock; `sensorTimeS` is the native CoreMotion timestamp, useful for precise alignment without JS scheduling jitter. Acceleration is in **g** (gravity included); angular velocity is in **rad/s**.
- **`keys`** — one entry per observed edit of the system keyboard. `key` is `backspace`, `space`, `return`, or the inserted character(s); `inserted`/`removed`/`at` describe the text diff in Unicode code points; `textLen` is the resulting text length. `tMs` is when the keyboard edit event fired, which typically lags the physical tap by a few tens of milliseconds (the analysis plot measures this offset).
- **`text`** — the final text as reported by the input.

The wire protocol used between app and receiver lives in [`src/lib/protocol.ts`](src/lib/protocol.ts) and is documented by [`receiver/session-store.mjs`](receiver/session-store.mjs).

### Receiver API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | `{ ok, service, protocolVersion, captureSchemaVersion, sessions }` |
| `GET` | `/sessions` | Saved captures, newest first |
| `POST` | `/ingest` | Accepts `session_start`, `batch`, and `session_end` events |
| `GET` | `/` | Plain-text status |

## Project structure

```
.
├── App.tsx                     # Root component: error boundary + capture screen
├── app.json                    # Expo config
├── metro.config.js             # Forwards receiver API calls through the Expo tunnel
├── src/
│   ├── config.ts               # App constants and env overrides
│   ├── types.ts                # UI state types
│   ├── theme.ts                # Palette and font choices
│   ├── screens/                # CaptureScreen + its stylesheet
│   ├── components/             # ElapsedClock, LiveTrace, RecordingDot, ErrorBoundary
│   ├── hooks/                  # useTypingCapture — capture engine
│   └── lib/                    # Protocol types, text diff, receiver URL, transport, time
├── receiver/
│   ├── server.mjs              # HTTP receiver
│   └── session-store.mjs       # Validation, batching, JSON finalization
└── tools/
    ├── make_blind.py           # Blind reconstruction dataset (sensors + tap times only)
    ├── plot_session.py         # Overview / typing plots and summary metrics
    └── requirements.txt
```

## Development

```bash
npm run lint          # ESLint (expo config)
npm run typecheck     # tsc --noEmit
npm test              # app unit tests (Vitest) + receiver tests (node:test)
npm run test:app
npm run test:receiver
npx expo-doctor       # dependency / config health check
```

CI runs lint, typecheck, and both test suites on every push and pull request.

## Tools

The Python scripts read completed captures from `captures/` and write derived artifacts to `captures/derived/` (gitignored):

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r tools/requirements.txt

python3 tools/make_blind.py          # latest capture -> <id>_blind.json + <id>_truth.json
python3 tools/plot_session.py        # latest capture -> overview/typing plots + summary.json
python3 tools/make_blind.py s_20261218_215238   # a specific session
```

`make_blind.py` produces a model-ready file with the sensor stream and tap times but **without** the typed characters or text, plus a separate truth file for scoring. `plot_session.py` shows raw IMU streams, high-passed tap signals, per-key peaks, and key-aligned averages so you can see how strongly taps stand out and how keystroke timestamps relate to motion.

## Privacy and responsible use

- A capture contains **the actual text you typed**, device model/OS, and fine-grained motion data. Treat captures as personal data and never commit them — `captures/` is gitignored by default.
- The receiver has **no authentication or transport encryption**. It is meant for a trusted local network (or an Expo tunnel during development), not for exposure to the public internet.
- Keystroke inference from motion sensors is dual-use research. Use Taptrace only with informed consent of everyone whose typing is recorded, and be mindful of how datasets and models derived from it are shared.

## Limitations

- Primary target is iOS with Expo Go; Android should work in principle but is not regularly tested.
- Sampling rate is requested at 100 Hz (`SAMPLE_INTERVAL_MS = 10`); actual rate depends on the device and is shown live in the app.
- Sensor values are batched every 500 ms and only persisted when the session ends normally. A capture lost in transit cannot be recovered.
- `sessionId` resolution is one second; two sessions started in the same second would collide.

## License

[MIT](LICENSE)
