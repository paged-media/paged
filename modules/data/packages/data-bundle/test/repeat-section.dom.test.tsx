// The Bindings panel's Repeat with data section (data ADR 571) as a mounted
// component (happy-dom, `bun run test:dom`): it follows the group selected
// on the page, takes the columns and the gaps, and reports what the
// engine's composition made, or why it made nothing.

import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup } from "@testing-library/react";
import { createElement } from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import { RepeatSection } from "../src/panels/repeat-section";
import type { RepeatOptions, RepeatResult } from "../src/repeat";
import type { DataSourceSession } from "../src/session";

import { change, click, commitNumber, mount } from "./panel-stub";

afterEach(() => cleanup());

function setup(result: RepeatResult) {
  let selected: ElementId[] = [];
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
  const calls: RepeatOptions[] = [];
  const session = {
    repeatWithData: async (o: RepeatOptions) => {
      calls.push(o);
      return result;
    },
    pictureSlots: async (group: string) => ({
      frames: group === "u4" ? [{ id: "u9", name: "Photo" }] : [],
      fields: ["sku", "photo"],
      chosen: {},
    }),
  } as unknown as DataSourceSession;
  const select = (ids: ElementId[]) =>
    act(() => {
      selected = ids;
      for (const l of listeners) l(ids);
    });
  const Panel = () =>
    createElement(RepeatSection, {
      host,
      session,
      pickQuery: () => "lighting",
    });
  return { Panel, calls, select };
}

const OK: RepeatResult = {
  ok: true,
  copies: 9,
  pages: ["usp", "u6"],
  removed: { copies: 0, pages: 0 },
  placements: [],
};

describe("Repeat with data section", () => {
  it("repeats the selected group with the columns and gaps given", async () => {
    const { Panel, calls, select } = setup(OK);
    const p = await mount(Panel);
    expect(p.find("data-data-repeat-group")).toBeNull();
    expect(p.need("data-data-repeat-run").hasAttribute("disabled")).toBe(true);
    select([{ kind: "group", id: "u4" }]);
    expect(p.need("data-data-repeat-group").textContent).toBe("Group u4");
    await commitNumber(p.need("data-data-repeat-columns"), 2);
    await commitNumber(p.need("data-data-repeat-row-gap"), 12);
    await click(p.need("data-data-repeat-run"));
    expect(calls).toEqual([
      {
        group: "u4",
        query: "lighting",
        columns: 2,
        columnGapPt: 0,
        rowGapPt: 12,
      },
    ]);
    expect(p.need("data-data-repeat-msg").textContent).toBe(
      "9 copies on 2 page(s)",
    );
  });

  it("fills a graphic frame of the group with the picture field chosen", async () => {
    const { Panel, calls, select } = setup(OK);
    const p = await mount(Panel);
    select([{ kind: "group", id: "u4" }]);
    // Nothing chosen: the run leaves the layout's pictures to the session.
    await click(p.need("data-data-repeat-run"));
    expect(calls.at(-1)).not.toHaveProperty("imageFields");
    await click(p.need("data-data-repeat-pictures"));
    const picture = p.need("data-data-repeat-picture");
    expect(picture.parentElement!.textContent).toContain("Picture in Photo");
    await change(picture, "photo");
    await click(p.need("data-data-repeat-run"));
    expect(calls.at(-1)).toMatchObject({ imageFields: { u9: "photo" } });
    await change(p.need("data-data-repeat-picture"), "");
    await click(p.need("data-data-repeat-run"));
    expect(calls.at(-1)).toMatchObject({ imageFields: {} });
    // Another group has its own, read when asked for.
    select([{ kind: "group", id: "u7" }]);
    expect(p.find("data-data-repeat-picture")).toBeNull();
  });

  it("previews each copy's page and height, dropped when a setting changes", async () => {
    const { Panel, calls, select } = setup({
      ...OK,
      preview: true,
      pages: ["usp", "sandbox-1"],
      placements: [
        {
          record: 0,
          page: "usp",
          pageIndex: 0,
          height: 60,
          key: { sku: "P-100" },
        },
        { record: 1, page: "sandbox-1", pageIndex: 1, height: 78.04 },
      ],
    });
    const p = await mount(Panel);
    select([{ kind: "group", id: "u4" }]);
    await click(p.need("data-data-repeat-preview"));
    expect(calls).toEqual([
      {
        group: "u4",
        query: "lighting",
        columns: 1,
        columnGapPt: 0,
        rowGapPt: 0,
        preview: true,
      },
    ]);
    expect(p.need("data-data-repeat-msg").textContent).toBe(
      "9 copies would take 2 page(s); the tallest is 78 pt",
    );
    const copies = p.all("[data-data-repeat-copy]").map((c) => c.textContent);
    expect(copies).toEqual(["P-100: page 1, 60 pt", "Record 2: page 2, 78 pt"]);
    await commitNumber(p.need("data-data-repeat-columns"), 2);
    expect(p.find("data-data-repeat-copies")).toBeNull();
  });

  it("compares one to four copies to a row; a row of the list chooses its columns", async () => {
    const calls: RepeatOptions[] = [];
    let selected: ElementId[] = [];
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
    const session = {
      repeatWithData: async (o: RepeatOptions): Promise<RepeatResult> => {
        calls.push(o);
        if (o.columns === 4)
          return { ...OK, ok: false, error: "the row is wider than the page" };
        return {
          ...OK,
          preview: !!o.preview,
          pages: o.columns === 1 ? ["a", "b", "c"] : ["a"],
        };
      },
    } as unknown as DataSourceSession;
    const p = await mount(() =>
      createElement(RepeatSection, {
        host,
        session,
        pickQuery: () => "lighting",
      }),
    );
    act(() => {
      selected = [{ kind: "group", id: "u4" }];
      for (const l of listeners) l(selected);
    });
    await click(p.need("data-data-repeat-compare"));
    expect(calls.map((c) => [c.columns, c.preview])).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, true],
    ]);
    const rows = p.all("[data-data-repeat-layout] button");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1 to a row: 3 page(s)",
      "2 to a row: 1 page(s)",
      "3 to a row: 1 page(s)",
      "4 to a row: does not fit",
    ]);
    expect(rows[3]!.hasAttribute("disabled")).toBe(true);
    await click(rows[1]!);
    await click(p.need("data-data-repeat-run"));
    expect(calls.at(-1)).toMatchObject({ columns: 2 });
    expect(calls.at(-1)?.preview).toBeUndefined();
  });

  it("says why nothing was repeated", async () => {
    const { Panel, select } = setup({
      ...OK,
      ok: false,
      copies: 0,
      pages: [],
      error: "copy 1 is 60.0 pt tall; a page holds 38.0 pt",
    });
    const p = await mount(Panel);
    select([{ kind: "group", id: "u4" }]);
    await click(p.need("data-data-repeat-run"));
    expect(p.need("data-data-repeat-msg").textContent).toBe(
      "Not repeated: copy 1 is 60.0 pt tall; a page holds 38.0 pt",
    );
  });
});
