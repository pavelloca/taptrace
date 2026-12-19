export type Phase = 'idle' | 'recording' | 'stopping' | 'saved' | 'error';

export type CaptureStats = {
  keys: number;
  accelerometerHz: number;
  gyroscopeHz: number;
};

export type SavedSession = {
  id: string;
  keys: number;
  seconds: number;
};
