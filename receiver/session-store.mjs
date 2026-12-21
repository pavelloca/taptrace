import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

/** Version of the `/ingest` wire protocol accepted by this receiver. */
export const PROTOCOL_VERSION = 1;

/** Version of the `captures/<sessionId>.json` and `.truth.json` document schemas. */
export const CAPTURE_SCHEMA_VERSION = 2;

const TRUTH_SUFFIX = '.truth.json';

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

function assertTimestamp(value, field) {
  assertFiniteNumber(value, field);
  if (Number.isNaN(new Date(value).getTime())) throw new IngestError(400, `invalid ${field}`);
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
  assertTimestamp(event.startedAt, 'startedAt');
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
    accelerometer: [],
    gyroscope: [],
    keys: [],
    seenSequences: new Set(),
    firstReceivedAt: receivedAt,
  };
}

function buildCapture(session, end) {
  const start = session.start;
  const startedAtMs = start?.startedAt ?? session.firstReceivedAt;

  return {
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    app: start?.app ?? null,
    sessionId: session.sessionId,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(end.endedAt).toISOString(),
    durationMs: end.durationMs,
    device: start?.device ?? null,
    screen: start?.screen ?? null,
    sensorIntervalMs: start?.sensorIntervalMs ?? null,
    keyboard: start?.keyboard ?? null,
    counts: {
      accelerometer: session.accelerometer.length,
      gyroscope: session.gyroscope.length,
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
    },
    accelerometer: session.accelerometer,
    gyroscope: session.gyroscope,
  };
}

function buildTruth(session, end) {
  return {
    schemaVersion: CAPTURE_SCHEMA_VERSION,
    sessionId: session.sessionId,
    counts: {
      keys: session.keys.length,
    },
    columns: {
      keys: ['tMs', 'key', 'inserted', 'removed', 'at', 'textLen'],
    },
    text: end.text,
    keys: session.keys,
  };
}

/**
 * Collects incoming session events in memory and writes two self-contained
 * JSON files per completed session: a sensors-only `captures/<sessionId>.json`
 * and a ground-truth `captures/<sessionId>.truth.json` with the typed text and
 * key edits.
 */
export class SessionStore {
  constructor({ capturesDir }) {
    if (!capturesDir) throw new Error('capturesDir is required');
    this.capturesDir = path.resolve(capturesDir);
    mkdirSync(this.capturesDir, { recursive: true });
    /** @type {Map<string, ReturnType<typeof createSession>>} */
    this.sessions = new Map();
  }

  ingest(event, receivedAt = Date.now()) {
    if (!isRecord(event)) throw new IngestError(400, 'event must be a JSON object');

    const { kind, sessionId } = event;
    if (!EVENT_KINDS.has(kind)) throw new IngestError(400, 'unknown event kind');
    if (!isValidSessionId(sessionId)) throw new IngestError(400, 'invalid sessionId');
    if (event.protocolVersion !== PROTOCOL_VERSION) {
      throw new IngestError(400, `unsupported protocolVersion (expected ${PROTOCOL_VERSION})`);
    }

    const file = path.join(this.capturesDir, `${sessionId}.json`);
    const truthFile = path.join(this.capturesDir, `${sessionId}${TRUTH_SUFFIX}`);
    const active = this.sessions.get(sessionId);
    if (!active && existsSync(file)) {
      if (kind === 'session_end') {
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        const savedTruth = existsSync(truthFile)
          ? JSON.parse(readFileSync(truthFile, 'utf8'))
          : null;
        if (Date.parse(saved.endedAt) === event.endedAt && saved.durationMs === event.durationMs &&
            savedTruth !== null && savedTruth.text === event.text) {
          return { sessionId, kind, duplicate: true };
        }
      }
      throw new IngestError(409, 'session already saved');
    }
    const session = active ?? createSession(sessionId, receivedAt);

    if (kind === 'session_start') {
      const start = parseSessionStart(event);
      const duplicate = session.start !== null;
      if (!duplicate) session.start = start;
      this.sessions.set(sessionId, session);
      return {
        sessionId,
        kind,
        duplicate,
        deviceModel: start.device.model,
        keyboard: start.keyboard,
      };
    }

    if (kind === 'batch') {
      const result = this.#ingestBatch(session, event);
      this.sessions.set(sessionId, session);
      return result;
    }

    return this.#ingestSessionEnd(session, event, file, truthFile);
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
    for (const sample of accelerometer) session.accelerometer.push(sample);
    for (const sample of gyroscope) session.gyroscope.push(sample);
    for (const key of keys) session.keys.push(key);

    return {
      sessionId: session.sessionId,
      kind: 'batch',
      duplicate: false,
      batch: session.seenSequences.size,
      seq: event.seq,
      accelerometer: accelerometer.length,
      gyroscope: gyroscope.length,
      keys: keys.length,
    };
  }

  #ingestSessionEnd(session, event, finalPath, truthPath) {
    assertString(event.text, 'text');
    assertFiniteNumber(event.durationMs, 'durationMs');
    assertTimestamp(event.endedAt, 'endedAt');
    const capture = buildCapture(session, event);
    const truth = buildTruth(session, event);
    const tempCapture = path.join(this.capturesDir, `.${randomUUID()}.tmp`);
    const tempTruth = path.join(this.capturesDir, `.${randomUUID()}.tmp`);
    try {
      writeFileSync(tempCapture, `${JSON.stringify(capture)}\n`, { flag: 'wx', mode: 0o600 });
      writeFileSync(tempTruth, `${JSON.stringify(truth)}\n`, { flag: 'wx', mode: 0o600 });
      try {
        // Publish the sensors-only capture without replacing another receiver's file.
        linkSync(tempCapture, finalPath);
      } catch (error) {
        if (error.code === 'EEXIST') throw new IngestError(409, 'session already saved');
        throw error;
      }
      try {
        rmSync(truthPath, { force: true });
        renameSync(tempTruth, truthPath);
      } catch (error) {
        rmSync(finalPath, { force: true });
        throw error;
      }
    } finally {
      rmSync(tempCapture, { force: true });
      rmSync(tempTruth, { force: true });
    }

    this.sessions.delete(session.sessionId);

    return {
      sessionId: session.sessionId,
      kind: 'session_end',
      duplicate: false,
      totalKeys: truth.counts.keys,
      totalAccelerometer: capture.counts.accelerometer,
      totalGyroscope: capture.counts.gyroscope,
      durationMs: capture.durationMs,
      savedFile: path.basename(finalPath),
      savedTruthFile: path.basename(truthPath),
    };
  }

  /** Saved sessions, newest first. */
  listSessions() {
    return readdirSync(this.capturesDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith('.json') &&
          !entry.name.endsWith(TRUTH_SUFFIX),
      )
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
