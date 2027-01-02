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

// A bundle's task among the keys, `host.text.inTurn` (extensions ADR 348,
// amendment 10). Typing waits for it, so it may not wait for just anything.

import type { BundleHost } from "@paged-media/plugin-api";

import type { TextSelectionBackend } from "./text-selection";

/** How long a task may wait for anything but the document. */
export const PATIENCE_MS = 5000;

/** The doors a slow document answers late. */
const DOCUMENT_DOORS = new Set<PropertyKey>([
  "document",
  "model",
  "objects",
  "selection",
  "text",
] satisfies (keyof BundleHost)[]);

/** `host` as a task has it: `asked` hears of each answer the document owes
 *  it, and once `over` every door refuses. */
function hostOfTask(
  host: BundleHost,
  over: () => boolean,
  asked: (answer: Promise<unknown>) => void,
): BundleHost {
  const call =
    (of: object, name: PropertyKey, method: unknown, counts: boolean) =>
    (...args: unknown[]): unknown => {
      if (over())
        throw new Error(
          `host.${String(name)}: this task's turn among the keys is over`,
        );
      const answer: unknown = Reflect.apply(method as () => unknown, of, args);
      if (counts && answer instanceof Promise) asked(answer);
      return answer;
    };
  const door = (of: object, name: PropertyKey) =>
    new Proxy(
      {},
      {
        get(_target, key) {
          const member: unknown = Reflect.get(of, key);
          return typeof member === "function"
            ? call(of, key, member, DOCUMENT_DOORS.has(name))
            : member;
        },
      },
    );
  return new Proxy({} as BundleHost, {
    get(_target, key) {
      const member: unknown = Reflect.get(host, key);
      if (key === "forDocument" && member)
        return (docId: string) => {
          const kept = host.forDocument?.(docId);
          return kept ? hostOfTask(kept, over, asked) : null;
        };
      if (typeof member === "function") return call(host, key, member, false);
      return typeof member === "object" && member !== null
        ? door(member, key)
        : member;
    },
  });
}

/** Run `task` in `take`'s order, or at once without one. */
export function runInTurn<T>(
  task: (host: BundleHost) => Promise<T>,
  host: BundleHost,
  take: TextSelectionBackend["inTurn"],
  warn: (message: string) => void,
  patience = PATIENCE_MS,
): Promise<T | undefined> {
  if (!take) return task(host);
  return take(
    () =>
      new Promise<T | undefined>((resolve, reject) => {
        let state: "running" | "done" | "over" = "running";
        let owed = 0;
        let clock: ReturnType<typeof setTimeout> | undefined;
        const wait = () => {
          if (state !== "running") return;
          clock = setTimeout(() => {
            state = "over";
            warn(
              `text.inTurn: a task did not end within ${patience / 1000} s; typing goes on without it`,
            );
            resolve(undefined);
          }, patience);
        };
        const answered = () => {
          if (--owed === 0) wait();
        };
        const ended = () => {
          if (state === "running") state = "done";
          clearTimeout(clock);
        };
        wait();
        const turn = hostOfTask(
          host,
          () => state === "over",
          (answer) => {
            clearTimeout(clock);
            owed++;
            answer.then(answered, answered);
          },
        );
        (async () => task(turn))().finally(ended).then(resolve, reject);
      }),
  );
}
