import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { colors, fonts } from '../theme';

type Props = {
  startedAt: number | null;
  running: boolean;
};

/**
 * Monospaced session clock. Remount (via `key`) for each new session so it
 * starts from 0:00.0; when `running` turns false it freezes on the last value.
 */
export function ElapsedClock({ startedAt, running }: Props) {
  const [ms, setMs] = useState(0);

  useEffect(() => {
    if (startedAt == null || !running) return;
    const id = setInterval(() => {
      setMs(Math.max(0, performance.now() - startedAt));
    }, 100);
    return () => clearInterval(id);
  }, [startedAt, running]);

  const total = Math.max(0, ms) / 1000;
  const mins = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total * 10) % 10);
  const label = `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;

  return (
    <Text
      style={[styles.clock, startedAt == null && styles.idle]}
      accessibilityLabel={`Elapsed time ${mins} minutes, ${secs} seconds`}
    >
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  clock: {
    fontFamily: fonts.mono,
    fontSize: 25,
    lineHeight: 32,
    letterSpacing: -0.8,
    color: colors.ink,
    textAlign: 'right',
  },
  idle: {
    color: colors.faint,
  },
});
