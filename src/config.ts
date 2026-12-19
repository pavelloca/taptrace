import Constants from 'expo-constants';

/** Human-readable app name, shown in the UI and stored in capture metadata. */
export const APP_NAME = 'Taptrace';

/** App version from app.json, stored with each session for provenance. */
export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

/** Port the companion receiver listens on by default. */
export const RECEIVER_PORT = 8010;

/** Requested sensor interval; 10 ms asks CoreMotion for ~100 Hz. */
export const SAMPLE_INTERVAL_MS = 10;

/** How often buffered samples and key events are flushed to the receiver. */
export const FLUSH_INTERVAL_MS = 500;

/** Number of recent accelerometer samples kept for the live trace (~1 s). */
export const TRACE_CAPACITY = 96;

/** Tag used to keep the screen awake while a session is being recorded. */
export const KEEP_AWAKE_TAG = 'taptrace';

/** Timeout for a single receiver request. */
export const REQUEST_TIMEOUT_MS = 8000;

/**
 * Optional explicit receiver URL, e.g. `http://192.168.1.10:8010`.
 * When unset, the URL is derived from the Expo dev-server host.
 */
export const RECEIVER_URL_OVERRIDE: string | undefined =
  process.env.EXPO_PUBLIC_RECEIVER_URL;
