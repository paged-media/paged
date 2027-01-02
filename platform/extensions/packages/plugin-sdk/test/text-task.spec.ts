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

import { expect, test } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { runInTurn } from "../src/text-task";

const after = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A host that notes what is written, its document `slow` ms late. */
function host(slow = 0) {
  const written: string[] = [];
  const doors = {
    text: {
      format: async (what: string) => {
        await after(slow);
        written.push(what);
      },
    },
    shell: { ask: () => after(10_000) },
    supports: () => true,
    forDocument: () => doors,
  };
  return { written, doors: doors as unknown as BundleHost };
}
const write = (to: BundleHost, what: string) => to.text.format(what as never);

/** The keys' order, as an editor keeps it. */
function order() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const done = last.then(task);
    last = done.catch(() => {});
    return done;
  };
}

test("a task that never ends is let go: typing goes on, and it writes no more", async () => {
  for (const door of ["itself", "forDocument"] as const) {
    const { written, doors } = host();
    const take = order();
    const warned: string[] = [];
    let goOn = () => {};
    let late: unknown = null;
    const task = runInTurn(
      async (turn) => {
        const to = door === "itself" ? turn : turn.forDocument!("d")!;
        await write(to, "first");
        await new Promise<void>((r) => (goOn = r));
        try {
          await write(to, "late");
        } catch (err) {
          late = err;
        }
      },
      doors,
      take,
      (m) => void warned.push(m),
      20,
    );
    await take(() => write(doors, "the next key"));
    expect(await task).toBeUndefined();
    expect(warned).toHaveLength(1);
    goOn();
    await after(5);
    expect(String(late)).toContain("turn among the keys is over");
    expect(written).toEqual(["first", "the next key"]);
  }
});

test("a slow document is waited for; a person's answer is not", async () => {
  const { written, doors } = host(60);
  const run = (task: (turn: BundleHost) => Promise<unknown>) =>
    runInTurn(task, doors, order(), () => {}, 20);
  await run(async (turn) => {
    await write(turn, "read");
    await write(turn, "write");
  });
  expect(written).toEqual(["read", "write"]);
  const started = performance.now();
  await run((turn) =>
    (turn.shell as unknown as { ask(): Promise<void> }).ask(),
  );
  expect(performance.now() - started).toBeLessThan(1000);
});

test("a task's answer and its failure are the caller's", async () => {
  const { doors } = host();
  const run = (task: () => Promise<unknown>) =>
    runInTurn(task, doors, order(), () => {}, 20);
  expect(await run(async () => 7)).toBe(7);
  await expect(run(() => Promise.reject(new Error("no")))).rejects.toThrow(
    "no",
  );
  expect(
    await runInTurn(
      async () => 7,
      doors,
      undefined,
      () => {},
    ),
  ).toBe(7);
});
