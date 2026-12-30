// "Export as InDesign Data Merge template" (ADR 559 point 2).
//
// The session command on the real stack: a placed paged.data field and a
// literal `<<field>>` become placeholders, the IDML loads back in core. The
// writer itself is the engine's, held to InDesign's own files by
// `paged-data-session/tests/datamerge.rs`.

import { describe, expect, it, mock } from "bun:test";
import { unzip } from "@paged-media/helpers";
import { importActual } from "@paged-media/test-kit";
import { existsSync } from "node:fs";

import {
  dataFields,
  ENGINE_ANCHOR,
  openRealHost,
  REQUIRE_REAL_CORE,
} from "./real-core";
import {
  bootRealEngine,
  DATA_JS_WASM,
  REQUIRE_REAL_ENGINE,
} from "./real-engine";

// bun:test hoists no vi.mock and has no vi.doMock / vi.resetModules: the
// real exports are taken once, before anything is mocked, and mock.module
// patches the loaded module in place (every importer sees the change).
const actualEngine = await importActual(() => import("../src/engine"));

type ZipEntry = [name: string, bytes: Uint8Array];

const text = (entries: readonly ZipEntry[], name: string) =>
  new TextDecoder().decode(
    entries.find(([n]) => n === name)?.[1] ?? new Uint8Array(),
  );

/** The Data Merge vocabulary of a package, `Self` ids replaced by their role. */
function dataMergeFacts(entries: readonly ZipEntry[]) {
  const story = entries
    .filter(([name]) => name.startsWith("Stories/"))
    .map(([, bytes]) => new TextDecoder().decode(bytes))
    .join("\n");
  const sources = [
    ...story.matchAll(
      /<HyperlinkTextSource Self="([^"]+)"[^>]*><Content>([^<]*)<\/Content><\/HyperlinkTextSource>/g,
    ),
  ];
  const selfToField = new Map(sources.map((m) => [m[1]!, m[2]!]));
  const dm = text(entries, "designmap.xml");
  return {
    // The story's text, placeholders marked.
    story: story
      .replace(/<HyperlinkTextSource [^>]*>/g, "[")
      .replace(/<\/HyperlinkTextSource>/g, "]")
      .replace(/<\/?Content>/g, "")
      .replace(/\s+/g, " ")
      .match(/<CharacterStyleRange[^>]*>.*<\/CharacterStyleRange>/g)
      ?.map((r) => r.replace(/<\/?CharacterStyleRange[^>]*>/g, "|"))
      .join(""),
    destinations: [
      ...dm.matchAll(
        /<HyperlinkURLDestination [^>]*Name="([^"]+)" DestinationURL="([^"]+)" Hidden="true"/g,
      ),
    ].map((m) => [m[1], m[2]]),
    hyperlinks: [
      ...dm.matchAll(
        /<Hyperlink Self="[^"]+" Name="([^"]+)" Source="([^"]+)"[^>]*>.*?<Destination type="object">([^<]+)<\/Destination>/gs,
      ),
    ].map((m) => [m[1], selfToField.get(m[2]!), m[3]]),
    images: [
      ...dm.matchAll(
        /<DataMergeImagePlaceholder [^>]*Field="([^"]+)" PlaceholderPageItem="([^"]+)"/g,
      ),
    ].map((m) => [m[1], m[2]]),
    source: text(entries, "Resources/Preferences.xml")
      .match(/<DataMerge [^>]*\/>\s*<DataMergeOption/)?.[0]
      .replace(/\s+/g, " "),
  };
}

const ready = ENGINE_ANCHOR !== null && existsSync(DATA_JS_WASM);

describe.skipIf(!ready && !(REQUIRE_REAL_CORE || REQUIRE_REAL_ENGINE))(
  "Export as InDesign Data Merge template, real stack [data.export.datamerge]",
  () => {
    it("a placed field and a literal <<field>> become native placeholders; core reads the result [data.export.datamerge]", async () => {
      mock.module("../src/engine", () => ({
        ...actualEngine,
        bootEngine: (t: number) => bootRealEngine(t),
      }));
      const mod = await import("../src/index");
      const h = await openRealHost();
      try {
        let host!: import("@paged-media/plugin-api").BundleHost;
        h.loadBundle({
          ...mod.dataBundle,
          activate: (bh) => ((host = bh), mod.dataBundle.activate(bh)),
        } as typeof mod.dataBundle);
        const s = mod.sessionFor(host)!;
        await s.whenRestored();
        await s.registerCsvSource(
          "products",
          "name,sku,photo\nGrüne Äpfel,A-1,red.png\nZeta Blue,B-2,blue.png\n",
        );
        s.addQuery("q", "SELECT * FROM products", "recordStream");
        await s.refreshData();
        // A text frame: "SKU: <<sku>> / " then the placed variable field.
        const tf = await host.document.mutate({
          op: "insertTextFrame",
          args: { pageId: "usp", bounds: [40, 40, 90, 400] },
        } as never);
        expect(tf.applied).toBe(true);
        const story = (
          await host.document.collection<{ selfId: string }>("stories")
        )[0]!.selfId;
        await host.document.mutate({
          op: "insertText",
          args: { storyId: story, offset: 0, text: "SKU: <<sku>> / " },
        } as never);
        s.addVariableBinding("v_name", "v_name", "q", "name");
        s.addImageBinding("photo", "urect", "q", "photo");
        await s.lowerAll();
        // A placeholder field, or (protocol 71) the text variable `paged:v_name`.
        expect((await dataFields(host as never)).map((p) => p.value)).toEqual([
          "Grüne Äpfel",
        ]);

        const out = await s.exportDataMergeTemplate();
        expect(out.ok, out.reason).toBe(true);
        expect(out.skipped).toEqual([]);
        expect(out.fields).toEqual(["sku", "name", "@photo"]);
        const entries = await unzip(out.idml!);
        expect(
          entries.some(
            ([name]) => name.startsWith("paged/") || name === "manifest.json",
          ),
        ).toBe(false);
        const facts = dataMergeFacts(entries);
        expect(facts.story).toContain("SKU: [&lt;&lt;sku&gt;&gt;] / ");
        expect(facts.story).toContain("[&lt;&lt;name&gt;&gt;]");
        expect(facts.story).not.toContain("Grüne");
        expect(facts.destinations).toEqual([
          ["DBF_sku", "DBF_sku"],
          ["DBF_name", "DBF_name"],
        ]);
        expect(facts.hyperlinks.map((x) => x[1])).toEqual([
          "&lt;&lt;sku&gt;&gt;",
          "&lt;&lt;name&gt;&gt;",
        ]);
        expect(facts.images).toEqual([["photo", "urect"]]);
        expect(facts.source).toContain('DataSourceFile="q.csv"');
        const csv = new TextDecoder("utf-16le").decode(out.csv!.subarray(2));
        expect(csv).toBe(
          "sku,name,@photo\r\nA-1,Grüne Äpfel,red.png\r\nB-2,Zeta Blue,blue.png\r\n",
        );
        // Core reads the template back (it is IDML).
        const back = await openRealHost();
        try {
          await back.load(out.idml!);
        } finally {
          back.dispose();
        }
      } finally {
        h.dispose();
      }
    });
  },
);
