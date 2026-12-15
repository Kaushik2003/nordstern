import { AbortedError } from './errors.js';

/**
 * Race a promise against a caller's AbortSignal and an optional deadline. Used for steps that
 * cannot themselves be cancelled (a wallet popup): the SDK stops WAITING at once and cleans up
 * its listeners/timers, even if the wallet promise settles later (its result is then ignored).
 */
export function raceAbort<T>(p: Promise<T>, signal?: AbortSignal, deadline?: { ms: number; error: () => Error }): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortedError());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => { if (timer) clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    const onAbort = () => { done(); reject(new AbortedError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (deadline) timer = setTimeout(() => { done(); reject(deadline.error()); }, Math.max(0, deadline.ms));
    p.then((v) => { done(); resolve(v); }, (e) => { done(); reject(e); });
  });
}
