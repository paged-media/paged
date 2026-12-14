// The bars are filled with Color/Black (paged-data-lower BARCODE_FILL_SWATCH),
// which every IDML document carries; a document read back from a PDF
// (publish ADR 660) may not. Then the engine's barcode writer
// (`paged_merge::barcode`, PM-0023 D9) makes it in the batch that draws the
// bars, so they resolve to black and swatch and bars are one undo step.
// Proven against the REAL core engine.
//
// Skips without a reachable canvas-wasm; REQUIRE_REAL_CORE=1 fails instead.
import { afterEach, describe, expect, it } from "bun:test";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import type { LoweredBarcode } from "../../data-host-model/src";
import { commitLoweredBarcode } from "../src/lower";
import {
  dataModuleHost,
  ENGINE_ANCHOR,
  openRealHost,
  REQUIRE_REAL_CORE,
} from "./real-core";

const run = ENGINE_ANCHOR !== null || REQUIRE_REAL_CORE;
const BLACK = "Color/Black";

const ean: LoweredBarcode = {
  kind: "barcode",
  target: "bc-frame",
  symbology: "ean13",
  modules: [
    { xPt: 0, yPt: 0, wPt: 1, hPt: 30 },
    { xPt: 3, yPt: 0, wPt: 2, hPt: 30 },
  ],
  modulesX: 95,
  modulesY: 1,
  bounds: { widthPt: 95, heightPt: 30 },
  text: "",
} as LoweredBarcode;

describe.skipIf(!run)(
  "a barcode in a document without Color/Black, against real core [data.barcode.symbology]",
  () => {
    let h: HeadlessHost | null = null;
    afterEach(() => {
      h?.dispose();
      h = null;
    });

    it("the swatch and the bars land in one batch, and the bars are black", async () => {
      h = await openRealHost();
      const host = dataModuleHost(h);
      // A document as a PDF read-back leaves it: no swatch named Color/Black.
      const gone = await host.document.mutate({
        op: "deleteSwatch",
        args: { swatchId: BLACK },
      });
      expect(gone.applied, "the fresh document's Black removed").toBe(true);
      const lacking = await host.document.collection<{ selfId: string }>(
        "swatches",
      );
      expect(lacking.some((s) => s.selfId === BLACK)).toBe(false);
      const frame = await host.document.mutate({
        op: "insertFrame",
        args: { pageId: "usp" as never, bounds: [50, 50, 80, 150] },
      });
      if (!frame.applied) throw new Error("insertFrame was refused");
      const drawn = await commitLoweredBarcode(
        host,
        ean,
        String(frame.createdId!.id),
      );
      expect(drawn).toBe(2);
      const after = await host.document.collection<{ selfId: string }>(
        "swatches",
      );
      expect(after.some((s) => s.selfId === BLACK)).toBe(true);
      const tree = JSON.stringify(await host.document.tree());
      const ids = [...tree.matchAll(/"kind":"polygon","id":"([^"]+)"/g)].map(
        (m) => m[1],
      );
      expect(ids).toHaveLength(2);
      for (const id of ids) {
        const props = await host.document.elementProperties({
          kind: "polygon",
          id,
        } as never);
        const fill = (
          props?.entries as { path: string; value: { value: unknown } }[]
        ).find((e) => e.path === "frameFillColor")?.value.value;
        expect(fill).toBe(BLACK);
      }
    });
  },
);
