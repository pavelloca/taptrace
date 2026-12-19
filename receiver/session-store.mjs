import { mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Version of the `/ingest` wire protocol accepted by this receiver. */
export const PROTOCOL_VERSION = 1;

/** Version of the final `captures/<sessionId>.json` document schema. */
export const CAPTURE_SCHEMA_VERSION = 1;

const EVENT_KINDS = new Set(['session_start', 'batch', 'session_end']);
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

/** Error with an HTTP status code attached, thrown for malformed events. */
export class IngestError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'IngestError';
    this.status = status;
  }
}

export function isValidSessionId(value) {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value);
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function assertFiniteNumber(value, field) {
  if (!isFiniteNumber(value)) throw new IngestError(400, `${field} must be a finite number`);
}

function assertString(value, field) {
  if (typeof value !== 'string') throw new IngestError(400, `${field} must be a string`);
}

function assertSamples(value, field) {
  if (!Array.isArray(value)) throw new IngestError(400, `${field} must be an array`);
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 5 || !row.every(isFiniteNumber)) {
      throw new IngestError(400, `${field} rows must be [tMs, sensorTimeS, x, y, z]`);
    }
  }
  return value;
}

function assertKeyStrokes(value) {
  if (!Array.isArray(value)) throw new IngestError(400, 'keys must be an array');
  for (const key of value) {
    if (
      !isRecord(key) ||
      !isFiniteNumber(key.tMs) ||
      typeof key.key !== 'string' ||
      typeof key.inserted !== 'string' ||
      !isFiniteNumber(key.removed) ||
      !isFiniteNumber(key.at) ||
      !isFiniteNumber(key.textLen)
    ) {
      throw new IngestError(400, 'keys entries have an invalid shape');
    }
  }
  return value;
}

function parseSessionStart(event) {
  assertFiniteNumber(event.startedAt, 'startedAt');
  assertFiniteNumber(event.sensorIntervalMs, 'sensorIntervalMs');

  if (!isRecord(event.device)) throw new IngestError(400, 'device must be an object');
  assertString(event.device.model, 'device.model');
  assertString(event.device.os, 'device.os');

  if (!isRecord(event.screen)) throw new IngestError(400, 'screen must be an object');
  assertFiniteNumber(event.screen.width, 'screen.width');
  assertFiniteNumber(event.screen.height, 'screen.height');

  if (!isRecord(event.app)) throw new IngestError(400, 'app must be an object');
  assertString(event.app.name, 'app.name');
  assertString(event.app.version, 'app.version');

  if (event.keyboard !== 'system') throw new IngestError(400, 'keyboard must be "system"');

  return {
    startedAt: event.startedAt,
    device: { model: event.device.model, os: event.device.os },
    screen: { width: event.screen.width, height: event.screen.height },
    sensorIntervalMs: event.sensorIntervalMs,
    keyboard: event.keyboard,
    app: { name: event.app.name, version: event.app.version },
  };
}

function createSession(sessionId, receivedAt) {
  return {
    sessionId,
    start: null,
    end: null,
    accelerometer: [],
    gyroscope: [],
    keys: [],
    seenSequences: new Set(),
    batches: 0,
    firstReceivedAt: receivedAt,
  };
}

function buildCapture(session) {
  const start = session.start;
  const end = session.end;
  const startedAtMs = start?.startedAt ?? session.firstReceivedAt;
  const endedAtMs = end?.endedAt ?? Date.now();

  return {
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    app: start?.app ?? null,
    sessionId: session.sessionId,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    durationMs: end?.durationMs ?? Math.max(0, endedAtMs - startedAtMs),
    device: start?.device ?? null,
    screen: start?.screen ?? null,
    sensorIntervalMs: start?.sensorIntervalMs ?? null,
    keyboard: start?.keyboard ?? null,
    counts: {
      accelerometer: session.accelerometer.length,
      gyroscope: session.gyroscope.length,
      keys: session.keys.length,
    },
    units: {
      timeMs: 'milliseconds since session start',
      sensorTimeS: 'native sensor timestamp in seconds since boot',
      accelerometer: 'g (includes gravity)',
      gyroscope: 'rad/s',
    },
    columns: {
      accelerometer: ['tMs', 'sensorTimeS', 'x', 'y', 'z'],
      gyroscope: ['tMs', 'sensorTimeS', 'x', 'y', 'z'],
      keys: ['tMs', 'key', 'inserted', 'removed', 'at', 'textLen'],
    },
    text: end?.text ?? '',
    accelerometer: session.accelerometer,
    gyroscope: session.gyroscope,
    keys: session.keys,
  };
}

/**
 * Collects incoming session events in memory and writes one self-contained
 * JSON file per completed session (`captures/<sessionId>.json`).
 */
export class SessionStore {
  constructor({ capturesDir }) {
    if (!capturesDir) throw new Error('capturesDir is required');
    this.capturesDir = path.resolve(capturesDir);
    mkdirSync(this.capturesDir, { recursive: true });
    /** @type {Map<string, ReturnType<typeof createSession>>} */
    this.sessions = new Map();
  }

  /**
   * Apply one protocol event.
   * @returns {{ sessionId: string, kind: string, duplicate: boolean, batch?: number,
   *   seq?: number, accelerometer?: number, gyroscope?: number, keys?: number,
   *   totalKeys?: number, totalAccelerometer?: number, totalGyroscope?: number,
   *   durationMs?: number, savedFile?: string, deviceModel?: string, keyboard?: string }}
   */
  ingest(event, receivedAt = Date.now()) {
    if (!isRecord(event)) throw new IngestError(400, 'event must be a JSON object');

    const { kind, sessionId } = event;
    if (!EVENT_KINDS.has(kind)) throw new IngestError(400, 'unknown event kind');
    if (!isValidSessionId(sessionId)) throw new IngestError(400, 'invalid sessionId');
    if (event.protocolVersion !== PROTOCOL_VERSION) {
      throw new IngestError(400, `unsupported protocolVersion (expected ${PROTOCOL_VERSION})`);
    }

    let session = this.sessions.get(sessionId);
    if (!session) {
      session = createSession(sessionId, receivedAt);
      this.sessions.set(sessionId, session);
    }

    if (kind === 'session_start') {
      const start = parseSessionStart(event);
      const duplicate = session.start !== null;
      if (!duplicate) session.start = start;
      return {
        sessionId,
        kind,
        duplicate,
        deviceModel: start.device.model,
        keyboard: start.keyboard,
      };
    }

    if (kind === 'batch') {
      return this.#ingestBatch(session, event);
    }

    return this.#ingestSessionEnd(session, event, receivedAt);
  }

  #ingestBatch(session, event) {
    if (!Number.isInteger(event.seq) || event.seq < 0) {
      throw new IngestError(400, 'seq must be a non-negative integer');
    }
    const accelerometer = assertSamples(event.accelerometer, 'accelerometer');
    const gyroscope = assertSamples(event.gyroscope, 'gyroscope');
    const keys = assertKeyStrokes(event.keys);

    if (session.seenSequences.has(event.seq)) {
      return { sessionId: session.sessionId, kind: 'batch', duplicate: true, seq: event.seq };
    }
    session.seenSequences.add(event.seq);
    session.batches += 1;
    session.accelerometer.push(...accelerometer);
    session.gyroscope.push(...gyroscope);
    session.keys.push(...keys);

    return {
      sessionId: session.sessionId,
      kind: 'batch',
      duplicate: false,
      batch: session.batches,
      seq: event.seq,
      accelerometer: accelerometer.length,
      gyroscope: gyroscope.length,
      keys: keys.length,
    };
  }

  #ingestSessionEnd(session, event, receivedAt) {
    assertString(event.text, 'text');
    assertFiniteNumber(event.durationMs, 'durationMs');
    assertFiniteNumber(event.endedAt, 'endedAt');

    const duplicate = session.end !== null;
    if (!duplicate) {
      session.end = {
        text: event.text,
        durationMs: event.durationMs,
        endedAt: event.endedAt,
      };
    }

    const capture = buildCapture(session);
    const fileName = `${session.sessionId}.json`;
    const finalPath = path.join(this.capturesDir, fileName);
    const tempPath = path.join(this.capturesDir, `.${session.sessionId}.${receivedAt}.tmp`);
    writeFileSync(tempPath, `${JSON.stringify(capture)}\n`, 'utf8');
    renameSync(tempPath, finalPath);

    this.sessions.delete(session.sessionId);

    return {
      sessionId: session.sessionId,
      kind: 'session_end',
      duplicate,
      totalKeys: capture.counts.keys,
      totalAccelerometer: capture.counts.accelerometer,
      totalGyroscope: capture.counts.gyroscope,
      durationMs: capture.durationMs,
      savedFile: fileName,
    };
  }

  /** Saved sessions, newest first. */
  listSessions() {
    return readdirSync(this.capturesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => {
        const filePath = path.join(this.capturesDir, entry.name);
        const info = statSync(filePath);
        return {
          id: entry.name.replace(/\.json$/, ''),
          bytes: info.size,
          modifiedAt: new Date(info.mtimeMs).toISOString(),
        };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }
}
