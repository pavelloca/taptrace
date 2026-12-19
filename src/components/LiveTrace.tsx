import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

const BARS = 24;
const WINDOW = 72; // ~0.72 s at 100 Hz
const HEIGHT = 34;
const FULL_SCALE_G = 0.12;
const IDLE: number[] = new Array(BARS).fill(2);

/** Peak-preserving bucketing of dynamic accel magnitude (g) into bar heights. */
function toHeights(samples: number[]): number[] {
  const width = Math.max(BARS, Math.min(WINDOW, samples.length));
  const offset = samples.length - width;
  const heights: number[] = [];
  for (let bar = 0; bar < BARS; bar++) {
    const start = offset + Math.floor(bar * width / BARS);
    const end = offset + Math.floor((bar + 1) * width / BARS);
    let peak = 0;
    for (let i = Math.max(0, start); i < end; i++) {
      peak = Math.max(peak, samples[i]);
    }
    const fraction = Math.min(1, Math.sqrt(peak / FULL_SCALE_G));
    heights.push(Math.max(2, Math.round(fraction * HEIGHT)));
  }
  return heights;
}

type Props = {
  buffer: { current: number[] };
  active: boolean;
};

/** Small live accelerometer trace; isolated so it never re-renders the screen. */
export function LiveTrace({ buffer, active }: Props) {
  const [heights, setHeights] = useState<number[]>(IDLE);
  const lastRef = useRef<number[]>(IDLE);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const next = toHeights(buffer.current);
      if (next.some((v, i) => v !== lastRef.current[i])) {
        lastRef.current = next;
        setHeights(next);
      }
    };
    const kick = setTimeout(tick, 0);
    const id = setInterval(tick, 70);
    return () => {
      clearTimeout(kick);
      clearInterval(id);
    };
  }, [active, buffer]);

  const shown = active ? heights : IDLE;

  return (
    <View
      style={styles.wrap}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.baseline} />
      {shown.map((h, i) => (
        <View
          key={i}
          style={[
            styles.bar,
            { height: h },
            active ? styles.barLive : styles.barIdle,
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: 108,
    height: HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  baseline: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: HEIGHT / 2,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.hairStrong,
  },
  bar: {
    width: 3,
    borderRadius: 2,
  },
  barLive: {
    backgroundColor: colors.ink,
    opacity: 0.82,
  },
  barIdle: {
    backgroundColor: colors.hairStrong,
    opacity: 0.75,
  },
});
