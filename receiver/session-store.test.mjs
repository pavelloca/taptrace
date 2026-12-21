import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import {
  CAPTURE_SCHEMA_VERSION,
  IngestError,
  PROTOCOL_VERSION,
  SessionStore,
} from './session-store.mjs';

const SESSION_ID = 's_20261218_215238';
const STARTED_AT = Date.parse('2026-12-18T18:52:38.070Z');
const ENDED_AT = Date.parse('2026-12-18T18:53:07.479Z');

function sessionStart(overrides = {}) {
  return {
    kind: 'session_start',
    protocolVersion: PROTOCOL_VERSION,
    sessionId: SESSION_ID,
    startedAt: STARTED_AT,
    device: { model: 'iPhone 15 Pro', os: 'ios 27.2.1' },
    screen: { width: 393, height: 852 },
    sensorIntervalMs: 10,
    keyboard: 'system',
    app: { name: 'Taptrace', version: '1.0.0' },
    ...overrides,
  };
}

function batch(seq, overrides = {}) {
  return {
    kind: 'batch',
    protocolVersion: PROTOCOL_VERSION,
    sessionId: SESSION_ID,
    seq,
    sentAt: STARTED_AT + seq * 500,
    accelerometer: [[seq * 500, 100.5, 0.01, -0.65, -0.79]],
    gyroscope: [[seq * 500, 100.49, 0.02, -0.03, 0.01]],
    keys: [],
    ...overrides,
  };
}

function sessionEnd(overrides = {}) {
  return {
    kind: 'session_end',
    protocolVersion: PROTOCOL_VERSION,
    sessionId: SESSION_ID,
    endedAt: ENDED_AT,
    durationMs: 29409,
    text: 'привет 👋',
    keyCount: 2,
    ...overrides,
  };
}

describe('SessionStore', () => {
  let capturesDir;
  let store;

  beforeEach(() => {
    capturesDir = mkdtempSync(path.join(tmpdir(), 'taptrace-store-'));
    store = new SessionStore({ capturesDir });
  });

  afterEach(() => {
    rmSync(capturesDir, { recursive: true, force: true });
  });

  test('writes a sensors-only capture and a separate truth file', () => {
    store.ingest(sessionStart());
    const firstKey = {
      tMs: 120.5,
      key: 'п',
      inserted: 'п',
      removed: 0,
      at: 0,
      textLen: 1,
    };
    store.ingest(batch(0, { keys: [firstKey] }));
    store.ingest(
      batch(1, {
        accelerometer: [[500, 101.1, 0.02, -0.64, -0.78]],
        gyroscope: [[500, 101.09, 0.01, 0.0, 0.02]],
        keys: [{ tMs: 600, key: 'backspace', inserted: '', removed: 1, at: 0, textLen: 0 }],
      }),
    );
    const result = store.ingest(sessionEnd());

    assert.equal(result.kind, 'session_end');
    assert.equal(result.duplicate, false);
    assert.equal(result.savedFile, `${SESSION_ID}.json`);
    assert.equal(result.savedTruthFile, `${SESSION_ID}.truth.json`);

    const filePath = path.join(capturesDir, `${SESSION_ID}.json`);
    const truthPath = path.join(capturesDir, `${SESSION_ID}.truth.json`);
    assert.ok(existsSync(filePath));
    assert.ok(existsSync(truthPath));
    const capture = JSON.parse(readFileSync(filePath, 'utf8'));
    const truth = JSON.parse(readFileSync(truthPath, 'utf8'));

    assert.equal(capture.schemaVersion, CAPTURE_SCHEMA_VERSION);
    assert.equal(capture.sessionId, SESSION_ID);
    assert.equal(capture.startedAt, new Date(STARTED_AT).toISOString());
    assert.equal(capture.endedAt, new Date(ENDED_AT).toISOString());
    assert.equal(capture.durationMs, 29409);
    assert.deepEqual(capture.app, { name: 'Taptrace', version: '1.0.0' });
    assert.deepEqual(capture.device, { model: 'iPhone 15 Pro', os: 'ios 27.2.1' });
    assert.deepEqual(capture.screen, { width: 393, height: 852 });
    assert.equal(capture.sensorIntervalMs, 10);
    assert.equal(capture.keyboard, 'system');
    assert.equal(Object.hasOwn(capture, 'text'), false);
    assert.equal(Object.hasOwn(capture, 'keys'), false);
    assert.deepEqual(capture.counts, { accelerometer: 2, gyroscope: 2 });
    assert.deepEqual(Object.keys(capture.columns).sort(), ['accelerometer', 'gyroscope']);
    assert.deepEqual(capture.columns.accelerometer, ['tMs', 'sensorTimeS', 'x', 'y', 'z']);
    assert.equal(capture.accelerometer.length, 2);
    assert.deepEqual(capture.accelerometer[1], [500, 101.1, 0.02, -0.64, -0.78]);
    assert.deepEqual(capture.gyroscope[0], [0, 100.49, 0.02, -0.03, 0.01]);

    assert.deepEqual(truth, {
      schemaVersion: CAPTURE_SCHEMA_VERSION,
      sessionId: SESSION_ID,
      counts: { keys: 2 },
      columns: { keys: ['tMs', 'key', 'inserted', 'removed', 'at', 'textLen'] },
      text: 'привет 👋',
      keys: [
        firstKey,
        { tMs: 600, key: 'backspace', inserted: '', removed: 1, at: 0, textLen: 0 },
      ],
    });

    assert.deepEqual(store.listSessions(), [
      {
        id: SESSION_ID,
        bytes: readFileSync(filePath).length,
        modifiedAt: store.listSessions()[0].modifiedAt,
      },
    ]);
  });

  test('ignores retried batches with an already seen seq', () => {
    store.ingest(sessionStart());
    const first = store.ingest(batch(0));
    const retry = store.ingest(batch(0));
    assert.equal(first.duplicate, false);
    assert.equal(retry.duplicate, true);

    const result = store.ingest(sessionEnd({ text: '' }));
    const capture = JSON.parse(
      readFileSync(path.join(capturesDir, `${SESSION_ID}.json`), 'utf8'),
    );
    assert.equal(capture.counts.accelerometer, 1);
    assert.equal(result.totalAccelerometer, 1);
  });

  test('a completed capture survives duplicate ends and reuse of its id after restart', () => {
    store.ingest(sessionStart());
    store.ingest(batch(0));
    store.ingest(sessionEnd());
    const file = path.join(capturesDir, `${SESSION_ID}.json`);
    const truthFile = path.join(capturesDir, `${SESSION_ID}.truth.json`);
    const original = readFileSync(file);
    const originalTruth = readFileSync(truthFile);
    const restarted = new SessionStore({ capturesDir });
    assert.equal(restarted.ingest(sessionEnd()).duplicate, true);
    for (const event of [sessionStart(), batch(0), sessionEnd({ text: 'another session' })]) {
      assert.throws(() => restarted.ingest(event), { status: 409 });
    }
    assert.deepEqual(readFileSync(file), original);
    assert.deepEqual(readFileSync(truthFile), originalTruth);
  });

  test('ignores a duplicate session_start but keeps the first one', () => {
    store.ingest(sessionStart());
    const second = store.ingest(sessionStart({ device: { model: 'other', os: 'x' } }));
    assert.equal(second.duplicate, true);

    store.ingest(batch(0));
    store.ingest(sessionEnd());
    const capture = JSON.parse(
      readFileSync(path.join(capturesDir, `${SESSION_ID}.json`), 'utf8'),
    );
    assert.equal(capture.device.model, 'iPhone 15 Pro');
  });

  test('finalizes tolerantly when session_start never arrived', () => {
    const receivedAt = Date.parse('2026-12-18T19:00:00.000Z');
    store.ingest(batch(0), receivedAt);
    store.ingest(sessionEnd({ text: 'abc' }), receivedAt + 1000);

    const capture = JSON.parse(
      readFileSync(path.join(capturesDir, `${SESSION_ID}.json`), 'utf8'),
    );
    const truth = JSON.parse(
      readFileSync(path.join(capturesDir, `${SESSION_ID}.truth.json`), 'utf8'),
    );
    assert.equal(capture.device, null);
    assert.equal(capture.screen, null);
    assert.equal(capture.startedAt, new Date(receivedAt).toISOString());
    assert.equal(truth.text, 'abc');
    assert.equal(capture.counts.accelerometer, 1);
  });

  test('lists only saved sensor captures, newest first', () => {
    writeFileSync(path.join(capturesDir, 'not-a-session.tmp'), 'x');
    store.ingest(sessionStart());
    store.ingest(sessionEnd());
    store.ingest(sessionStart({ sessionId: 's_20261219_000000', startedAt: STARTED_AT + 1000 }));
    store.ingest(sessionEnd({ sessionId: 's_20261219_000000' }));

    assert.ok(existsSync(path.join(capturesDir, `${SESSION_ID}.truth.json`)));
    const sessions = store.listSessions();
    assert.equal(sessions.length, 2);
    assert.deepEqual(
      sessions.map((session) => session.id).sort(),
      ['s_20261218_215238', 's_20261219_000000'],
    );
  });

  test('rejects malformed events with 400 IngestError', () => {
    const badEvents = [
      null,
      [],
      { kind: 'nope', protocolVersion: PROTOCOL_VERSION, sessionId: SESSION_ID },
      { ...sessionStart(), protocolVersion: 2 },
      { ...sessionStart(), sessionId: '../escape' },
      { ...sessionStart(), sessionId: 'a/b' },
      { ...sessionStart(), sessionId: '' },
      { ...sessionStart(), startedAt: 'yesterday' },
      { ...sessionStart(), device: null },
      { ...sessionStart(), keyboard: 'custom' },
      { ...batch(0), accelerometer: [[1, 2, 3]] },
      { ...batch(0), accelerometer: 'nope' },
      { ...batch(0), seq: -1 },
      { ...batch(0), seq: 1.5 },
      { ...batch(0), keys: [{ tMs: 1, key: 'a' }] },
      { ...sessionEnd(), text: 42 },
      { ...sessionEnd(), durationMs: null },
    ];

    for (const event of badEvents) {
      assert.throws(
        () => store.ingest(event),
        (error) => error instanceof IngestError && error.status === 400,
        `expected 400 for ${JSON.stringify(event)}`,
      );
    }
    assert.equal(store.listSessions().length, 0);
  });
});
