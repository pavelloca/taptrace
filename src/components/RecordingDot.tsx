import { useEffect, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { colors } from '../theme';

/** Pulsing vermilion dot shown beside the "Recording" title. */
export function RecordingDot() {
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.22, duration: 620, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 620, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View style={[styles.dot, { opacity }]} />;
}

const styles = StyleSheet.create({
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
});
