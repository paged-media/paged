/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The document a session holds, where the editor has several open
// (extensions ADR 1117): for a built-in whose session is one at a time
// (a workbook, a data session) and takes a while to write or restore. What
// is small and at hand for each document is `perDocument`'s.
//
// The session holds one document at a time: each `document.onDidOpen` drops
// what it has and restores the document that came on screen. Work begun in
// the last one may still run by then: the host awaits `document.onWillSave`
// before a switch, ten seconds at most, and awaits nothing when a tab
// closes. A session dropped under running work would give the rest of it the
// next document's doors and state. So the session stays in its document
// until its work has ended:
//
// · `host` is the bundle's host with the document doors on the document the
//   session holds, whatever is on screen;
// · `run` and `work` say what work is, `enter` begins some;
// · `follow` takes the session on to the document that came on screen, at
//   once when nothing runs.
//
// Under a host with one document, `host` is the host itself and the session
// follows every open at once, as it did before documents had tabs.

import type {
  BundleHost,
  DocumentOpenedEvent,
} from "@paged-media/plugin-sdk/api";

/** The doors `host.forDocument` keeps on one document, and `objects`, which
 *  it does not: that one refuses while another document is on screen. */
const DOORS: ReadonlySet<PropertyKey> = new Set<keyof BundleHost>([
  "document",
  "selection",
  "render",
  "text",
  "parts",
  "media",
  "assets",
  "images",
  "comments",
  "nativeDocument",
  "model",
  "objects",
]);

/** How long the work of a closed document may go on. Its doors refuse, so it
 *  ends by itself unless it waits on something that never answers. */
const CLOSED_MS = 10_000;

/** A wait given up because its document is being left. */
export class DocumentLeft extends Error {
  constructor() {
    super("another document is on screen");
    this.name = "DocumentLeft";
  }
}

export interface HeldDocument {
  /** The bundle's host, its document doors on the document held. */
  readonly host: BundleHost;
  /** Whether another document is on screen while work here still runs. */
  left(): boolean;
  /** The session stays in its document until `work` has ended. */
  run<T>(work: Promise<T>): Promise<T>;
  /** Every promise the methods of `api` answer is work, but for those of the
   *  methods named in `free`. Answers `api`. */
  work<T extends object>(api: T, free?: readonly (keyof T)[]): T;
  /** Begin `work` in the document on screen: once the session has taken it
   *  up. Work that runs never waits for this. */
  enter<T>(work: () => Promise<T>): Promise<T>;
  /** A wait on something outside the document (the network): it ends with a
   *  {@link DocumentLeft} when the document is left, which it does not hold
   *  up. */
  whileHere<T>(wait: Promise<T>): Promise<T>;
  /** Before a switch: resolves when no work runs. */
  settled(): Promise<void>;
  /** Another document is on screen. `leave` writes what the one held still
   *  has to write (null: nothing); `adopt` drops it (`behind`: it is still
   *  open) and restores the new one. Answers when that is done, or when yet
   *  another document took over. */
  follow(
    opened: Pick<DocumentOpenedEvent, "returning"> | undefined,
    leave: () => Promise<unknown> | null,
    adopt: (behind: boolean) => Promise<unknown>,
  ): Promise<void>;
  /** A value of each open document's own: `current` is the one held's. A
   *  document come back to has it as it was left; `drop` ends the one of a
   *  document that is no longer open. */
  own<T>(make: () => T, drop?: (value: T) => void): { readonly current: T };
  dispose(): void;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `follows`: whether the session is a document's at all. */
export function holdDocument(app: BundleHost, follows = true): HeldDocument {
  const several = follows && typeof app.forDocument === "function";
  const activeId = () =>
    several ? (app.document?.activeId?.() ?? null) : null;
  const isOpen = (id: string | null) =>
    id !== null && several && app.forDocument(id) !== null;

  /** The document held; null where the host does not name its documents. */
  let held = activeId();
  const hostOf = (id: string | null) =>
    (id !== null && several && app.forDocument(id)) || app;
  /** The host kept on it: what work goes on with once another is on screen. */
  let pinned = hostOf(held);
  let here = app;
  let switches = 0;
  let arriving: Promise<void> | null = null;
  const running = new Set<Promise<unknown>>();
  const owned: {
    values: Map<string | null, unknown>;
    drop: (value: never) => void;
  }[] = [];

  const doors = new Map<PropertyKey, object>();
  // Late bound, member by member: a door taken before a wait is still the
  // held document's after it.
  const door = (key: keyof BundleHost): unknown => {
    const first = here[key];
    if (typeof first !== "object" || first === null) return first;
    let made = doors.get(key);
    if (!made) {
      made = new Proxy(first, {
        get(_first, member) {
          const at = here[key] as object;
          const v: unknown = Reflect.get(at, member, at);
          if (typeof v !== "function") return v;
          if (key === "objects" && here !== app)
            return () => Promise.reject(new DocumentLeft());
          // Changes are told of the document on screen alone: those of the
          // next one are not this one's.
          if (key === "document" && member === "onDidChange")
            return (listener: (e: unknown) => void) =>
              app.document.onDidChange((e) => {
                if (here === app) listener(e);
              });
          return v.bind(at) as unknown;
        },
        has: (_first, member) => member in (here[key] as object),
      });
      doors.set(key, made);
    }
    return made;
  };
  const host = several
    ? new Proxy(app, {
        get: (target, key) =>
          DOORS.has(key)
            ? door(key as keyof BundleHost)
            : Reflect.get(target, key, target),
      })
    : app;

  let giveUp: () => void = () => {};
  let gone: Promise<never>;
  function endWaits(): void {
    giveUp();
    gone = new Promise<never>((_, reject) => {
      giveUp = () => reject(new DocumentLeft());
    });
    gone.catch(() => {});
  }
  endWaits();

  function run<T>(work: Promise<T>): Promise<T> {
    running.add(work);
    const ended = () => void running.delete(work);
    work.then(ended, ended);
    return work;
  }

  /** Resolves when no work runs. That of a document no longer open is given
   *  up on after a while (`CLOSED_MS`). */
  async function ended(open: () => boolean): Promise<void> {
    let closedAt: number | null = null;
    while (running.size > 0) {
      endWaits();
      await Promise.race([Promise.allSettled([...running]), pause(1_000)]);
      // The next step of a command starts just after the last one ended.
      await pause(0);
      if (open()) continue;
      closedAt ??= Date.now();
      if (Date.now() - closedAt > CLOSED_MS) return;
    }
  }

  function take(returning: boolean): void {
    here = app;
    held = activeId();
    pinned = hostOf(held);
    for (const { values, drop } of owned)
      for (const [id, value] of [...values]) {
        if (isOpen(id) && (id !== held || returning)) continue;
        values.delete(id);
        drop(value as never);
      }
  }

  return {
    host,
    left: () => here !== app,
    run,
    work(api, free = []) {
      for (const key of Object.keys(api) as (keyof typeof api)[]) {
        const fn: unknown = api[key];
        if (typeof fn !== "function" || free.includes(key)) continue;
        api[key] = function (this: unknown, ...args: unknown[]) {
          const out: unknown = Reflect.apply(fn, this ?? api, args);
          return out instanceof Promise ? run(out) : out;
        } as never;
      }
      return api;
    },
    enter(work) {
      if (!arriving) return run(work());
      return (async () => {
        while (arriving) await arriving.catch(() => {});
        return run(work());
      })();
    },
    whileHere: (wait) => Promise.race([wait, gone]),
    settled: () => ended(() => true),
    follow(opened, leave, adopt) {
      const mine = ++switches;
      const returning = opened?.returning === true;
      const last = held;
      // One replaced in its place keeps no id of its own.
      const behind = () => isOpen(last) && (returning || last !== activeId());
      const go = () => {
        const open = behind();
        take(returning);
        return adopt(open);
      };
      endWaits();
      let done: Promise<unknown>;
      if (pinned === app) done = go();
      else {
        here = pinned;
        const writes = running.size === 0 && behind() ? leave() : null;
        if (writes) void run(writes);
        if (running.size === 0) done = go();
        else
          done = (async () => {
            await ended(behind);
            // What the work that just ended left to write.
            const rest = mine === switches && behind() ? leave() : null;
            if (rest) await run(rest).catch(() => {});
            if (mine === switches) await go();
          })();
      }
      const arrival: Promise<void> = done
        .finally(() => {
          if (arriving === arrival) arriving = null;
        })
        .then(() => {});
      arriving = arrival;
      return arrival;
    },
    own<T>(make: () => T, drop: (value: T) => void = () => {}) {
      const values = new Map<string | null, T>();
      owned.push({ values, drop });
      return {
        get current(): T {
          if (!values.has(held)) values.set(held, make());
          return values.get(held) as T;
        },
      };
    },
    dispose() {
      for (const { values, drop } of owned) {
        for (const value of values.values()) drop(value as never);
        values.clear();
      }
    },
  };
}
