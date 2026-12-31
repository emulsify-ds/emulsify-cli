/** Stop scheduling on failure or abort, then drain active work before rollback. */
export default async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number, signal: AbortSignal) => Promise<R>,
  signal: AbortSignal,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError('Concurrency must be a positive integer.');

  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { reason: unknown } | undefined;

  async function worker() {
    while (!failure && !signal.aborted && next < items.length) {
      const index = next++;
      try {
        results[index] = await run(items[index], index, signal);
      } catch (error) {
        failure ??= { reason: signal.aborted ? signal.reason : error };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(items.length, limit) }, worker),
  );
  if (failure) throw failure.reason;
  signal.throwIfAborted();
  return results;
}
