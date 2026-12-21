import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ElapsedClock } from '../components/ElapsedClock';
import { LiveTrace } from '../components/LiveTrace';
import { RecordingDot } from '../components/RecordingDot';
import { APP_NAME } from '../config';
import { useTypingCapture } from '../hooks/useTypingCapture';
import { colors } from '../theme';
import { styles } from './captureScreen.styles';

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricValue} numberOfLines={1}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function formatRate(hz: number): string {
  return hz > 0 ? `${hz} Hz` : '—';
}

export function CaptureScreen() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const {
    text,
    handleTextChange,
    sessionId,
    phase,
    receiverOnline,
    stats,
    saved,
    clockStart,
    isRecording,
    isSaving,
    startRecording,
    stopRecording,
    recheckReceiver,
    inputRef,
    traceRef,
  } = useTypingCapture(width, height);

  const charCount = useMemo(() => Array.from(text).length, [text]);

  // While the keyboard is up, drop secondary copy so the transcript and the
  // primary action always stay above it on every iPhone size.
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);
  const compact = keyboardOpen;

  let receiverLabel = 'Checking receiver…';
  if (receiverOnline !== null) receiverLabel = receiverOnline ? 'Receiver online' : 'Receiver offline';

  let stateTitle = 'Ready to record';
  let stateSub = 'Type on the keyboard. Motion and text are saved to separate JSON files on your computer.';
  if (isRecording) {
    stateTitle = 'Recording';
    stateSub = 'Motion samples and edits to this text are timestamped.';
  } else if (phase === 'stopping') {
    stateTitle = 'Saving…';
    stateSub = 'Sending the remaining samples to the receiver.';
  } else if (phase === 'saved' && saved) {
    stateTitle = 'Saved';
    stateSub = `${saved.seconds.toFixed(1)} s recorded · ${saved.id}.json`;
  } else if (phase === 'error') {
    stateTitle = 'Not saved';
    stateSub =
      "Couldn't reach the receiver. Start it with `npm run receiver` and keep both devices on the same Wi-Fi.";
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.container,
            { paddingBottom: compact ? 10 : Math.max(insets.bottom, 14) },
          ]}
        >
          <View style={[styles.header, compact && styles.headerCompact]}>
            <Text style={styles.wordmark} accessibilityRole="header">
              {APP_NAME}
            </Text>
            <Pressable
              onPress={recheckReceiver}
              hitSlop={8}
              style={({ pressed }) => [styles.pill, pressed && styles.pillPressed]}
              accessibilityRole="button"
              accessibilityLabel={receiverLabel}
              accessibilityHint="Checks the connection again"
            >
              <View
                style={[
                  styles.pillDot,
                  receiverOnline === true && styles.pillDotOk,
                  receiverOnline === false && styles.pillDotOff,
                ]}
              />
              <Text style={styles.pillText}>{receiverLabel}</Text>
            </Pressable>
          </View>

          <View style={[styles.statusRow, compact && styles.statusRowCompact]}>
            <View style={styles.statusLeft}>
              <View style={styles.stateLine}>
                {isRecording && <RecordingDot />}
                {phase === 'saved' ? (
                  <View style={styles.savedBadge} accessible accessibilityLabel="Saved">
                    <Text style={styles.savedBadgeCheck}>✓</Text>
                    <Text style={styles.savedBadgeText}>Saved</Text>
                  </View>
                ) : (
                  <Text
                    style={[
                      styles.stateTitle,
                      (isRecording || phase === 'error') && styles.stateTitleLive,
                    ]}
                    numberOfLines={1}
                  >
                    {stateTitle}
                  </Text>
                )}
              </View>
              {!compact && (
                <Text
                  style={[styles.stateSub, phase === 'error' && styles.stateSubError]}
                  numberOfLines={3}
                >
                  {stateSub}
                </Text>
              )}
            </View>
            <View style={styles.clockWrap}>
              <ElapsedClock
                key={clockStart ?? 'idle'}
                startedAt={clockStart}
                running={isRecording}
              />
            </View>
          </View>

          <View style={[styles.sheet, compact && styles.sheetCompact, isRecording && styles.sheetLive]}>
            <TextInput
              ref={inputRef}
              style={styles.input}
              value={text}
              onChangeText={handleTextChange}
              editable={isRecording}
              multiline
              autoCorrect={false}
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              textContentType="none"
              keyboardAppearance="light"
              keyboardType="default"
              smartInsertDelete={false}
              placeholder={isRecording ? 'Start typing…' : 'Your words will appear here.'}
              placeholderTextColor={colors.faint}
              selectionColor={colors.accent}
              underlineColorAndroid="transparent"
              accessibilityLabel="Transcript"
            />
            <View style={styles.sheetFoot}>
              <Text style={[styles.sheetMeta, styles.sheetMetaId]} numberOfLines={1}>
                {sessionId || 'New session'}
              </Text>
              <Text style={styles.sheetMeta} numberOfLines={1}>
                {charCount} {charCount === 1 ? 'char' : 'chars'} · system keyboard
              </Text>
            </View>
          </View>

          <View style={[styles.telemetry, compact && styles.telemetryCompact]}>
            <View style={styles.traceCol}>
              <LiveTrace buffer={traceRef} active={isRecording} />
              <Text style={styles.traceLabel}>Motion</Text>
            </View>
            <View style={styles.vRule} />
            <View style={styles.metrics}>
              <Metric label="Edits" value={stats.keys} />
              <Metric label="Accel" value={formatRate(stats.accelerometerHz)} />
              <Metric label="Gyro" value={formatRate(stats.gyroscopeHz)} />
            </View>
          </View>

          <Pressable
            onPress={isRecording ? stopRecording : startRecording}
            disabled={isSaving}
            style={({ pressed }) => [
              styles.cta,
              compact && styles.ctaCompact,
              pressed && !isSaving && styles.ctaPressed,
              isSaving && styles.ctaBusy,
            ]}
            accessibilityRole="button"
            accessibilityLabel={isRecording ? 'Stop recording and save' : 'Start recording'}
          >
            {isSaving ? (
              <>
                <ActivityIndicator color={colors.sheet} size="small" />
                <Text style={styles.ctaText}>Saving…</Text>
              </>
            ) : (
              <>
                <View style={isRecording ? styles.stopGlyph : styles.recGlyph} />
                <Text style={styles.ctaText}>
                  {isRecording ? 'Stop & save' : 'Start recording'}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
