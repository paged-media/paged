// Engine ADR 1385's amendment of 2026-12-16, the editor's half: a record
// dropped on a design whose text holds a `<<@field>>`. The engine makes the
// frame in the text and names it; the picture's binding is the session's
// only then. The engine here is a fake; its writer's own tests are
// paged-merge's `inline_pictures.rs`.

import { describe, expect, it } from "bun:test";

import { placeRecordOn, type RecordDropDeps } from "../src/drop-place";

const TEXT = "Now <<@photo>> <<name>>";

function setup(answer: (spans: Record<string, unknown>[]) => unknown) {
  const calls: string[] = [];
  const spans: Record<string, unknown>[] = [];
  const host = {
    log: { info() {}, warn() {}, error() {} },
    document: {
      tree: async () => [
        { id: { kind: "textFrame", id: "t1" }, kind: "textFrame" },
      ],
      elementGeometry: async () => [{ storyId: "s1" }],
      storyContent: async () => ({
        paragraphs: [{ runs: [{ text: TEXT }] }],
      }),
    },
    model: {
      activeDocument: async () => ({
        dataApply: async (o: {
          lowered: { spans: Record<string, unknown>[] };
        }) => {
          spans.push(...o.lowered.spans);
          return answer(o.lowered.spans);
        },
      }),
    },
  };
  const deps = {
    host,
    engine: async () => ({
      placeholder_spans: () => [
        { start: 4, end: 14, field: "photo", image: true },
        { start: 15, end: 23, field: "name", image: false },
      ],
      resolve_lowered_at: () => ({ kind: "variable", text: "Desk lamp" }),
    }),
    addVariableBinding: (_: string, __: string, ___: string, expr: string) =>
      calls.push(`variable ${expr}`),
    addImageBinding: (_: string, frame: string, query: string, expr: string) =>
      calls.push(`image ${expr} of ${query} in ${frame}`),
    fixRecord: (_: string, record: number) => calls.push(`record ${record}`),
    placed: (_: string, story: string) => calls.push(`placed ${story}`),
    lowerBinding: async () => {
      calls.push("lower");
    },
    removeBinding: async () => {
      calls.push("remove");
      return true;
    },
  } as unknown as RecordDropDeps;
  const drop = () =>
    placeRecordOn(deps, "q", 2, { kind: "textFrame", id: "t1" } as never);
  return { calls, spans, drop };
}

describe("a picture in the text of a dropped design [data.lower.merge-writer]", () => {
  it("is bound to the frame the engine made in the text", async () => {
    const { calls, spans, drop } = setup((list) => ({
      placed: list.map((s) => ({
        key: s.key,
        story: s.story,
        offset: s.start,
        ...(s.picture ? { frame: "u77" } : {}),
      })),
    }));
    const made = await drop();
    expect(made.map((m) => m.kind)).toEqual(["image", "variable"]);
    expect(spans.map((s) => [s.start, s.picture ?? false, s.value])).toEqual([
      [4, true, null],
      [15, false, "Desk lamp"],
    ]);
    expect(calls).toEqual([
      "variable name",
      "record 2",
      "image photo of q in u77",
      "record 2",
      "placed s1",
      "lower",
    ]);
  });

  it("leaves no binding when the engine refuses the write", async () => {
    const { calls, drop } = setup(() => {
      throw new Error("refused");
    });
    await expect(drop()).rejects.toThrow("the fields could not be placed");
    expect(calls.filter((c) => c === "remove")).toHaveLength(2);
    expect(calls.some((c) => c.startsWith("image"))).toBe(false);
  });
});
