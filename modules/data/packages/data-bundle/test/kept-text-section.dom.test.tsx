// Text for one record (engine ADR 1387) as a mounted component (happy-dom,
// `bun run test:dom`): the fields of the record the selection shows, a text
// kept and dropped, a change of the data said until it is answered.

import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup } from "@testing-library/react";
import { createElement } from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import type { ShownSelection } from "../src/kept-texts";
import { KeptTextSection } from "../src/panels/kept-text-section";

import {
  change,
  click,
  commitNumber,
  mount,
  settle,
  stubSession,
} from "./panel-stub";

afterEach(() => cleanup());

const CARD: ShownSelection = {
  kind: "repeat",
  name: "u4",
  query: "lighting",
  record: 1,
  key: { fields: ["sku"], values: [{ t: "text", v: "P-101" }] },
  named: "sku=P-101",
  fields: [
    { field: "sku", data: "P-101", kept: null },
    { field: "name", data: "Floor lamp", kept: null },
  ],
};

async function setup(shown: ShownSelection | null) {
  let now = shown;
  let selected: ElementId[] = [{ kind: "group", id: "c1" } as ElementId];
  const listeners = new Set<(ids: ElementId[]) => void>();
  const host = {
    selection: {
      get: () => selected,
      onDidChange: (l: (ids: ElementId[]) => void) => {
        listeners.add(l);
        return { dispose: () => void listeners.delete(l) };
      },
    },
    widgets: FALLBACK_WIDGETS,
  } as unknown as BundleHost;
  const asked: (number | undefined)[] = [];
  const writes: unknown[] = [];
  const session = stubSession({
    shownRecordAt: async (_ids, record) => {
      asked.push(record);
      return now;
    },
    keepShownText: async (o) => {
      writes.push(o);
      return { ok: true };
    },
  });
  const p = await mount(() =>
    createElement(KeptTextSection, { host, session }),
  );
  await settle();
  return {
    p,
    asked,
    writes,
    answer: (next: ShownSelection | null) => {
      now = next;
    },
    select: async (id: string) => {
      await act(async () => {
        selected = [{ kind: "group", id } as ElementId];
        for (const l of listeners) l(selected);
      });
      await settle();
    },
  };
}

const withKept = (
  kept: ShownSelection["fields"][number]["kept"],
): ShownSelection => ({
  ...CARD,
  fields: [CARD.fields[0]!, { field: "name", data: "Floor lamp", kept }],
});

describe("Text for one record", () => {
  it("keeps the text typed in a field of the copy's record", async () => {
    const { p, writes, answer } = await setup(CARD);
    expect(p.need("data-data-kept-key").textContent).toBe("sku=P-101");
    const row = p.need("data-data-kept-field", "name");
    const input = row.querySelector("input")!;
    const keep = row.querySelector("[data-data-kept-keep]")!;
    expect(input.value).toBe("Floor lamp");
    expect(keep.hasAttribute("disabled")).toBe(true);
    await change(input, "Brass lamp");
    answer(withKept({ state: "applies", value: "Brass lamp" }));
    await click(keep as HTMLElement);
    await settle();
    expect(writes).toEqual([
      { name: "u4", record: 1, field: "name", value: "Brass lamp" },
    ]);
    const now = p.need("data-data-kept-field", "name");
    expect(now.querySelector("input")!.value).toBe("Brass lamp");
    expect(p.need("data-data-kept-data").textContent).toContain("Floor lamp");
    await click(p.need("data-data-kept-drop"));
    expect(writes[1]).toEqual({
      name: "u4",
      record: 1,
      field: "name",
      value: null,
    });
  });

  it("says the data changed, and the same text can be kept again", async () => {
    const { p, writes } = await setup(
      withKept({
        state: "conflict",
        value: "Brass lamp",
        source: "Standing lamp",
        now: "Floor lamp",
      }),
    );
    expect(p.need("data-data-kept-changed").textContent).toContain(
      "Standing lamp",
    );
    const keep = p
      .need("data-data-kept-field", "name")
      .querySelector("[data-data-kept-keep]") as HTMLElement;
    await click(keep);
    expect(writes).toEqual([
      { name: "u4", record: 1, field: "name", value: "Brass lamp" },
    ]);
  });

  it("steps to another record, and the next selection starts at its own", async () => {
    const { p, asked, select } = await setup({ ...CARD, kind: "table" });
    await commitNumber(p.need("data-data-kept-name").parentElement!, 3);
    await settle();
    expect(asked.at(-1)).toBe(2);
    await select("c0");
    expect(asked.at(-1)).toBeUndefined();
  });

  it("asks for a key field where the query has none", async () => {
    const { p } = await setup({ ...CARD, key: null, named: null });
    expect(p.need("data-data-kept-no-key").textContent).toContain("lighting");
    expect(p.find("data-data-kept-field")).toBeNull();
  });

  it("says what to select when nothing here shows records", async () => {
    const { p } = await setup(null);
    expect(p.find("data-data-kept-empty")).not.toBeNull();
  });
});
