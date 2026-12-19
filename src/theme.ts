import { Platform } from 'react-native';

/** Warm paper palette: ink on limestone, one vermilion signal colour. */
export const colors = {
  paper: '#F2EFE8',
  sheet: '#FCFBF7',
  ink: '#1A1813',
  inkSoft: '#3D3A32',
  muted: '#6B665B',
  faint: '#A9A396',
  hair: '#DED8CB',
  hairStrong: '#C8C1B1',
  accent: '#D9482B',
  moss: '#2F7D5B',
} as const;

export const fonts = {
  // System Avenir Next on iOS: no runtime font downloads, zero native risk in Expo Go.
  display: Platform.select({ ios: 'AvenirNext-Bold', android: 'sans-serif', default: 'system-ui' }),
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  monoBold: Platform.select({ ios: 'Menlo-Bold', android: 'monospace', default: 'monospace' }),
} as const;
