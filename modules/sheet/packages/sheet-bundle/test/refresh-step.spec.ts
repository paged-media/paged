// Sheet ADR 534 — the undo step a refresh of the placed content writes
// into, and the typed command's commit that hands it its step. The host is
// a fake undo history that answers `amend` as the engine does (engine ADR
// 1004): only the last step, and only while no undo or redo ran since.

import { describe, expect, it } from "bun:test";

import { isNotAmendable } from "@paged-media/helpers";
import type {
  DocumentChangeEvent,
  MutateOptions,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { createRefreshSteps, seqTracking } from "../src/refresh-step";
import { commitVersion } from "../src/version-commit";

import { fakeBundleHost } from "./fake-host";

/** One write as the fake history saw it. */
interface Sent {
  op: string;
  amend?: number;
  applied: boolean;
}

/** A fake undo history: each plain write is a step; an amend joins the
 *  last step while it is still amendable. */
function history(
  opts: { joins?: boolean; refuse?: (op: string) => boolean } = {},
) {
  let seq = 0;
  let top: number | null = null;
  let anchor: number | null = null;
  const sent: Sent[] = [];
  const listeners = new Set<(e: DocumentChangeEvent) => void>();
  const applied = (): MutationOutcome => {
    seq += 1;
    top = anchor = seq;
    return { applied: true, createdId: null, pageIds: [], appliedSeq: seq };
  };
  const mutate = async (
    m: MutationInput,
    options?: MutateOptions,
  ): Promise<MutationOutcome> => {
    const op = (m as { op: string }).op;
    const amend = options?.amend;
    let out: MutationOutcome;
    if (opts.refuse?.(op))
      out = { applied: false, error: { error: { kind: "invalidArgs" } } };
    else if (amend !== undefined && (amend !== top || amend !== anchor))
      out = {
        applied: false,
        error: {
          error: { kind: "notAmendable", details: { appliedSeq: amend } },
        },
      };
    else out = applied();
    sent.push({
      op,
      ...(amend !== undefined ? { amend } : {}),
      applied: out.applied,
    });
    // The change event arrives with the reply, before the caller resumes.
    if (out.applied)
      for (const l of [...listeners])
        l({ kind: "mutationApplied", pageIds: [], appliedSeq: out.appliedSeq });
    return out;
  };
  const move = (kind: "undoApplied" | "redoApplied") => {
    anchor = null;
    if (kind === "undoApplied") top = top === null || top <= 1 ? null : top - 1;
    for (const l of [...listeners]) l({ kind, pageIds: [] });
  };
  const host = fakeBundleHost({
    supports: (f: string) =>
      f === "document.mutate.amend@1" && opts.joins !== false,
    document: {
      mutate,
      onDidChange: (l: (e: DocumentChangeEvent) => void) => {
        listeners.add(l);
        return { dispose: () => void listeners.delete(l) };
      },
    },
    parts: {
      write: async () => {},
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  });
  return {
    host,
    sent,
    /** A write of the user's own: a new last step. */
    edit: () => mutate({ op: "moveFrame" } as never),
    undo: () => move("undoApplied"),
    redo: () => move("redoApplied"),
    listeners,
  };
}

const op = (name: string) => ({ op: name }) as never;

describe("a refresh writes into ONE undo step [sheet.edit.undo]", () => {
  it("joins every write to the step it is given, following the numbers the amends answer", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    const label = await h.edit(); // the write's own step (its label)
    const into = steps.begin(label.applied ? label.appliedSeq : undefined);
    await into.host.document.mutate(op("setPluginMetadata"));
    await into.host.document.mutate(op("batch"));
    expect(h.sent.slice(1)).toEqual([
      { op: "setPluginMetadata", amend: 1, applied: true },
      { op: "batch", amend: 2, applied: true },
    ]);
    expect(into.step()).toBe(3);
  });

  it("without a step, the first write makes one and the rest join it", async () => {
    const h = history();
    const into = createRefreshSteps(h.host).begin();
    expect(into.step()).toBeUndefined();
    await into.host.document.mutate(op("batch"));
    await into.host.document.mutate(op("setPluginMetadata"));
    expect(h.sent).toEqual([
      { op: "batch", applied: true },
      { op: "setPluginMetadata", amend: 1, applied: true },
    ]);
  });

  it("a refresh with nothing to write leaves the step as the write made it", async () => {
    const h = history();
    const label = await h.edit();
    const into = createRefreshSteps(h.host).begin(
      label.applied ? label.appliedSeq : undefined,
    );
    expect(into.step()).toBe(1);
    expect(h.sent).toHaveLength(1);
  });

  it("after an undo or a redo it writes nothing: the history already put the page back", async () => {
    for (const moved of ["undo", "redo"] as const) {
      const h = history();
      const steps = createRefreshSteps(h.host);
      await h.edit();
      const into = steps.begin(1);
      h[moved]();
      const r = await into.host.document.mutate(op("batch"));
      expect(r.applied).toBe(false);
      expect(isNotAmendable(r.applied ? null : r.error)).toBe(true);
      // Nothing more is even sent: no step of its own, the redo stack kept.
      expect(
        (await into.host.document.mutate(op("setPluginMetadata"))).applied,
      ).toBe(false);
      expect(h.sent.filter((s) => s.applied)).toHaveLength(1);
      expect(h.sent).toHaveLength(2);
    }
  });

  it("an undo after the commit but before the refresh begins: the refresh writes nothing (amendment 2)", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    const label = await h.edit(); // the write's commit, seen with its reply
    // The undo lands before the refresh begins (the registry names the step
    // in a round trip of its own): it counts from the commit, not the begin.
    h.undo();
    const into = steps.begin(label.applied ? label.appliedSeq : undefined);
    const r = await into.host.document.mutate(op("batch"));
    expect(r.applied).toBe(false);
    expect(
      (await into.host.document.mutate(op("setPluginMetadata"))).applied,
    ).toBe(false);
    // Refused once, never written as a step of its own: the redo is kept.
    expect(h.sent.slice(1)).toEqual([
      { op: "batch", amend: 1, applied: false },
    ]);
  });

  it("an undo before the commit leaves the commit the last step: the refresh joins it (amendment 2)", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    await h.edit(); // 1: the step before the write
    h.undo(); // reaches the document before the write's commit
    const label = await h.edit(); // 2: the commit lands after the undo
    const into = steps.begin(label.applied ? label.appliedSeq : undefined);
    await into.host.document.mutate(op("batch"));
    expect(h.sent.at(-1)).toEqual({ op: "batch", amend: 2, applied: true });
    expect(into.step()).toBe(3);
  });

  it("when another step came first, the write lands as a step of its own and the rest joins it", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    await h.edit(); // 1: the write's step
    const into = steps.begin(1);
    await h.edit(); // 2: the user did something else
    await into.host.document.mutate(op("batch"));
    await into.host.document.mutate(op("setPluginMetadata"));
    expect(h.sent.slice(2)).toEqual([
      { op: "batch", amend: 1, applied: false },
      { op: "batch", applied: true },
      { op: "setPluginMetadata", amend: 3, applied: true },
    ]);
    expect(into.step()).toBe(4);
  });

  it("another refusal is answered as it is, not retried", async () => {
    const h = history({ refuse: (o) => o === "batch" });
    const into = createRefreshSteps(h.host).begin(7);
    const r = await into.host.document.mutate(op("batch"));
    expect(r.applied).toBe(false);
    expect(h.sent).toEqual([{ op: "batch", amend: 7, applied: false }]);
  });

  it("on a host that cannot join a step the view is the host", () => {
    const h = history({ joins: false });
    const steps = createRefreshSteps(h.host);
    expect(steps.joins).toBe(false);
    expect(steps.begin(3).host).toBe(h.host);
    expect(h.listeners.size).toBe(0);
  });

  it("dispose stops following the history", () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    expect(h.listeners.size).toBe(1);
    steps.dispose();
    expect(h.listeners.size).toBe(0);
  });

  it("a step a change named joins like a number, until the history moves", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    const resize = await h.edit(); // the change a refresh follows
    const named = steps.name(resize.applied ? resize.appliedSeq! : -1);
    expect(steps.moved(named)).toBe(false);
    const into = steps.begin(named);
    await into.host.document.mutate(op("batch"));
    expect(h.sent.at(-1)).toEqual({ op: "batch", amend: 1, applied: true });
    expect(into.step()).toBe(2);
  });

  it("an undo between the naming and the refresh: the refresh writes nothing", async () => {
    const h = history();
    const steps = createRefreshSteps(h.host);
    await h.edit();
    const named = steps.name(1);
    h.undo(); // before the refresh begins
    expect(steps.moved(named)).toBe(true);
    const into = steps.begin(named);
    const r = await into.host.document.mutate(op("batch"));
    expect(r.applied).toBe(false);
    // Refused once, never written as a step of its own.
    expect(h.sent.slice(1)).toEqual([
      { op: "batch", amend: 1, applied: false },
    ]);
  });

  it("a host that cannot join still names its steps, and never moves", () => {
    const h = history({ joins: false });
    const steps = createRefreshSteps(h.host);
    const named = steps.name(4);
    h.undo();
    expect(steps.moved(named)).toBe(false);
    expect(steps.begin(named).host).toBe(h.host);
    expect(steps.begin(named).step()).toBe(4);
  });

  it("seqTracking remembers the step of the last write it applied", async () => {
    const h = history();
    const t = seqTracking(h.host);
    expect(t.last()).toBeUndefined();
    await t.host.document.mutate(op("batch"));
    await t.host.document.mutate(op("setPluginMetadata"), { amend: 1 });
    expect(t.last()).toBe(2);
  });
});

describe("a typed command's write commits its label, then refreshes in its step [sheet.edit.undo]", () => {
  const version = { parts: [], changed: true };

  it("hands the label's step to the refresh", async () => {
    const h = history();
    const asked: (number | undefined)[] = [];
    await commitVersion(
      h.host,
      { refreshInStep: async (s) => (asked.push(s), s) },
      version,
      async () => op("setDocumentMetadata"),
    );
    expect(h.sent).toEqual([{ op: "setDocumentMetadata", applied: true }]);
    expect(asked).toEqual([1]);
  });

  it("the page changes that belong to the write ride the label's batch", async () => {
    const h = history();
    await commitVersion(
      h.host,
      { refreshInStep: async (s) => s },
      version,
      async () => op("setDocumentMetadata"),
      async () => [op("deleteFrame")],
    );
    expect(h.sent).toEqual([{ op: "batch", applied: true }]);
  });

  it("no step to hand over — nothing changed, or the label refused — schedules the refresh as after any edit", async () => {
    for (const [changed, refuse] of [
      [false, false],
      [true, true],
    ] as const) {
      const h = history({ refuse: () => refuse });
      const asked: (number | undefined)[] = [];
      await commitVersion(
        h.host,
        { refreshInStep: async (s) => (asked.push(s), s) },
        { parts: [], changed },
        async () => op("setDocumentMetadata"),
      );
      expect(asked).toEqual([undefined]);
      expect(h.sent).toHaveLength(changed ? 1 : 0);
    }
  });
});
