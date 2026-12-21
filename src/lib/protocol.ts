/**
 * Wire protocol between the Taptrace app and the receiver (`/ingest`).
 *
 * Units:
 * - accelerometer samples: `[tMs, sensorTimeS, x, y, z]`, acceleration in g
 *   (gravity included).
 * - gyroscope samples: `[tMs, sensorTimeS, x, y, z]`, angular velocity in rad/s.
 * - `tMs` is milliseconds since session start on the JS monotonic clock.
 * - `sensorTimeS` is the native CoreMotion timestamp (seconds since boot) and
 *   lets analyses align samples to keystrokes without JS scheduling jitter.
 *
 * The receiver splits a completed session into a sensors-only
 * `captures/<sessionId>.json` and a ground-truth
 * `captures/<sessionId>.truth.json` holding `keys` and `text`.
 */
export const PROTOCOL_VERSION = 1;

export type SensorSample = [tMs: number, sensorTimeS: number, x: number, y: number, z: number];

export type KeyStroke = {
  /** Milliseconds since session start when the keyboard edit was observed. */
  tMs: number;
  /** `'backspace'`, `'space'`, `'return'`, or the inserted character(s). */
  key: string;
  /** Text inserted by this edit (empty string for a deletion). */
  inserted: string;
  /** Number of code points removed by this edit. */
  removed: number;
  /** Code-point position in the previous text where the edit starts. */
  at: number;
  /** Text length in code points after the edit. */
  textLen: number;
};

export type DeviceInfo = {
  model: string;
  os: string;
};

export type ScreenInfo = {
  width: number;
  height: number;
};

export type AppInfo = {
  name: string;
  version: string;
};

export type SessionStartEvent = {
  kind: 'session_start';
  protocolVersion: typeof PROTOCOL_VERSION;
  sessionId: string;
  /** Wall-clock start time, epoch milliseconds. */
  startedAt: number;
  device: DeviceInfo;
  screen: ScreenInfo;
  sensorIntervalMs: number;
  keyboard: 'system';
  app: AppInfo;
};

export type BatchEvent = {
  kind: 'batch';
  protocolVersion: typeof PROTOCOL_VERSION;
  sessionId: string;
  /** Monotonic batch counter starting at 0; retries reuse the same seq. */
  seq: number;
  /** Wall-clock time the batch was created, epoch milliseconds. */
  sentAt: number;
  accelerometer: SensorSample[];
  gyroscope: SensorSample[];
  keys: KeyStroke[];
};

export type SessionEndEvent = {
  kind: 'session_end';
  protocolVersion: typeof PROTOCOL_VERSION;
  sessionId: string;
  /** Wall-clock end time, epoch milliseconds. */
  endedAt: number;
  durationMs: number;
  /** Full text typed during the session. */
  text: string;
  keyCount: number;
};

export type IngestEvent = SessionStartEvent | BatchEvent | SessionEndEvent;
