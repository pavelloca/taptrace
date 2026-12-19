export type Phase = 'idle' | 'recording' | 'stopping' | 'saved' | 'error';

export type CaptureStats = {
  accelerometer: number;
  gyroscope: number;
  keys: number;
  accelerometerHz: number;
  gyroscopeHz: number;
  pending: number;
  batches: number;
};

export type SavedSession = {
  id: string;
  keys: number;
  seconds: number;
};
