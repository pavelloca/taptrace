import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { createReceiverServer } from './server.mjs';
import { CAPTURE_SCHEMA_VERSION, PROTOCOL_VERSION, SessionStore } from './session-store.mjs';

const silentLogger = { log() {}, error() {} };

describe('receiver HTTP API', () => {
  let capturesDir;
  let server;
  let baseUrl;

  before(async () => {
    capturesDir = mkdtempSync(path.join(tmpdir(), 'taptrace-http-'));
    const store = new SessionStore({ capturesDir });
    server = createReceiverServer({ store, logger: silentLogger });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(capturesDir, { recursive: true, force: true });
  });

  test('GET /health reports service status', async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'taptrace-receiver');
    assert.equal(body.protocolVersion, PROTOCOL_VERSION);
    assert.equal(body.captureSchemaVersion, CAPTURE_SCHEMA_VERSION);
  });

  test('POST /ingest persists a session and GET /sessions lists it', async () => {
    const sessionId = 's_20261219_101010';
    const events = [
      {
        kind: 'session_start',
        protocolVersion: PROTOCOL_VERSION,
        sessionId,
        startedAt: Date.parse('2026-12-19T10:10:10.000Z'),
        device: { model: 'iPhone', os: 'ios 27.2' },
        screen: { width: 390, height: 844 },
        sensorIntervalMs: 10,
        keyboard: 'system',
        app: { name: 'Taptrace', version: '1.0.0' },
      },
      {
        kind: 'batch',
        protocolVersion: PROTOCOL_VERSION,
        sessionId,
        seq: 0,
        sentAt: Date.parse('2026-12-19T10:10:10.500Z'),
        accelerometer: [[0, 10, 0, 0, 1]],
        gyroscope: [[0, 10, 0, 0, 0]],
        keys: [{ tMs: 100, key: 'h', inserted: 'h', removed: 0, at: 0, textLen: 1 }],
      },
      {
        kind: 'session_end',
        protocolVersion: PROTOCOL_VERSION,
        sessionId,
        endedAt: Date.parse('2026-12-19T10:10:11.000Z'),
        durationMs: 1000,
        text: 'h',
        keyCount: 1,
      },
    ];

    for (const event of events) {
      const response = await fetch(`${baseUrl}/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.ok, true);
      assert.equal(body.sessionId, sessionId);
    }

    const sessionsResponse = await fetch(`${baseUrl}/sessions`);
    const sessionsBody = await sessionsResponse.json();
    assert.equal(sessionsBody.ok, true);
    assert.ok(sessionsBody.sessions.some((session) => session.id === sessionId));

    const healthBody = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(healthBody.sessions, 1);
  });

  test('returns JSON errors for bad requests', async () => {
    const invalidJson = await fetch(`${baseUrl}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(invalidJson.status, 400);
    assert.deepEqual(await invalidJson.json(), { ok: false, error: 'invalid JSON' });

    const badEvent = await fetch(`${baseUrl}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'batch', protocolVersion: 1, sessionId: '../x' }),
    });
    assert.equal(badEvent.status, 400);
    assert.equal((await badEvent.json()).ok, false);

    const missing = await fetch(`${baseUrl}/nope`);
    assert.equal(missing.status, 404);
  });

  test('answers CORS preflight and serves a plain-text index', async () => {
    const preflight = await fetch(`${baseUrl}/ingest`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');

    const index = await fetch(`${baseUrl}/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /taptrace-receiver is running/);
  });
});
