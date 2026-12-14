// `lowerAll` places every variable of the command as ONE batch (budget W5):
// the variables go to the engine's variable writer (PM-0023 D9) in one
// `doc.dataApply`, with one point — the caret, the selected frame or the
// active page, where the engine mints a frame per variable. A refused batch
// falls back to one handover per variable, so one bad variable cannot lose
// the rest.

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { commitLoweredVariables } from "../lower";

import { silentConsole as silent } from "@paged-media/plugin-sdk";
const variable = (text: string) => ({
  kind: "variable" as const,
  target: "anchor",
  text,
  hidden: false,
});

interface Sent {
  kind: string;
  variables: { binding: string; key: string; variable: { text: string } }[];
  story?: string;
  caret?: number;
  frame?: string;
  page?: string;
}

function fakeHost(
  opts: {
    refuseBatchOf?: number;
    caret?: { storyId: string; offset: number };
    selected?: { kind: string; id: string }[];
  } = {},
) {
  const sent: Sent[] = [];
  let frames = 0;
  const mutated: unknown[] = [];
  const doc = {
    dataApply: async ({ lowered }: { lowered: Sent }) => {
      sent.push(lowered);
      if (lowered.variables.length === opts.refuseBatchOf)
        throw new Error("the variable batch was refused: Batch child 5");
      return {
        at: lowered.story ? "story" : lowered.frame ? "frame" : "page",
        placed: lowered.variables.map((v) => ({
          binding: v.binding,
          key: v.key,
          story:
            lowered.story ?? (lowered.frame ? "Story/f" : `Story/s${++frames}`),
          offset: lowered.caret ?? 0,
        })),
      };
    },
  };
  const host = {
    manifest: { id: "media.paged.data", version: "0.0.1" },
    log: silent,
    supports: () => true,
    text: { caret: () => opts.caret ?? null },
    selection: { get: () => opts.selected ?? [], set: async () => {} },
    model: { activeDocument: async () => doc },
    document: {
      mutate: async (m: unknown) => {
        mutated.push(m);
        return { applied: true };
      },
      meta: async () => ({ activePage: "p1" }),
      collection: async () => [{ selfId: "p1" }],
    },
  } as unknown as BundleHost;
  return { host, sent, mutated };
}

describe("lowerAll places variables in one batch [data.lower.content]", () => {
  it("hands every variable to the engine in ONE call, a fresh frame each on the active page [data.lower.content]", async () => {
    const fake = fakeHost();
    const placed = await commitLoweredVariables(fake.host, [
      { variable: variable("A"), key: "a" },
      { variable: variable("B"), key: "b" },
      { variable: variable("C"), key: "c" },
    ]);
    expect(fake.sent.length).toBe(1);
    expect(fake.mutated).toEqual([]);
    expect(fake.sent[0]).toMatchObject({ kind: "variable", page: "p1" });
    expect(
      fake.sent[0]!.variables.map((v) => [v.binding, v.key, v.variable.text]),
    ).toEqual([
      ["a", "a", "A"],
      ["b", "b", "B"],
      ["c", "c", "C"],
    ]);
    expect([...placed.entries()]).toEqual([
      ["a", { storyId: "Story/s1", offset: 0 }],
      ["b", { storyId: "Story/s2", offset: 0 }],
      ["c", { storyId: "Story/s3", offset: 0 }],
    ]);
  });

  it("puts every variable at the caret, in the caret's unit [data.lower.content]", async () => {
    const fake = fakeHost({ caret: { storyId: "Story/x", offset: 4 } });
    const placed = await commitLoweredVariables(fake.host, [
      { variable: variable("A"), key: "a" },
      { variable: variable("B"), key: "b" },
    ]);
    expect(fake.sent.length).toBe(1);
    expect(fake.sent[0]).toMatchObject({ story: "Story/x", caret: 4 });
    expect(fake.sent[0]!.page).toBeUndefined();
    expect(placed.get("b")).toEqual({ storyId: "Story/x", offset: 4 });
  });

  it("names a selected text frame and lets the engine find its story [data.lower.content]", async () => {
    const fake = fakeHost({ selected: [{ kind: "textFrame", id: "u9" }] });
    const placed = await commitLoweredVariables(fake.host, [
      { variable: variable("A"), key: "a" },
      { variable: variable("B"), key: "b" },
    ]);
    expect(fake.sent[0]).toMatchObject({ frame: "u9" });
    expect(placed.get("a")).toEqual({ storyId: "Story/f", offset: 0 });
  });

  it("falls back to one handover per variable when the batch is refused [data.lower.content]", async () => {
    const fake = fakeHost({ refuseBatchOf: 2 });
    const placed = await commitLoweredVariables(fake.host, [
      { variable: variable("A"), key: "a" },
      { variable: variable("B"), key: "b" },
    ]);
    // The refused batch, then one per variable.
    expect(fake.sent.map((s) => s.variables.length)).toEqual([2, 1, 1]);
    expect([...placed.keys()]).toEqual(["a", "b"]);
  });
});
