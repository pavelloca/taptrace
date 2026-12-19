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
  const recent = samples.length > WINDOW ? samples.slice(samples.length - WINDOW) : samples;
  const src = new Array<number>(Math.max(BARS, recent.length)).fill(0);
  const off = src.length - recent.length;
  for (let i = 0; i < recent.length; i++) src[off + i] = recent[i];

  const out: number[] = [];
  for (let b = 0; b < BARS; b++) {
    const i0 = Math.floor((b * src.length) / BARS);
    const i1 = Math.max(i0 + 1, Math.floor(((b + 1) * src.length) / BARS));
    let mx = 0;
    for (let i = i0; i < i1 && i < src.length; i++) if (src[i] > mx) mx = src[i];
    const h = Math.min(1, Math.sqrt(mx / FULL_SCALE_G));
    out.push(Math.max(2, Math.round(h * HEIGHT)));
  }
  return out;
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
