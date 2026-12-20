![Taptrace: phone motion and typed text on one timeline](.github/assets/banner.png)

# Taptrace

Taptrace records phone motion and text on the same timeline. Start a session,
type in the app, then tap **Stop & save**. A Node.js receiver on your computer
writes one file: `captures/<sessionId>.json`.

The app reads the accelerometer and gyroscope and observes changes to its own
text field. A paste or replacement can produce a single edit containing several
characters. An edit timestamp describes when the app received the change, not
when a finger touched the keyboard.

## Record a session

Use Node.js 22 LTS (22.13 or later in the 22.x line), a physical iPhone with
[Expo Go](https://expo.dev/go) for SDK 58, and a computer on the same trusted Wi-Fi network.

```sh
npm ci
npm run receiver
```

In a second terminal in the same directory, run `npm start` and scan the QR
code with the phone. When **Receiver online** appears, tap **Start recording**.
The app requests a 10 ms sensor interval; the live rates show what the device
actually delivers. Press **Stop & save** before closing either process.

If the receiver stays offline, open the `/health` URL printed by the receiver
on the phone. If it responds, set `EXPO_PUBLIC_RECEIVER_URL` in `.env` to that
base URL (without `/health`) and restart Expo. See [`.env.example`](.env.example).

## What's in a capture?

| Field | Contents |
| --- | --- |
| `schemaVersion`, `sessionId` | File format version and recording identifier |
| `startedAt`, `endedAt`, `durationMs` | UTC timestamps and elapsed recording time in milliseconds |
| `app`, `device`, `screen`, `keyboard`, `sensorIntervalMs` | Capture configuration and device metadata |
| `accelerometer`, `gyroscope` | Independent arrays of `[tMs, sensorTimeS, x, y, z]` samples |
| `keys` | Text edits: `tMs`, `key`, `inserted`, `removed`, `at`, `textLen`. Positions and lengths count Unicode code points. |
| `text` | Final contents of the text field |
| `counts`, `columns`, `units` | Array sizes, field names, and measurement units |

`tMs` uses the session clock; `sensorTimeS` is the timestamp from the sensor,
in seconds. Acceleration includes gravity and is measured in g. Angular
velocity is measured in rad/s.

A real 29.4-second recording is in
[`examples/english-session`](examples/english-session/). Give Astra only
[`sensors.json`](examples/english-session/sensors.json): the model must
determine what was typed from the motion data, so
[`answer.txt`](examples/english-session/answer.txt) is only for checking its
result and must not be given to it.

## Receiver

`POST /ingest` accepts [session events](src/lib/protocol.ts). The app sends
batches every 500 ms. The receiver buffers them in memory and publishes the
JSON file when the session ends. Stopping the receiver mid-session loses the
buffered data. `GET /health` reports status; `GET /sessions` lists saved files.

| Setting | Default | Used by |
| --- | --- | --- |
| `CAPTURES_DIR` | `captures/` in the project root | Receiver output directory |
| `HOST`, `PORT` | `0.0.0.0`, `8010` | Receiver listener |
| `EXPO_PUBLIC_RECEIVER_URL` | Derived from the Expo host | App; set explicitly for a custom receiver port |
| `RECEIVER_PORT` | `8010` | Metro proxy's local destination when using an Expo tunnel |

The receiver has no authentication. Use a trusted network; tunneling Metro
also exposes the proxied receiver routes. Files include the actual text and edit
history, including deleted characters. The default `captures/` directory is
gitignored.

## Development

- [`src/screens/CaptureScreen.tsx`](src/screens/CaptureScreen.tsx): recording controls and live readings.
- [`src/hooks/useTypingCapture.ts`](src/hooks/useTypingCapture.ts): sensor subscriptions, input events, and recording lifecycle.
- [`src/lib/batch-upload.ts`](src/lib/batch-upload.ts): one in-flight batch per recording, retried with the same sequence number.
- [`receiver/`](receiver/): HTTP handling, event validation, and writing completed sessions.

```sh
npm run lint
npm run typecheck
npm test
```

Tests use synthetic data and temporary directories. The primary device target
is iOS; the tests do not exercise physical sensors. Licensed under [MIT](LICENSE).
