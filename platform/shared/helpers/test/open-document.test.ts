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

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-sdk/api";

import {
  DocumentLeft,
  documentStays,
  holdDocument,
  hostHere,
  perDocument,
} from "../src/index.ts";

/** A host that holds the documents `open`, or one that holds one only. */
function host(several = true) {
  const opened = new Set<() => void>();
  const open = new Set<string>(["a", "b"]);
  let active = "a";
  const here = {
    name: "shown",
    document: {
      ...(several ? { activeId: () => active } : {}),
      onDidOpen(l: () => void) {
        opened.add(l);
        return { dispose: () => void opened.delete(l) };
      },
    },
    ...(several
      ? {
          forDocument: (id: string) =>
            open.has(id) ? { ...here, name: `kept on ${id}` } : null,
        }
      : {}),
  };
  return {
    host: here as unknown as BundleHost & { name: string },
    show(id: string) {
      open.add(id);
      active = id;
      for (const l of [...opened]) l();
    },
    close: (id: string) => void open.delete(id),
    listening: () => opened.size,
  };
}

describe("several open documents under one bundle", () => {
  it("keeps work on the document it was begun in", () => {
    const h = host();
    const here = hostHere(h.host);
    h.show("b");
    expect(here.name).toBe("kept on a");
    expect(hostHere(h.host).name).toBe("kept on b");
  });

  it("holds one value for each, until the document closes", () => {
    const h = host();
    const ended: string[] = [];
    let made = 0;
    const state = perDocument(
      h.host,
      () => ({ id: `value ${++made}` }),
      (v) => ended.push(v.id),
    );
    const ofA = state.current;
    h.show("b");
    expect(state.current).not.toBe(ofA);
    expect(state.all()).toHaveLength(2);
    h.show("a");
    expect(state.current).toBe(ofA);
    h.close("b");
    h.show("c");
    expect(ended).toEqual(["value 2"]);
    state.dispose();
    expect(ended).toEqual(["value 2", "value 1"]);
    expect(h.listening()).toBe(0);
  });

  it("says whether the document stayed", () => {
    const h = host();
    const stays = documentStays(h.host);
    expect(stays()).toBe(true);
    h.show("b");
    expect(stays()).toBe(false);
    h.show("a");
    expect(stays()).toBe(true);
  });

  it("means the one document under a host with one", () => {
    const h = host(false);
    expect(hostHere(h.host)).toBe(h.host);
    const state = perDocument(h.host, () => ({}));
    const first = state.current;
    expect(state.current).toBe(first);
    const stays = documentStays(h.host);
    h.show("b");
    expect(state.current).not.toBe(first);
    expect(stays()).toBe(false);
    expect(h.listening()).toBe(1);
  });
});

describe("a session that holds one document at a time", () => {
  const follow = (
    held: ReturnType<typeof holdDocument>,
    log: string[],
    returning = false,
  ) =>
    held.follow(
      returning ? { returning: true } : undefined,
      () => {
        log.push(`leave ${held.host.document.activeId()}`);
        return null;
      },
      async () => void log.push("adopt"),
    );

  it("stays in its document until its work has ended, then takes up the next one", async () => {
    const h = host();
    const held = holdDocument(h.host);
    const log: string[] = [];
    let end!: () => void;
    const work = held.run(new Promise<void>((r) => (end = r)));
    const fetching = held.whileHere(new Promise<void>(() => {}));
    h.show("b");
    const followed = follow(held, log);
    expect(held.left()).toBe(true);
    // A wait on the network does not hold the switch up.
    expect(await fetching.catch((e: unknown) => e)).toBeInstanceOf(
      DocumentLeft,
    );
    expect(log).toEqual([]);
    const next = held.enter(async () => void log.push("work in b"));
    end();
    await work;
    await followed;
    await next;
    expect(held.left()).toBe(false);
    expect(log.slice(-2)).toEqual(["adopt", "work in b"]);
  });

  it("keeps a value for each open document and ends that of a closed one", async () => {
    const h = host();
    const held = holdDocument(h.host);
    const ended: number[] = [];
    let made = 0;
    const own = held.own(
      () => ++made,
      (n) => ended.push(n),
    );
    expect(own.current).toBe(1);
    h.show("b");
    await follow(held, []);
    expect(own.current).toBe(2);
    h.show("a");
    await follow(held, [], true);
    expect(own.current).toBe(1);
    h.close("b");
    h.show("c");
    await follow(held, []);
    expect(ended).toEqual([2]);
    held.dispose();
    expect(ended).toEqual([2, 1]);
  });
});
