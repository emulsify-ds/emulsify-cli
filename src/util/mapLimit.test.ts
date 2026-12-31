import { setImmediate } from 'node:timers/promises';
import mapLimit from './mapLimit.js';

it('limits concurrent work and returns results in input order', async () => {
  const { signal } = new AbortController();
  const slots = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
  const started: number[] = [];
  const result = mapLimit(
    ['a', 'b', 'c'],
    2,
    async (item, index, received) => {
      expect(received).toBe(signal);
      started.push(index);
      await slots[index].promise;
      return item.toUpperCase();
    },
    signal,
  );

  await setImmediate();
  expect(started).toEqual([0, 1]);
  slots[1].resolve();
  await setImmediate();
  expect(started).toEqual([0, 1, 2]);
  slots[2].resolve();
  slots[0].resolve();
  await expect(result).resolves.toEqual(['A', 'B', 'C']);
});

it.each(['failure', 'undefined rejection', 'abort'])(
  'stops scheduling and waits for active work after %s',
  async (cause) => {
    const controller = new AbortController();
    const slots = Array.from({ length: 3 }, () =>
      Promise.withResolvers<void>(),
    );
    const started: number[] = [];
    const result = mapLimit(
      slots,
      2,
      async (slot, index) => {
        started.push(index);
        await slot.promise;
      },
      controller.signal,
    );
    const settled = jest.fn();
    result.then(settled, settled);

    const reason =
      cause === 'undefined rejection' ? undefined : new Error(cause);
    if (cause === 'abort') {
      controller.abort(reason);
      slots[0].resolve();
    } else {
      slots[0].reject(reason);
    }
    await setImmediate();
    expect(started).toEqual([0, 1]);
    expect(settled).not.toHaveBeenCalled();

    slots[1].reject(new Error('late failure'));
    await expect(result).rejects.toBe(reason);
    expect(started).toEqual([0, 1]);
  },
);

it('does not start work when already aborted', async () => {
  const run = jest.fn(async () => 1);
  const signal = AbortSignal.abort(new Error('stopped'));
  await expect(mapLimit([1], 32, run, signal)).rejects.toBe(signal.reason);
  expect(run).not.toHaveBeenCalled();
});

it('rejects limits that cannot schedule work', async () => {
  const { signal } = new AbortController();
  await expect(mapLimit([1], 0, async () => 1, signal)).rejects.toThrow(
    RangeError,
  );
});
