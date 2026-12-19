import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, type TextInputInstance } from 'react-native';

import {
  APP_NAME,
  APP_VERSION,
  FLUSH_INTERVAL_MS,
  KEEP_AWAKE_TAG,
  RECEIVER_PORT,
  RECEIVER_URL_OVERRIDE,
  REQUEST_TIMEOUT_MS,
  SAMPLE_INTERVAL_MS,
  TRACE_CAPACITY,
} from '../config';
import {
  PROTOCOL_VERSION,
  type BatchEvent,
  type IngestEvent,
  type KeyStroke,
  type SensorSample,
  type SessionEndEvent,
  type SessionStartEvent,
} from '../lib/protocol';
import { resolveReceiverUrl } from '../lib/receiver-url';
import { createSessionId } from '../lib/session-id';
import { keyFromEdit, diffText } from '../lib/text-diff';
import { epochNow, perfNow, round3, round5, round6, sleep } from '../lib/time';
import { postJson, probeReceiver } from '../lib/transport';
import type { CaptureStats, Phase, SavedSession } from '../types';

type SessionClock = {
  id: string;
  startedAt: number;
  startPerf: number;
};

type PendingBuffers = {
  accelerometer: SensorSample[];
  gyroscope: SensorSample[];
  keys: KeyStroke[];
};

const EMPTY_STATS: CaptureStats = {
  accelerometer: 0,
  gyroscope: 0,
  keys: 0,
  accelerometerHz: 0,
  gyroscopeHz: 0,
  pending: 0,
  batches: 0,
};

/**
 * Capture engine: streams accelerometer/gyroscope samples and system-keyboard
 * edits to the receiver while a session is recording.
 */
export function useTypingCapture(width: number, height: number) {
  const receiverUrl = useMemo(
    () => resolveReceiverUrl(Constants.expoConfig?.hostUri, RECEIVER_URL_OVERRIDE, RECEIVER_PORT),
    [],
  );

  const [text, setText] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [receiverOnline, setReceiverOnline] = useState<boolean | null>(() =>
    receiverUrl ? null : false,
  );
  const [stats, setStats] = useState<CaptureStats>(EMPTY_STATS);
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [clockStart, setClockStart] = useState<number | null>(null);

  // Mutable state that must not trigger re-renders on every sensor sample.
  const textRef = useRef('');
  const recordingRef = useRef(false);
  const sessionRef = useRef<SessionClock | null>(null);
  const pendingRef = useRef<PendingBuffers>({ accelerometer: [], gyroscope: [], keys: [] });
  const totalsRef = useRef({ accelerometer: 0, gyroscope: 0, keys: 0 });
  const rateRef = useRef({
    perf: 0,
    accelerometer: 0,
    gyroscope: 0,
    accelerometerHz: 0,
    gyroscopeHz: 0,
  });
  const seqRef = useRef(0);
  const sendingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const subscriptionsRef = useRef<{ remove: () => void }[]>([]);
  const inputRef = useRef<TextInputInstance>(null);
  const traceRef = useRef<number[]>([]);
  const gravityBaselineRef = useRef(0);

  /** Milliseconds since session start on the JS monotonic clock. */
  const elapsedMs = (): number => {
    const session = sessionRef.current;
    return session ? round3(perfNow() - session.startPerf) : 0;
  };

  async function ingest(event: IngestEvent, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
    if (!receiverUrl) throw new Error('Receiver URL is not configured');
    return postJson(`${receiverUrl}/ingest`, event, timeoutMs);
  }

  // --- receiver health check on mount --------------------------------------
  useEffect(() => {
    let alive = true;
    if (!receiverUrl) return;
    void probeReceiver(receiverUrl).then((online) => {
      if (alive) setReceiverOnline(online);
    });
    return () => {
      alive = false;
    };
  }, [receiverUrl]);

  // --- cleanup on unmount ---------------------------------------------------
  useEffect(() => {
    return () => {
      recordingRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      subscriptionsRef.current.forEach((subscription) => subscription.remove());
      subscriptionsRef.current = [];
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, []);

  function recheckReceiver() {
    if (!receiverUrl) {
      setReceiverOnline(false);
      return;
    }
    setReceiverOnline(null);
    void probeReceiver(receiverUrl).then(setReceiverOnline);
  }

  // --- batched upload -------------------------------------------------------
  async function flushBatch(): Promise<boolean> {
    if (sendingRef.current) return false;
    const pending = pendingRef.current;
    if (!pending.accelerometer.length && !pending.gyroscope.length && !pending.keys.length) {
      return true;
    }
    const session = sessionRef.current;
    if (!session || !receiverUrl) return false;

    sendingRef.current = true;
    const batch: BatchEvent = {
      kind: 'batch',
      protocolVersion: PROTOCOL_VERSION,
      sessionId: session.id,
      seq: seqRef.current++,
      sentAt: epochNow(),
      accelerometer: pending.accelerometer,
      gyroscope: pending.gyroscope,
      keys: pending.keys,
    };
    pending.accelerometer = [];
    pending.gyroscope = [];
    pending.keys = [];

    try {
      const response = await ingest(batch);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setReceiverOnline(true);
      return true;
    } catch {
      // Put unsent data back in front of anything newer and retry next tick.
      pending.keys = batch.keys.concat(pending.keys);
      pending.accelerometer = batch.accelerometer.concat(pending.accelerometer);
      pending.gyroscope = batch.gyroscope.concat(pending.gyroscope);
      setReceiverOnline(false);
      return false;
    } finally {
      sendingRef.current = false;
    }
  }

  function updateStats() {
    const now = perfNow();
    const rate = rateRef.current;
    const dt = (now - rate.perf) / 1000;
    if (dt >= 0.2) {
      rate.accelerometerHz = Math.round((totalsRef.current.accelerometer - rate.accelerometer) / dt);
      rate.gyroscopeHz = Math.round((totalsRef.current.gyroscope - rate.gyroscope) / dt);
      rate.perf = now;
      rate.accelerometer = totalsRef.current.accelerometer;
      rate.gyroscope = totalsRef.current.gyroscope;
    }
    const pending = pendingRef.current;
    setStats({
      accelerometer: totalsRef.current.accelerometer,
      gyroscope: totalsRef.current.gyroscope,
      keys: totalsRef.current.keys,
      accelerometerHz: rate.accelerometerHz,
      gyroscopeHz: rate.gyroscopeHz,
      pending: pending.accelerometer.length + pending.gyroscope.length + pending.keys.length,
      batches: seqRef.current,
    });
  }

  // --- text input edits -----------------------------------------------------
  function handleTextChange(next: string) {
    const prev = textRef.current;
    if (next === prev) return;

    if (recordingRef.current && sessionRef.current) {
      const edit = diffText(prev, next);
      pendingRef.current.keys.push({
        tMs: elapsedMs(),
        key: keyFromEdit(edit.inserted, edit.removed),
        inserted: edit.inserted,
        removed: edit.removed,
        at: edit.at,
        textLen: Array.from(next).length,
      });
      totalsRef.current.keys += 1;
    }

    textRef.current = next;
    setText(next);
  }

  // --- start / stop ---------------------------------------------------------
  async function startRecording() {
    if (recordingRef.current || phase === 'recording' || phase === 'stopping') return;

    const startPerf = perfNow();
    const startedAt = epochNow();
    const id = createSessionId();
    sessionRef.current = { id, startedAt, startPerf };
    pendingRef.current = { accelerometer: [], gyroscope: [], keys: [] };
    totalsRef.current = { accelerometer: 0, gyroscope: 0, keys: 0 };
    rateRef.current = {
      perf: startPerf,
      accelerometer: 0,
      gyroscope: 0,
      accelerometerHz: 0,
      gyroscopeHz: 0,
    };
    seqRef.current = 0;
    traceRef.current = [];
    gravityBaselineRef.current = 0;
    textRef.current = '';
    setText('');
    setSessionId(id);
    setSaved(null);
    setClockStart(startPerf);
    setStats(EMPTY_STATS);
    recordingRef.current = true;
    setPhase('recording');

    try {
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    } catch {
      // Keeping the screen awake is best-effort.
    }

    // Open the standard system keyboard on the now-editable TextInput.
    requestAnimationFrame(() => inputRef.current?.focus());

    Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
    Gyroscope.setUpdateInterval(SAMPLE_INTERVAL_MS);

    const accelerometerSub = Accelerometer.addListener(({ x, y, z, timestamp }) => {
      if (!recordingRef.current) return;
      pendingRef.current.accelerometer.push([
        elapsedMs(),
        round6(timestamp),
        round5(x),
        round5(y),
        round5(z),
      ]);
      totalsRef.current.accelerometer += 1;

      // Dynamic magnitude above the slow gravity baseline, for the live trace.
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      if (gravityBaselineRef.current === 0) gravityBaselineRef.current = magnitude;
      const dynamic = Math.abs(magnitude - gravityBaselineRef.current);
      gravityBaselineRef.current += (magnitude - gravityBaselineRef.current) * 0.01;
      const buffer = traceRef.current;
      buffer.push(dynamic);
      if (buffer.length > TRACE_CAPACITY) buffer.shift();
    });
    const gyroscopeSub = Gyroscope.addListener(({ x, y, z, timestamp }) => {
      if (!recordingRef.current) return;
      pendingRef.current.gyroscope.push([
        elapsedMs(),
        round6(timestamp),
        round5(x),
        round5(y),
        round5(z),
      ]);
      totalsRef.current.gyroscope += 1;
    });
    subscriptionsRef.current = [accelerometerSub, gyroscopeSub];

    const startEvent: SessionStartEvent = {
      kind: 'session_start',
      protocolVersion: PROTOCOL_VERSION,
      sessionId: id,
      startedAt,
      device: {
        model: Device.modelName ?? 'unknown',
        os: `${Platform.OS} ${Device.osVersion ?? Platform.Version}`,
      },
      screen: { width, height },
      sensorIntervalMs: SAMPLE_INTERVAL_MS,
      keyboard: 'system',
      app: { name: APP_NAME, version: APP_VERSION },
    };
    void ingest(startEvent)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setReceiverOnline(true);
      })
      .catch(() => setReceiverOnline(false));

    timerRef.current = setInterval(() => {
      updateStats();
      void flushBatch();
    }, FLUSH_INTERVAL_MS);
  }

  async function stopRecording() {
    if (!sessionRef.current || !recordingRef.current) return;
    const session = sessionRef.current;
    setPhase('stopping');
    recordingRef.current = false;
    inputRef.current?.blur();
    Keyboard.dismiss();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    subscriptionsRef.current.forEach((subscription) => subscription.remove());
    subscriptionsRef.current = [];
    try {
      await deactivateKeepAwake(KEEP_AWAKE_TAG);
    } catch {
      // ignore
    }

    const durationMs = Math.round(perfNow() - session.startPerf);
    const seconds = durationMs / 1000;

    // Let any in-flight request finish (a tunnel can be slow), then send what is left.
    let guard = 0;
    while (sendingRef.current && guard++ < 240) await sleep(50);

    let flushed = await flushBatch();
    for (let attempt = 0; !flushed && attempt < 4; attempt++) {
      await sleep(600);
      flushed = await flushBatch();
    }

    let endOk = false;
    if (flushed) {
      const endEvent: SessionEndEvent = {
        kind: 'session_end',
        protocolVersion: PROTOCOL_VERSION,
        sessionId: session.id,
        endedAt: epochNow(),
        durationMs,
        text: textRef.current,
        keyCount: totalsRef.current.keys,
      };
      try {
        const response = await ingest(endEvent, 10000);
        endOk = response.ok;
      } catch {
        endOk = false;
      }
    }

    const totals = totalsRef.current;
    const pending = pendingRef.current;
    setStats({
      accelerometer: totals.accelerometer,
      gyroscope: totals.gyroscope,
      keys: totals.keys,
      accelerometerHz: 0,
      gyroscopeHz: 0,
      pending: pending.accelerometer.length + pending.gyroscope.length + pending.keys.length,
      batches: seqRef.current,
    });
    sessionRef.current = null;

    if (flushed && endOk) {
      setPhase('saved');
      setSaved({ id: session.id, keys: totals.keys, seconds });
      setReceiverOnline(true);
    } else {
      setPhase('error');
      setReceiverOnline(false);
    }
  }

  return {
    text,
    handleTextChange,
    sessionId,
    phase,
    receiverOnline,
    stats,
    saved,
    clockStart,
    isRecording: phase === 'recording',
    isSaving: phase === 'stopping',
    startRecording,
    stopRecording,
    recheckReceiver,
    inputRef,
    traceRef,
  };
}
