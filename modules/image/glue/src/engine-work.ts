// The engine's work in flight. The wasm engine is one for the realm and
// holds ONE open picture (its layer stack, its selection): an asynchronous
// operation takes the stack out while the GPU works and puts it back when
// it is done. A picture opened in the meantime would be overwritten by the
// one before, so the session waits for `idle` before it opens another.

import type { ImageEngine } from "./engine";

/** A GPU pass that never answers (a lost device) holds nothing up longer
 *  than this (ms). */
const LONGEST_WAIT = 10_000;

export interface EngineWork {
  /** The engine, its asynchronous operations counted. */
  engine: ImageEngine;
  /** Resolves once no operation runs, and none follows from one that just
   *  ended. At once when nothing is running. */
  idle(): Promise<void>;
}

export function trackEngineWork(inner: ImageEngine): EngineWork {
  let running = 0;
  const waiting = new Set<() => void>();
  const ended = () => {
    running -= 1;
    if (running > 0) return;
    for (const go of [...waiting]) go();
  };
  const doors = new Map<PropertyKey, unknown>();
  const engine = new Proxy(inner, {
    get(target, key, receiver) {
      const member: unknown = Reflect.get(target, key, receiver);
      if (typeof member !== "function") return member;
      let door = doors.get(key);
      if (!door) {
        door = (...args: unknown[]) => {
          const answer: unknown = Reflect.apply(member, target, args);
          if (answer instanceof Promise) {
            running += 1;
            answer.then(ended, ended);
          }
          return answer;
        };
        doors.set(key, door);
      }
      return door;
    },
  });
  const quiet = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(limit);
        waiting.delete(done);
        resolve();
      };
      const limit = setTimeout(done, LONGEST_WAIT);
      waiting.add(done);
    });
  return {
    engine,
    async idle() {
      const until = performance.now() + LONGEST_WAIT;
      while (running > 0 && performance.now() < until) {
        await quiet();
        // What awaited the operation goes on first, and may start another.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}
