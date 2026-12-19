import { describe, expect, it } from 'vitest';

import { resolveReceiverUrl } from './receiver-url';

describe('resolveReceiverUrl', () => {
  it('prefers an explicit override and strips trailing slashes', () => {
    expect(resolveReceiverUrl('192.168.1.5:8081', 'http://10.0.0.2:9000///')).toBe(
      'http://10.0.0.2:9000',
    );
  });

  it('uses the LAN address of the Expo dev server', () => {
    expect(resolveReceiverUrl('192.168.1.10:8081')).toBe('http://192.168.1.10:8010');
    expect(resolveReceiverUrl('10.0.0.5:8081')).toBe('http://10.0.0.5:8010');
    expect(resolveReceiverUrl('172.16.0.2:8081')).toBe('http://172.16.0.2:8010');
    expect(resolveReceiverUrl('172.31.255.1:8081')).toBe('http://172.31.255.1:8010');
    expect(resolveReceiverUrl('exp://192.168.0.10:8081')).toBe('http://192.168.0.10:8010');
    expect(resolveReceiverUrl('macbook.local:8081')).toBe('http://macbook.local:8010');
  });

  it('does not treat public 172.x addresses as LAN', () => {
    expect(resolveReceiverUrl('172.32.0.2:8081')).toBe('https://172.32.0.2');
  });

  it('points localhost at the local machine', () => {
    expect(resolveReceiverUrl('localhost:8081')).toBe('http://127.0.0.1:8010');
    expect(resolveReceiverUrl('127.0.0.1:8081')).toBe('http://127.0.0.1:8010');
  });

  it('uses https for Expo tunnel hosts', () => {
    expect(resolveReceiverUrl('abc-xyz.anonymous.8081.exp.direct')).toBe(
      'https://abc-xyz.anonymous.8081.exp.direct',
    );
    expect(resolveReceiverUrl('https://demo.on.expo.app')).toBe('https://demo.on.expo.app');
  });

  it('respects a custom port', () => {
    expect(resolveReceiverUrl('192.168.1.10:8081', undefined, 9000)).toBe(
      'http://192.168.1.10:9000',
    );
  });

  it('returns null when nothing is known', () => {
    expect(resolveReceiverUrl(undefined)).toBeNull();
    expect(resolveReceiverUrl('')).toBeNull();
    expect(resolveReceiverUrl('', '   ')).toBeNull();
  });
});
