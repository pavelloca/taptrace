import { StatusBar } from 'expo-status-bar';
import { Component, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { APP_NAME } from '../config';
import { colors, fonts } from '../theme';

type Props = { children: ReactNode };
type State = { message: string | null };

/** Last-resort fallback so a render error never leaves a blank screen. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  render() {
    if (this.state.message) {
      return (
        <View style={styles.fallback}>
          <StatusBar style="dark" />
          <Text style={styles.fallbackTitle}>{APP_NAME} hit an error</Text>
          <Text style={styles.fallbackBody}>{this.state.message}</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  fallback: {
    flex: 1,
    backgroundColor: colors.paper,
    paddingHorizontal: 24,
    paddingTop: 120,
  },
  fallbackTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 10,
  },
  fallbackBody: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.inkSoft,
  },
});
