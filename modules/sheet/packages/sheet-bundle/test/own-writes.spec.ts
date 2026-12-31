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

// Which changes are the session's (sheet ADR 542 amendment): a change event
// arrives before the reply of the write that made it.

import { describe, expect, it } from "bun:test";
import type {
  BundleHost,
  DocumentChangeEvent,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { ownWrites } from "../src/own-writes";

/** A document whose writes are answered when the test says so. */
function setup() {
  const waiting: ((out: MutationOutcome) => void)[] = [];
  const document = {
    mutate: () =>
      new Promise<MutationOutcome>((answer) => waiting.push(answer)),
  };
  const own = ownWrites({ document } as unknown as BundleHost);
  const foreign: (number | undefined)[] = [];
  const event = (appliedSeq?: number) =>
    own.tell(
      { kind: "mutationApplied", pageIds: [], appliedSeq } as never,
      (e: DocumentChangeEvent) => foreign.push(e.appliedSeq),
    );
  const write = () => own.host.document.mutate({ op: "batch" } as never);
  const answer = (out: object) =>
    waiting.shift()!({ applied: true, createdId: null, pageIds: [], ...out });
  return { own, foreign, event, write, answer };
}

describe("a session's own changes", () => {
  it("are told from one that came in while its write was on its way", async () => {
    const { own, foreign, event, write, answer } = setup();
    const written = own.during(write);
    event(7);
    event(8);
    expect(foreign, "whose they are is not known yet").toEqual([]);
    answer({ appliedSeq: 8 });
    await written;
    expect(foreign).toEqual([7]);
  });

  it("are not what changes between two of its writes", async () => {
    const { own, foreign, event, write, answer } = setup();
    const written = own.during(async () => {
      const first = write();
      event(1);
      answer({ appliedSeq: 1 });
      await first;
      event(2);
      expect(foreign, "known at once: nothing is on its way").toEqual([2]);
      const second = write();
      event(3);
      answer({ appliedSeq: 3 });
      await second;
    });
    await written;
    expect(foreign).toEqual([2]);
  });

  it("are not those seen with a refused write", async () => {
    const { own, foreign, event, write, answer } = setup();
    const written = own.during(write);
    event(4);
    answer({ applied: false, error: "refused" });
    await written;
    expect(foreign).toEqual([4]);
  });

  it("are all it sees with a write on a host that numbers none", async () => {
    const { own, foreign, event, write, answer } = setup();
    const written = own.during(write);
    event();
    answer({});
    await written;
    expect(foreign).toEqual([]);
  });

  it("are only those of a write it says is its own", async () => {
    const { foreign, event, write, answer } = setup();
    const written = write();
    event(5);
    answer({ appliedSeq: 5 });
    await written;
    expect(foreign).toEqual([5]);
  });
});
