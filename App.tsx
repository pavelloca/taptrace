import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ErrorBoundary } from './src/components/ErrorBoundary';
import { CaptureScreen } from './src/screens/CaptureScreen';

export default function App() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <CaptureScreen />
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
