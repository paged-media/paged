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

// Extensions ADR 1116 (Direct Layout C3; editor ADR 1256) — a context's
// work as a DRAFT: the store applies it before it leaves and keeps it on
// a failed apply; the question offers Apply, Save a copy, Discard and Keep
// editing with the module's unfinished adjustments; entry starts in
// inspection unless the context or the entry asks for a tool; every
// departure says which frames left and why. Pure: no React, no engine.

import { describe, expect, test } from "bun:test";

import { createEditContextStore } from "../../src/state/edit-context-store";
import {
  resolveContextExit,
  type ContextExitReason,
  type ContextExitRequest,
} from "../../src/state/context-exit";
import type { EditContextContribution } from "../../src/registries/edit-context";
import type { EditContextCommitResult } from "@paged-media/plugin-api";

const A = { kind: "rectangle", id: "a" } as never;

/** A stand-in for paged.image's draft: dirty while `work` holds edits. */
function draft(
  calls: string[],
  work: { label: string; value?: string }[],
  apply: () => Promise<EditContextCommitResult>,
  extra: Partial<EditContextContribution> = {},
): EditContextContribution {
  return {
    type: "raster",
    entry: "doubleClick",
    label: "Image",
    exitPolicy: "draft",
    isDirty: () => work.length > 0,
    pendingWork: () => work,
    onApply: async () => {
      calls.push("apply");
      const r = await apply();
      if (r.ok) work.splice(0);
      return r;
    },
    onCommit: () => void calls.push("commit"),
    onCancel: () => {
      calls.push("cancel");
      work.splice(0);
    },
    onExit: () => void calls.push("exit"),
    ...extra,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the draft policy in the resolver", () => {
  const elsewhere: ContextExitReason[] = [
    "click-outside",
    "breadcrumb",
    "tool-pick",
    "selection-change",
    "profile-change",
  ];
  test("clean: Escape commits (nothing to apply), a document switch pops", () => {
    expect(
      resolveContextExit("escape", { dirty: false, exitPolicy: "draft" }),
    ).toBe("commit");
    expect(
      resolveContextExit("document-switch", {
        dirty: false,
        exitPolicy: "draft",
      }),
    ).toBe("pop");
  });
  test("dirty: Escape and a document switch ask; going elsewhere applies", () => {
    for (const reason of ["escape", "document-switch"] as const)
      expect(
        resolveContextExit(reason, { dirty: true, exitPolicy: "draft" }),
      ).toBe("ask");
    for (const reason of elsewhere)
      expect(
        resolveContextExit(reason, { dirty: true, exitPolicy: "draft" }),
        reason,
      ).toBe("commit");
  });
});

describe("applying a draft", () => {
  test("going elsewhere applies first and leaves once the apply is ok; onCommit is not called", async () => {
    const calls: string[] = [];
    const store = createEditContextStore();
    let finishApply!: (r: EditContextCommitResult) => void;
    store.enter(
      draft(
        calls,
        [{ label: "Crop", value: "3 × 4" }],
        () => new Promise((r) => (finishApply = r)),
      ),
      A,
    );
    const frameId = store.getSnapshot().active!.id;
    const leaving = store.leave("click-outside");
    expect(leaving.outcome).toBe("asking");
    await flush();
    // While it applies the context stays, and says so.
    expect(store.getSnapshot().stack).toHaveLength(1);
    expect(store.getSnapshot().applying).toBe(frameId);
    // A second exit meanwhile waits on the same apply.
    expect(store.leave("tool-pick").outcome).toBe("asking");
    finishApply({ ok: true });
    expect(await leaving.done).toBe(true);
    expect(store.getSnapshot().stack).toHaveLength(0);
    expect(store.getSnapshot().applying).toBeNull();
    expect(calls).toEqual(["apply", "exit"]);
    const last = store.getSnapshot().lastExit!;
    expect(last.cause).toBe("click-outside");
    expect(last.frames.map((f) => f.id)).toEqual([frameId]);
  });

  test("a failed apply keeps the context, its draft and its work, and says why once", async () => {
    const calls: string[] = [];
    const failures: unknown[] = [];
    const store = createEditContextStore();
    store.configure({ failed: (f) => void failures.push(f) });
    const work = [{ label: "Exposure", value: "+0.3 EV" }];
    store.enter(
      draft(calls, work, async () => ({
        ok: false,
        reason: "The document is read-only.",
      })),
      A,
    );
    const leaving = store.leave("breadcrumb");
    expect(await leaving.done).toBe(false);
    expect(store.getSnapshot().stack).toHaveLength(1);
    expect(store.getSnapshot().applying).toBeNull();
    expect(store.pendingWork(store.getSnapshot().active!)).toEqual(work);
    expect(calls).toEqual(["apply"]);
    expect(failures).toEqual([
      {
        label: "Image",
        action: "apply",
        reason: "The document is read-only.",
      },
    ]);
    // Trying again once it can apply leaves.
    const contribution = store.getSnapshot().activeContribution!;
    (
      contribution as { onApply: () => Promise<EditContextCommitResult> }
    ).onApply = async () => {
      calls.push("apply again");
      work.splice(0);
      return { ok: true };
    };
    expect(await store.leave("breadcrumb").done).toBe(true);
    expect(store.getSnapshot().stack).toHaveLength(0);
  });

  test("an apply that throws is a failed apply", async () => {
    const failures: { reason?: string }[] = [];
    const store = createEditContextStore();
    store.configure({ failed: (f) => void failures.push(f) });
    store.enter(
      draft([], [{ label: "Crop" }], async () => {
        throw new Error("no engine");
      }),
      A,
    );
    expect(await store.leave("tool-pick").done).toBe(false);
    expect(store.getSnapshot().stack).toHaveLength(1);
    expect(failures[0]?.reason).toBe("no engine");
  });
});

describe("asking about a draft", () => {
  test("Escape asks in the draft's words, with its unfinished adjustments and Save a copy", async () => {
    const calls: string[] = [];
    const store = createEditContextStore();
    const asked: ContextExitRequest[] = [];
    const answers = ["cancel", "commit"] as const;
    let n = 0;
    store.configure({
      ask: async (request) => {
        asked.push(request);
        return answers[n++]!;
      },
    });
    const work = [
      { label: "Exposure", value: "+0.3 EV" },
      { label: "Crop", value: "3 × 4" },
    ];
    store.enter(
      draft(calls, work, async () => ({ ok: true }), {
        onSaveCopy: async () => ({ ok: true }),
      }),
      A,
    );
    // Keep editing: nothing changes.
    expect(await store.leave("escape").done).toBe(false);
    expect(store.getSnapshot().stack).toHaveLength(1);
    expect(calls).toEqual([]);
    expect(asked[0]).toMatchObject({
      label: "Image",
      reason: "escape",
      draft: true,
      answers: ["commit", "copy", "discard", "cancel"],
      pending: work,
    });
    // Apply to document.
    expect(await store.leave("escape").done).toBe(true);
    expect(calls).toEqual(["apply", "exit"]);
  });

  test("Save a copy saves, then leaves as a discard; a failed copy keeps the draft", async () => {
    const calls: string[] = [];
    const failures: unknown[] = [];
    const store = createEditContextStore();
    store.configure({
      ask: async () => "copy",
      failed: (f) => void failures.push(f),
    });
    let copyOk = false;
    store.enter(
      draft(calls, [{ label: "Crop" }], async () => ({ ok: true }), {
        onSaveCopy: async () => {
          calls.push("copy");
          return copyOk ? { ok: true } : { ok: false };
        },
      }),
      A,
    );
    expect(await store.leave("escape").done).toBe(false);
    expect(store.getSnapshot().stack).toHaveLength(1);
    expect(failures).toEqual([{ label: "Image", action: "copy" }]);
    copyOk = true;
    expect(await store.leave("escape").done).toBe(true);
    expect(calls).toEqual(["copy", "copy", "cancel", "exit"]);
  });

  test("no Save a copy where the module cannot make one; Discard cancels", async () => {
    const calls: string[] = [];
    const store = createEditContextStore();
    const asked: ContextExitRequest[] = [];
    store.configure({
      ask: async (request) => {
        asked.push(request);
        return "discard";
      },
    });
    store.enter(
      draft(calls, [{ label: "Crop" }], async () => ({ ok: true })),
      A,
    );
    expect(await store.leave("document-switch").done).toBe(true);
    expect(asked[0]?.answers).toEqual(["commit", "discard", "cancel"]);
    expect(calls).toEqual(["cancel", "exit"]);
    expect(store.getSnapshot().lastExit?.cause).toBe("document-switch");
  });

  test("a document switch's Keep editing keeps the context and refuses the switch", async () => {
    const store = createEditContextStore();
    store.configure({ ask: async () => "cancel" });
    store.enter(
      draft([], [{ label: "Crop" }], async () => ({ ok: true })),
      A,
    );
    expect(await store.resolveForDocumentSwitch()).toBe(false);
    expect(store.getSnapshot().stack).toHaveLength(1);
  });
});

describe("entry", () => {
  const tools = ["t.brush", "t.eraser"];
  test("inspect first: a context names no tool to arm unless it says entryMode tool", () => {
    const store = createEditContextStore();
    const f = store.enter(
      { type: "img", entry: "doubleClick", toolIds: tools },
      A,
    );
    expect(f.entryMode).toBe("inspect");
    expect(f.entryTool).toBeNull();
    store.exitAll();
    const g = store.enter(
      { type: "doc", entry: "doubleClick", toolIds: tools, entryMode: "tool" },
      A,
    );
    expect(g.entryMode).toBe("tool");
    expect(g.entryTool).toBeNull();
  });

  test("an entry that asks for one of the context's tools gets it; another is ignored", () => {
    const store = createEditContextStore();
    const f = store.enter(
      { type: "img", entry: "doubleClick", toolIds: tools },
      A,
      undefined,
      { tool: "t.eraser" },
    );
    expect(f.entryTool).toBe("t.eraser");
    store.exitAll();
    const g = store.enter(
      { type: "img", entry: "doubleClick", toolIds: tools },
      A,
      undefined,
      { tool: "paged.tool.select" },
    );
    expect(g.entryTool).toBeNull();
  });

  test("each departure says which frames left and why: Return to layout leaves the inner, then the outer", async () => {
    const store = createEditContextStore();
    const outer = store.enter({ type: "content", entry: "doubleClick" }, A);
    const inner = store.enter({ type: "pixels", entry: "doubleClick" }, A);
    const exits: string[] = [];
    let seen = 0;
    store.subscribe(() => {
      const last = store.getSnapshot().lastExit;
      if (!last || last.seq === seen) return;
      seen = last.seq;
      exits.push(`${last.cause}: ${last.frames.map((f) => f.id).join(",")}`);
    });
    expect(await store.leaveTo(0, "breadcrumb")).toBe(true);
    expect(exits).toEqual([
      `breadcrumb: ${inner.id}`,
      `breadcrumb: ${outer.id}`,
    ]);
    // A module's own exit, and a document's going, say so.
    store.enter({ type: "pixels", entry: "doubleClick" }, A);
    store.pop();
    expect(store.getSnapshot().lastExit?.cause).toBe("module");
    store.enter({ type: "pixels", entry: "doubleClick" }, A);
    store.exitAll();
    expect(store.getSnapshot().lastExit?.cause).toBe("document");
  });
});
