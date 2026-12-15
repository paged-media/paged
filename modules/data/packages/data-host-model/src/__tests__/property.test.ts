import { describe, expect, it } from "bun:test";

import {
  asciiJson,
  decodeAid,
  labelData,
  mergeLabel,
  oidOfSelector,
  oidSelector,
} from "../property";

describe("labels — ADR 559 [data.persist.labels]", () => {
  it("the oid selector round-trips its id [data.persist.labels]", () => {
    expect(oidOfSelector(oidSelector("pd-ab12"))).toBe("pd-ab12");
    expect(oidOfSelector("textFrame[name=x]")).toBeNull();
  });

  it("label values are ASCII; InDesign's <?AID?> re-encoding decodes back [data.persist.labels]", () => {
    const json = asciiJson({ v: 1, data: { note: "Grüße 😀" } });
    // eslint-disable-next-line no-control-regex -- an ASCII check: the range starts at NUL on purpose
    expect(json).toMatch(/^[\x00-\x7f]*$/);
    expect(JSON.parse(json).data.note).toBe("Grüße 😀");
    // What InDesign writes for a raw-UTF-8 emoji after one save.
    const aid = '{"v":1,"data":{"note":"<?AID d83d?><?AID de00?>"}}';
    expect(decodeAid(aid)).toBe('{"v":1,"data":{"note":"😀"}}');
    expect(labelData(aid)).toEqual({ note: "😀" });
  });

  it("merging keeps a lowered content's keys and replaces only ours [data.persist.labels]", () => {
    const lowered = {
      kind: "table",
      binding: "tbl",
      def: "abc",
      session: "def",
    };
    const merged = JSON.parse(
      mergeLabel(lowered, { oid: "pd-1", bind: [{ id: "tbl" }] })!,
    );
    expect(merged).toEqual({
      v: 1,
      data: { ...lowered, oid: "pd-1", bind: [{ id: "tbl" }] },
    });
    // Removing ours leaves theirs; nothing left → null (the key is cleared).
    expect(JSON.parse(mergeLabel(merged.data, null)!).data).toEqual(lowered);
    expect(mergeLabel({ oid: "pd-1", bind: [] }, null)).toBeNull();
  });
});
