/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Shared headless-host bootstrap for the conformance spec family. One
// wasm boot per SUITE FILE (in `beforeAll`), reused across the file's
// tests — the harness.spec.ts pattern (booting the wasm per test would
// dominate the runtime; per-file keeps the suite fast + deterministic).

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  mapBacking,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { forgetAllLinks } from "../../src/link-index";
import { isOlderDrawConversion } from "../older-conversion";
import { hostHere } from "../../src/open-document";

export { mapBacking, silent };

const HERE = dirname(fileURLToPath(import.meta.url));

/** Where the engine wasm actually lives: the editor's `packages/client`
 *  (in the monorepo at `apps/editor`, two levels above this module's root
 *  `modules/draw`). The published harness's built-in editor anchor
 *  predates the monorepo layout, so probe it here and hand the harness an
 *  explicit `resolveFrom`; its own anchors stay the fallback when the
 *  probe finds nothing. */
const editorClientAnchor = (): string | undefined => {
  const repoRoot = resolve(HERE, "../../../.."); // …/modules/draw
  // `PAGED_ENGINE_FROM` — a directory whose `node_modules` holds a LOCAL
  // engine build (an unpublished protocol, built from a core branch).
  // It wins over every pinned install, so a protocol-ahead feature can be
  // proved without a pnpm override in a committed manifest.
  const local = process.env.PAGED_ENGINE_FROM;
  if (local) {
    if (
      !existsSync(
        join(local, "node_modules/@paged-media/canvas-wasm/package.json"),
      )
    ) {
      throw new Error(
        `PAGED_ENGINE_FROM=${local} has no node_modules/@paged-media/canvas-wasm`,
      );
    }
    return local;
  }
  for (const candidate of [
    // OUR OWN package first. `@paged-media/canvas-wasm` is a
    // devDependency of draw-bundle precisely so this works with no
    // sibling checkout at all — which is the difference between a
    // developer's machine and a CI runner, and was the whole bug: CI
    // found none of the anchors below, `resolveCanvasWasm` threw by
    // design, and all 41 specs that call `openHost()` failed. The
    // registry showed ONE of them, because only one is mapped.
    //
    // The published SDK cannot supply the engine itself: it carries
    // canvas-wasm as a devDependency, and a consumer never installs
    // those. So the consumer has to bring its own.
    resolve(repoRoot, "packages/draw-bundle"),
    resolve(repoRoot, "../../apps/editor/packages/client"), // <repo root>/apps/editor
  ]) {
    if (
      existsSync(
        join(candidate, "node_modules/@paged-media/canvas-wasm/package.json"),
      )
    ) {
      return candidate;
    }
  }
  return undefined;
};

/** Boot a headless host with the silent console + in-memory storage.
 *
 *  ONE THING IS ADDED TO IT, and it is the harness catching up with the
 *  editor, not the other way round. The editor's client BROADCASTS
 *  `documentLoaded`; this harness's `load()` calls the worker directly
 *  and tells no subscriber anything. A spec that loads a second document
 *  into a live host (four of them do, in a `beforeEach`) would otherwise
 *  hand the bundle's link index (`src/link-index.ts`) a new document
 *  under the old one's links — same fixture, same ids, nothing to tell
 *  them apart by. So `load` says what the editor's says.
 *
 *  MEASURED without it: `symbols.spec.ts` places an instance into a
 *  freshly loaded document and gets the id `si-3` instead of `si-1`,
 *  because the instance ids it mints around are the PREVIOUS test's. */
export const openHost = async (): Promise<HeadlessHost> => {
  const h = await createHeadlessHost({
    console: silent,
    storage: mapBacking(),
    resolveFrom: editorClientAnchor(),
  });
  const load = h.load.bind(h);
  h.load = async (bytes) => {
    const pages = await load(bytes);
    forgetAllLinks();
    return pages;
  };
  return h;
};

/** Hold off the conversion of older artwork on open (draw ADRs 365, 367) for a host
 *  that only LOOKS at what a file holds: its batch is refused, so a
 *  document's metadata stacks and baked groups stay as the file wrote
 *  them. Call it right AFTER `loadBundle`, before anything is awaited. */
export function withoutOlderDrawConversion(h: HeadlessHost): HeadlessHost {
  // The conversion writes through the host kept on the document on screen.
  const doc = hostHere(h.host).document;
  const mutate = doc.mutate.bind(doc);
  (doc as { mutate: typeof doc.mutate }).mutate = (mutation, options) =>
    isOlderDrawConversion(mutation as { op?: string })
      ? Promise.resolve({
          applied: false,
          error: { kind: "refused", message: "held off by the spec" },
        } as unknown as Awaited<ReturnType<typeof doc.mutate>>)
      : mutate(mutation, options);
  return h;
}

/** Set a recipe library between two tests, as a part and not as an undo step
 *  of the document under test. */
export async function resetLibrary(
  host: BundleHost,
  part: string,
  library: object,
): Promise<void> {
  const label = await host.document.getDocumentMetadata();
  const { recipes } = (label?.data ?? {}) as {
    recipes?: Record<string, { h: string }>;
  };
  // A part the label has an entry for is current when it names that entry.
  const h = recipes?.[part.replace(/\.json$/, "")]?.h;
  const text = JSON.stringify(h ? { _base: h, ...library } : library);
  await host.parts.write(part, new TextEncoder().encode(text));
}
