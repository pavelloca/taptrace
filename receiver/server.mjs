#!/usr/bin/env node
// Taptrace receiver: accepts session events from the app on `/ingest` and
// writes two JSON files per completed session: sensors-only
// `captures/<sessionId>.json` and ground-truth
// `captures/<sessionId>.truth.json`.
//
// Run:  npm run receiver
//       PORT=8011 node receiver/server.mjs

import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  CAPTURE_SCHEMA_VERSION,
  IngestError,
  PROTOCOL_VERSION,
  SessionStore,
} from './session-store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..');
const DEFAULT_CAPTURES_DIR = path.join(PROJECT_ROOT, 'captures');
export const DEFAULT_PORT = 8010;
export const DEFAULT_HOST = '0.0.0.0';
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const SERVICE_NAME = 'taptrace-receiver';

function lanAddresses() {
  const addresses = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const address of list || []) {
      if (address.family === 'IPv4' && !address.internal) addresses.push(address.address);
    }
  }
  return addresses;
}

function timestamp() {
  return new Date().toTimeString().slice(0, 8);
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function logIngest(logger, result) {
  if (result.duplicate) return;
  const prefix = `[${timestamp()}] ${result.sessionId}`;
  if (result.kind === 'session_start') {
    logger.log(`${prefix} started session (device=${result.deviceModel}, keyboard=${result.keyboard})`);
  } else if (result.kind === 'batch') {
    if (result.keys > 0 || result.batch === 1) {
      logger.log(
        `${prefix} seq=${result.seq} +${result.accelerometer} accel ` +
          `+${result.gyroscope} gyro +${result.keys} keys`,
      );
    }
  } else if (result.kind === 'session_end') {
    logger.log(
      `${prefix} saved ${result.savedFile} + ${result.savedTruthFile} ` +
        `(${result.totalKeys} keys, ${result.totalAccelerometer} accel, ` +
        `${result.totalGyroscope} gyro, ${(result.durationMs / 1000).toFixed(1)} s)`,
    );
  }
}

/**
 * Create the HTTP server around a SessionStore. Exported separately from the
 * CLI entry point so tests can listen on an ephemeral port.
 */
export function createReceiverServer({ store, logger = console } = {}) {
  if (!store) throw new Error('store is required');

  return createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        service: SERVICE_NAME,
        protocolVersion: PROTOCOL_VERSION,
        captureSchemaVersion: CAPTURE_SCHEMA_VERSION,
        sessions: store.listSessions().length,
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/sessions') {
      sendJson(res, 200, { ok: true, sessions: store.listSessions() });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      sendText(
        res,
        200,
        `${SERVICE_NAME} is running.\n` +
          'POST /ingest with JSON events from the Taptrace app.\n' +
          'GET /health or /sessions for status.\n',
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/ingest') {
      const chunks = [];
      let size = 0;
      let tooLarge = false;

      req.on('data', (chunk) => {
        if (tooLarge) return;
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          tooLarge = true;
          sendJson(res, 413, { ok: false, error: 'payload too large' });
          req.resume();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (tooLarge || res.writableEnded) return;

        let event;
        try {
          event = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          sendJson(res, 400, { ok: false, error: 'invalid JSON' });
          return;
        }

        try {
          const result = store.ingest(event);
          logIngest(logger, result);
          sendJson(res, 200, {
            ok: true,
            sessionId: result.sessionId,
            ...(result.duplicate ? { duplicate: true } : {}),
          });
        } catch (error) {
          if (error instanceof IngestError) {
            sendJson(res, error.status, { ok: false, error: error.message });
            return;
          }
          logger.error('ingest error:', error);
          sendJson(res, 500, { ok: false, error: 'internal error' });
        }
      });

      req.on('error', (error) => {
        logger.error('request error:', error.message);
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
  });
}

function startFromCli() {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const host = process.env.HOST || DEFAULT_HOST;
  const capturesDir = process.env.CAPTURES_DIR
    ? path.resolve(process.env.CAPTURES_DIR)
    : DEFAULT_CAPTURES_DIR;

  const store = new SessionStore({ capturesDir });
  const server = createReceiverServer({ store });

  server.on('error', (error) => {
    console.error(`Receiver failed to start: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    console.log('Taptrace receiver');
    for (const ip of lanAddresses()) console.log(`  LAN:      http://${ip}:${port}/health`);
    console.log(`  local:    http://127.0.0.1:${port}/health`);
    console.log(`  captures: ${capturesDir}`);
    console.log(`Listening on ${host}:${port} — Ctrl-C to stop`);
  });
}

const isMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) startFromCli();
