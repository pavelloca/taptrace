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
  type IngestEvent,
  type SessionEndEvent,
  type SessionStartEvent,
} from '../lib/protocol';
import { BatchUpload } from '../lib/batch-upload';
import { resolveReceiverUrl } from '../lib/receiver-url';
import { createSessionId } from '../lib/session-id';
import { keyFromEdit, diffText } from '../lib/text-diff';
import { perfNow, round3, round5, round6, sleep } from '../lib/time';
import { postJson, probeReceiver } from '../lib/transport';
import type { CaptureStats, Phase, SavedSession } from '../types';

type RecordingSession = {
  id: string;
  startPerf: number;
  upload: BatchUpload;
  startEvent: SessionStartEvent;
  startAccepted: Promise<boolean>;
};

const EMPTY_STATS: CaptureStats = {
  keys: 0,
  accelerometerHz: 0,
  gyroscopeHz: 0,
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
  const sessionRef = useRef<RecordingSession | null>(null);
  const totalsRef = useRef({ accelerometer: 0, gyroscope: 0, keys: 0 });
  const rateRef = useRef({
    perf: 0,
    accelerometer: 0,
    gyroscope: 0,
    accelerometerHz: 0,
    gyroscopeHz: 0,
  });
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

  async function ingest(event: IngestEvent, timeoutMs = REQUEST_TIMEOUT_MS): Promise<boolean> {
    if (!receiverUrl) return false;
    try {
      const response = await postJson(`${receiverUrl}/ingest`, event, timeoutMs);
      setReceiverOnline(response.ok);
      return response.ok;
    } catch {
      setReceiverOnline(false);
      return false;
    }
  }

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

  useEffect(() => {
    return () => {
      recordingRef.current = false;
      sessionRef.current = null;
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
    setStats({
      keys: totalsRef.current.keys,
      accelerometerHz: rate.accelerometerHz,
      gyroscopeHz: rate.gyroscopeHz,
    });
  }

  function handleTextChange(next: string) {
    const prev = textRef.current;
    if (next === prev) return;

    if (recordingRef.current && sessionRef.current) {
      const edit = diffText(prev, next);
      sessionRef.current.upload.pending.keys.push({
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

  async function startRecording() {
    if (sessionRef.current) return;

    const startPerf = perfNow();
    const startedAt = Date.now();
    const id = createSessionId();
    const upload = new BatchUpload(id, ingest);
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
    const session = { id, startPerf, upload, startEvent, startAccepted: ingest(startEvent) };
    sessionRef.current = session;
    totalsRef.current = { accelerometer: 0, gyroscope: 0, keys: 0 };
    rateRef.current = {
      perf: startPerf,
      accelerometer: 0,
      gyroscope: 0,
      accelerometerHz: 0,
      gyroscopeHz: 0,
    };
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
    if (!recordingRef.current || sessionRef.current !== session) return;

    // Open the standard system keyboard on the now-editable TextInput.
    requestAnimationFrame(() => inputRef.current?.focus());

    Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
    Gyroscope.setUpdateInterval(SAMPLE_INTERVAL_MS);

    const accelerometerSub = Accelerometer.addListener(({ x, y, z, timestamp }) => {
      if (!recordingRef.current) return;
      upload.pending.accelerometer.push([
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
      upload.pending.gyroscope.push([
        elapsedMs(),
        round6(timestamp),
        round5(x),
        round5(y),
        round5(z),
      ]);
      totalsRef.current.gyroscope += 1;
    });
    subscriptionsRef.current = [accelerometerSub, gyroscopeSub];

    timerRef.current = setInterval(() => {
      updateStats();
      void upload.flush();
    }, FLUSH_INTERVAL_MS);
  }

  async function stopRecording() {
    if (!sessionRef.current || !recordingRef.current) return;
    const session = sessionRef.current;
    const endedAt = Date.now();
    const durationMs = Math.round(perfNow() - session.startPerf);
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

    const seconds = durationMs / 1000;
    let flushed = await session.upload.drain();
    for (let attempt = 0; !flushed && attempt < 4; attempt++) {
      await sleep(600);
      flushed = await session.upload.drain();
    }

    let endOk = false;
    if (flushed && ((await session.startAccepted) || (await ingest(session.startEvent)))) {
      const endEvent: SessionEndEvent = {
        kind: 'session_end',
        protocolVersion: PROTOCOL_VERSION,
        sessionId: session.id,
        endedAt,
        durationMs,
        text: textRef.current,
        keyCount: totalsRef.current.keys,
      };
      endOk = await ingest(endEvent, 10000);
      if (!endOk) endOk = await ingest(endEvent, 10000);
    }

    const totals = totalsRef.current;
    setStats({ ...EMPTY_STATS, keys: totals.keys });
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
