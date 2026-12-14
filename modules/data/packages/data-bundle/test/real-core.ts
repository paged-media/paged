// Shared boot for the specs that prove a defect against the REAL core engine
// (the published @paged-media/canvas-wasm, booted in Node by plugin-sdk's
// createHeadlessHost). The same pattern plugin-draw's conformance specs use.
//
// canvas-wasm is a devDependency of this package; the engine is found by
// probing: PAGED_ENGINE_FROM first (a directory whose node_modules holds a
// canvas-wasm build, e.g. a local sync-wasm build), then this package, then the
// monorepo's editor (`<repo root>/apps/editor/packages/client`, found by walking
// up from this package).
// When nothing is found the suite SKIPS — unless REQUIRE_REAL_CORE=1, under
// which it fails instead, so a CI lane that opts in can never silently drop it.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  defineBundle,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import manifestJson from "../manifest.json";
import { minimalIdml } from "./fixtures/minimal-idml";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = "node_modules/@paged-media/canvas-wasm/package.json";

/** The directory to hand `createHeadlessHost({ resolveFrom })`, or null. */
export function findEngineAnchor(): string | null {
  const local = process.env.PAGED_ENGINE_FROM;
  if (local) return existsSync(join(local, PKG)) ? local : null;
  const own = resolve(HERE, "..");
  if (existsSync(join(own, PKG))) return own;
  // Walk up from this package looking for the monorepo's apps/editor.
  let dir = own;
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, "apps/editor/packages/client");
    if (existsSync(join(candidate, PKG))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export const ENGINE_ANCHOR = findEngineAnchor();

/** The engine protocol of the canvas-wasm the suite boots (the version's
 *  minor: `0.<protocol>.<patch>`), or 0 when none is found. */
export const ENGINE_PROTOCOL: number = (() => {
  if (!ENGINE_ANCHOR) return 0;
  try {
    const v = (
      JSON.parse(readFileSync(join(ENGINE_ANCHOR, PKG), "utf8")) as {
        version: string;
      }
    ).version;
    return Number(v.split(".")[1]) || 0;
  } catch {
    return 0;
  }
})();

export const REQUIRE_REAL_CORE = process.env.REQUIRE_REAL_CORE === "1";

/** Boot a headless host over the real engine and load the minimal fixture
 *  (one page, Self="usp"). */
export async function openRealHost(
  extra: { engineShaper?: boolean } = {},
): Promise<HeadlessHost> {
  if (!ENGINE_ANCHOR) {
    throw new Error(
      "REQUIRE_REAL_CORE=1 but no @paged-media/canvas-wasm was found " +
        "(set PAGED_ENGINE_FROM, or install apps/editor in this repository)",
    );
  }
  const h = await createHeadlessHost({
    console: silent,
    resolveFrom: ENGINE_ANCHOR,
    // The engine shaper (contract 0.2.41: `measureStrings` in one call);
    // an older SDK ignores the option.
    ...extra,
  } as Parameters<typeof createHeadlessHost>[0]);
  await h.load(minimalIdml());
  return h;
}

/** The host this module activates with on `h`: its labels go under
 *  `x-paged:media.paged.data`, the namespace the engine's data writers stamp
 *  (a bare harness host may write only its own). */
export function dataModuleHost(h: HeadlessHost): BundleHost {
  let captured: BundleHost | null = null;
  h.loadBundle(
    defineBundle({
      manifest: manifestJson as never,
      activate(host) {
        captured = host;
        return { dispose() {} };
      },
    }),
  );
  if (!captured) throw new Error("the data module did not activate");
  return captured;
}

/** The pictures the engine's image writer placed for `bh`'s module
 *  (`doc.dataApply({ lowered: { kind: "image" } })`, PM-0023 D9): the frame
 *  and the link of each placement the engine took (a refused one is not
 *  listed). */
export function linksPlaced(bh: BundleHost): { frame: string; uri: string }[] {
  const out: { frame: string; uri: string }[] = [];
  const model = bh.model as unknown as {
    activeDocument: () => Promise<{ dataApply: (o: unknown) => unknown }>;
  };
  const active = model.activeDocument.bind(model);
  model.activeDocument = async () => {
    const doc = await active();
    const apply = doc.dataApply.bind(doc);
    return Object.assign(Object.create(doc) as typeof doc, {
      dataApply: async (o: {
        lowered?: { kind?: string } & Record<string, string>;
      }) => {
        const report = await apply(o);
        if (o?.lowered?.kind === "image")
          out.push({ frame: o.lowered.frame!, uri: o.lowered.uri! });
        return report;
      },
    });
  };
  return out;
}

/** One of paged.data's variable fields as a test reads it, whatever carries
 *  it: a placeholder field (every engine) or, from protocol 71, a custom
 *  text variable `paged:<key>` (ADR 559) — then `storyId` is its address,
 *  `offset` 0 and `variable` its `Self`. */
export interface DataField {
  key: string;
  storyId: string;
  offset: number;
  value: string | null;
  variable?: string;
}

type FieldHost = {
  document: {
    placeholders(): Promise<
      readonly {
        storyId: string;
        offset: number;
        plugin: string;
        key: string;
        value: string | null;
      }[]
    >;
  };
  objects?: {
    query(s: string): Promise<string[]>;
    get(a: string, p: string): Promise<unknown>;
  };
};

/** paged.data's fields in a document: placeholder fields first (story
 *  order), then text variables (`<key>` contents = unresolved). */
export async function dataFields(host: FieldHost): Promise<DataField[]> {
  const out: DataField[] = (await host.document.placeholders())
    .filter((p) => p.plugin === "media.paged.data")
    .map((p) => ({
      key: p.key,
      storyId: p.storyId,
      offset: p.offset,
      value: p.value,
    }));
  if (host.objects) {
    // Ours by NAME: an InDesign save re-spells the Self (`paged-v_name`).
    for (const address of await host.objects.query(
      'textVariable[name^="paged:"]',
    )) {
      const id = address.slice("textVariable:".length);
      const name = (await host.objects.get(address, "textVariableName")) as {
        value?: unknown;
      };
      const key = String(name.value).slice("paged:".length);
      const v = (await host.objects.get(address, "textVariableContents")) as {
        value?: unknown;
      };
      const contents = typeof v.value === "string" ? v.value : null;
      out.push({
        key,
        storyId: address,
        offset: 0,
        value: contents === `<${key}>` ? null : contents,
        variable: id,
      });
    }
  }
  return out;
}
