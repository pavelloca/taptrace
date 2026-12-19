import { expect, it, vi } from 'vitest';

import { BatchUpload } from './batch-upload';
import type { BatchEvent } from './protocol';

it('drains newer samples after retrying the original batch unchanged', async () => {
  let respond!: (ok: boolean) => void;
  const send = vi.fn<(batch: BatchEvent) => Promise<boolean>>()
    .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
    .mockResolvedValue(true);
  const upload = new BatchUpload('session', send);
  upload.pending.accelerometer.push([0, 0, 1, 0, 0]);
  const first = upload.flush();
  upload.pending.gyroscope.push([10, 0.01, 0, 1, 0]);
  const draining = upload.drain();
  expect(send).toHaveBeenCalledTimes(1);
  respond(false);
  expect(await first).toBe(false);
  expect(await draining).toBe(false);
  expect(await upload.drain()).toBe(true);

  const [original, retry, next] = send.mock.calls.map(([batch]) => batch);
  expect(retry).toBe(original);
  expect(original).toMatchObject({ seq: 0, gyroscope: [] });
  expect(next).toMatchObject({ seq: 1, accelerometer: [], gyroscope: [[10, 0.01, 0, 1, 0]] });
});
