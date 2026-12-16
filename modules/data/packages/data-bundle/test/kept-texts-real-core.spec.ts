// Text kept in one record of what shows many (engine ADR 1387, data ADR 571)
// over the REAL stack: real core (canvas-wasm in the headless host) and the
// real data-js engine, on the lighting publication fixture. A card repeated
// once per product; the long-named lamp's copy gets a text of its own, which
// stands through the supplier's update (rows-v2.csv inserts P-100A above
// P-101 and renames P-101) and is then an issue to review.
//
// Gate: skips without canvas-wasm or the built data-js wasm, EXCEPT under
// REQUIRE_REAL_CORE=1 / REQUIRE_REAL_ENGINE=1.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { importActual } from "@paged-media/test-kit";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { labelledElements } from "../src/labels";
import { ENGINE_ANCHOR, openRealHost, REQUIRE_REAL_CORE } from "./real-core";
import {
  bootRealEngine,
  DATA_JS_WASM,
  REQUIRE_REAL_ENGINE,
} from "./real-engine";

const actualEngine = await importActual(() => import("../src/engine"));

const ready = ENGINE_ANCHOR !== null && existsSync(DATA_JS_WASM);
const required = REQUIRE_REAL_CORE || REQUIRE_REAL_ENGINE;

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../conformance/publication/lighting",
);
const read = (name: string) => readFileSync(join(FIXTURE, name), "utf8");
const QUERY = "lighting";
const SQL = (
  JSON.parse(read("expect.json")) as { scope: { query: { sql: string } } }
).scope.query.sql;

async function loadBundleModule() {
  mock.module("../src/engine", () => ({
    ...actualEngine,
    bootEngine: (today: number) => bootRealEngine(today),
  }));
  return import("../src/index");
}

describe.skipIf(!ready && !required)(
  "text kept in one record over the real stack [data.bind.overrides]",
  () => {
    const hosts: HeadlessHost[] = [];
    afterEach(() => {
      for (const h of hosts.splice(0)) h.dispose?.();
    });

    async function session() {
      expect(ready, "real core and the data-js wasm must be available").toBe(
        true,
      );
      const mod = await loadBundleModule();
      const h = await openRealHost();
      hosts.push(h);
      let host!: BundleHost;
      h.loadBundle({
        ...mod.dataBundle,
        activate: (bh: BundleHost) => {
          host = bh;
          return mod.dataBundle.activate(bh);
        },
      } as typeof mod.dataBundle);
      const s = mod.sessionFor(host)!;
      await s.whenRestored();
      await s.registerCsvSource("products", read("rows-v1.csv"));
      s.addQuery(QUERY, SQL, "recordStream");
      await s.refreshData();

      const frame = async (bounds: number[], text: string) => {
        const made = (await host.document.mutate({
          op: "insertTextFrame",
          args: { pageId: "usp", bounds },
        } as never)) as unknown as { createdId: ElementId };
        const [g] = await host.document.elementGeometry([made.createdId]);
        await host.document.mutate({
          op: "insertText",
          args: {
            storyId: (g as { storyId?: string }).storyId!,
            offset: 0,
            text,
          },
        } as never);
        return made.createdId;
      };
      const group = (await host.document.mutate({
        op: "createGroup",
        args: {
          memberIds: [
            await frame([72, 72, 96, 300], "<<name>>"),
            await frame([100, 72, 124, 300], "<<sku>>"),
          ],
        },
      } as never)) as unknown as { createdId: ElementId };

      /** Each copy's items, by the SKU its stamp names. */
      const copies = async () => {
        const by = new Map<string, ElementId[]>();
        for (const { element, data } of labelledElements(
          (await host.document.tree()) as never,
        )) {
          const sku = (data?.key as { sku?: string } | undefined)?.sku;
          if (data?.kind === "repeat" && sku)
            by.set(sku, [...(by.get(sku) ?? []), element]);
        }
        return by;
      };
      /** The texts a copy's frames hold. */
      const texts = async (sku: string) => {
        const out: string[] = [];
        for (const el of (await copies()).get(sku) ?? []) {
          if (el.kind !== "textFrame") continue;
          const [g] = await host.document.elementGeometry([el]);
          const story = (g as { storyId?: string }).storyId;
          const c = story ? await host.document.storyContent(story) : null;
          if (c)
            out.push(
              c.paragraphs
                .map((p) => p.runs.map((r) => r.text).join(""))
                .join("\n"),
            );
        }
        return out;
      };
      return { s, group: group.createdId, copies, texts };
    }

    it("a copy's text stands through a refresh, stays with its record and asks to be reviewed", async () => {
      const { s, group, copies, texts } = await session();
      expect(s.setQueryKey(QUERY, ["sku"])).toBeNull();
      const layout = { group: String(group.id), query: QUERY };
      const made = await s.repeatWithData(layout);
      expect(made.ok, made.error).toBe(true);
      expect(await texts("P-101")).toEqual(["Floor lamp", "P-101"]);

      // The copy's own frame says which record it shows.
      const at = (await copies()).get("P-101")!.slice(0, 1);
      const shown = await s.shownRecordAt(at);
      expect(shown).toMatchObject({
        kind: "repeat",
        name: layout.group,
        query: QUERY,
        record: 1,
        named: "sku=P-101",
      });
      expect(shown!.fields.find((f) => f.field === "name")).toEqual({
        field: "name",
        data: "Floor lamp",
        kept: null,
      });

      expect(
        await s.keepShownText({
          name: shown!.name,
          record: shown!.record,
          field: "name",
          value: "Brass lamp",
        }),
      ).toEqual({ ok: true });
      expect(await texts("P-101")).toEqual(["Brass lamp", "P-101"]);
      expect(await texts("P-100")).toEqual(["Desk lamp", "P-100"]);

      // The supplier's update: P-101 is another record now, with a new name.
      await s.registerCsvSource("products", read("rows-v2.csv"));
      await s.refreshData();
      const again = await s.repeatWithData(layout);
      expect(again.ok, again.error).toBe(true);
      expect(again.copies).toBe(3);
      expect(await texts("P-101")).toEqual(["Brass lamp", "P-101"]);
      expect(await texts("P-100A")).toEqual(["Clip-on reading lamp", "P-100A"]);
      const now = (await copies()).get("P-101")!.slice(0, 1);
      const changed = await s.shownRecordAt(now);
      expect(changed!.record).toBe(2);
      expect(changed!.fields.find((f) => f.field === "name")!.kept).toEqual({
        state: "conflict",
        value: "Brass lamp",
        source: "Floor lamp",
        now: "Brass floor lamp with pleated linen shade",
      });
      const issue = (await s.dataDoor().service.issues!()).find((i) =>
        i.message.includes("sku=P-101"),
      );
      expect(issue?.severity).toBe("error");
      expect(issue?.binding).toBe(layout.group);

      // Use the data's.
      await s.keepShownText({
        name: changed!.name,
        record: changed!.record,
        field: "name",
        value: null,
      });
      expect(await texts("P-101")).toEqual([
        "Brass floor lamp with pleated linen shade",
        "P-101",
      ]);
    }, 60_000);

    it("a query without a key keeps no text and says so", async () => {
      const { s, group } = await session();
      const layout = { group: String(group.id), query: QUERY };
      expect((await s.repeatWithData(layout)).ok).toBe(true);
      const shown = await s.shownRecordAt([group]);
      expect(shown?.key).toBeNull();
      const r = await s.keepShownText({
        name: layout.group,
        record: 0,
        field: "name",
        value: "Lamp",
      });
      expect(r.ok).toBe(false);
      expect((r as { reason: string }).reason).toContain("names no key");
    }, 60_000);
  },
);
