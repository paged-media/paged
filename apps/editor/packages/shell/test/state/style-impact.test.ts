/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The style impact model (the brief's 16.05, 16.06, 09.20, 13.15): uses
// and overriding uses counted apart, affected pages from the engine's dry
// run, and a late answer never applied to a document or target that has
// moved on. A fake client stands for the engine: what is judged is its
// revision and the order its answers arrive in.

import { describe, expect, test } from "bun:test";

import type { StyleImpactReport } from "@paged-media/client";

import {
  createStyleImpactCheck,
  reviewPages,
  styleImpactOf,
  type StyleImpactClient,
  type StyleImpactRequest,
} from "../../src/state/style-impact";
import {
  rangeTarget,
  type TargetIdentity,
} from "../../src/state/target-identity";

const STYLE = "style:paragraph/ParagraphStyle/Feature title";

function report(over: Partial<StyleImpactReport> = {}): StyleImpactReport {
  return {
    style: {
      collection: "paragraph",
      id: "ParagraphStyle/Feature title",
      name: "Feature title",
    },
    found: true,
    error: null,
    basedOnIt: [],
    uses: 12,
    overridingUses: 1,
    overridingBasis: "paragraphLeading",
    stories: 9,
    pages: [5, 6, 11, 17, 25, 40, 61, 80],
    unplaced: 0,
    changedPages: [5, 17],
    pageCountDelta: 0,
    applied: true,
    refused: null,
    ticket: null,
    docId: "doc-1",
    revision: 4,
    ...over,
  } as StyleImpactReport;
}

interface Pending {
  query: { style: string; change?: unknown };
  resolve(r: StyleImpactReport | null): void;
  reject(e: Error): void;
}

function fakeClient(start = { docId: "doc-1", revision: 4 }) {
  const now = { ...start };
  const pending: Pending[] = [];
  const client: StyleImpactClient = {
    get documentRevision() {
      return { ...now };
    },
    isCurrent(at) {
      return !!at && at.docId === now.docId && at.revision === now.revision;
    },
    styleImpact(query) {
      return new Promise((resolve, reject) =>
        pending.push({ query: query as Pending["query"], resolve, reject }),
      );
    },
  } as StyleImpactClient;
  return {
    client,
    pending,
    edit() {
      now.revision += 1;
    },
    now,
  };
}

const leading: StyleImpactRequest = {
  style: STYLE,
  change: { path: "paragraphLeading", value: { type: "length", value: 116 } },
};

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("style impact: the answer", () => {
  test("uses and overriding uses are counted apart; pages are 1-based for review", () => {
    const impact = styleImpactOf(report(), leading);
    expect(impact.uses).toBe(12);
    expect(impact.overridingUses).toBe(1);
    expect(impact.followingUses).toBe(11);
    expect(impact.pages.length).toBe(8);
    expect(impact.changedPages).toEqual([5, 17]);
    expect(reviewPages(impact)).toEqual([6, 18]);
    expect(impact.at).toEqual({ docId: "doc-1", revision: 4 });
  });

  test("without a change there are no changed pages, only the uses' pages", () => {
    const impact = styleImpactOf(report(), { style: STYLE, change: null });
    expect(impact.changedPages).toBeNull();
    expect(impact.pageCountDelta).toBe(0);
    expect(reviewPages(impact)).toEqual([6, 7, 12, 18, 26, 41, 62, 81]);
  });
});

describe("style impact: a check", () => {
  test("checking, then ready with the answer for the revision asked", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const done = check.check(leading);
    expect(check.get().status).toBe("checking");
    expect(fake.pending[0]!.query).toEqual({
      style: STYLE,
      change: leading.change,
    });
    fake.pending[0]!.resolve(report());
    expect((await done).status).toBe("ready");
    expect(check.holds()).toBe(true);
    // An edit: the answer no longer holds.
    fake.edit();
    expect(check.holds()).toBe(false);
  });

  test("a newer check supersedes an older one: the older answer is dropped", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const first = check.check(leading);
    const second = check.check({
      style: STYLE,
      change: {
        path: "paragraphLeading",
        value: { type: "length", value: 120 },
      },
    });
    // The newer answer lands first, then the older one, late.
    fake.pending[1]!.resolve(report({ changedPages: [5, 6, 17] }));
    await second;
    fake.pending[0]!.resolve(report({ changedPages: [99] }));
    await first;
    const state = check.get();
    expect(state.status).toBe("ready");
    if (state.status === "ready")
      expect(state.impact.changedPages).toEqual([5, 6, 17]);
  });

  test("cancel drops the pending answer and returns to idle", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const done = check.check(leading);
    check.cancel();
    fake.pending[0]!.resolve(report());
    await done;
    expect(check.get().status).toBe("idle");
  });

  test("an answer for a revision the document has left is asked again, then reported stale", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const done = check.check(leading);
    // The document moves on while the copy is laid out.
    fake.edit();
    fake.pending[0]!.resolve(report({ revision: 4 }));
    await settle();
    // Asked again; the second answer holds for the current revision.
    expect(fake.pending.length).toBe(2);
    fake.pending[1]!.resolve(report({ revision: 5 }));
    expect((await done).status).toBe("ready");

    const again = check.check(leading);
    for (let i = 0; i < 3; i += 1) {
      fake.edit();
      fake.pending[2 + i]!.resolve(report({ revision: fake.now.revision - 1 }));
      await settle();
    }
    const state = await again;
    expect(state.status).toBe("stale");
    if (state.status === "stale") {
      expect(state.reason).toBe("document-changed");
      // The last answer that held is kept to show, marked.
      expect(state.previous?.at.revision).toBe(5);
    }
  });

  test("a client that superseded the request (null) is asked again", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const done = check.check(leading);
    fake.pending[0]!.resolve(null);
    await settle();
    fake.pending[1]!.resolve(report());
    expect((await done).status).toBe("ready");
  });

  test("an answer for a target the user has left is never applied", async () => {
    const fake = fakeClient();
    const words = rangeTarget("doc-1", "u1", 0, 22, 4);
    let current: TargetIdentity | null = words;
    const check = createStyleImpactCheck(fake.client, {
      target: words,
      currentTarget: () => current,
    });
    const done = check.check(leading);
    // Another paragraph is selected before the answer arrives.
    current = rangeTarget("doc-1", "u9", 3, 8, 4);
    fake.pending[0]!.resolve(report());
    const state = await done;
    expect(state.status).toBe("stale");
    if (state.status === "stale") expect(state.reason).toBe("target-changed");
    expect(check.holds()).toBe(false);
  });

  test("a failed read says why", async () => {
    const fake = fakeClient();
    const check = createStyleImpactCheck(fake.client);
    const done = check.check(leading);
    fake.pending[0]!.reject(new Error("no document"));
    const state = await done;
    expect(state).toMatchObject({ status: "failed", reason: "no document" });
  });
});
