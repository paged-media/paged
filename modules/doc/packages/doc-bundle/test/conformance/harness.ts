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

// The headless lane for paged.doc: the REAL engine (canvas-wasm through the
// SDK's createHeadlessHost) and the REAL docx-js wasm, the bundle activated
// as the editor activates it. A Word document is opened as the importer opens
// it, the document docx-js makes of the file loaded whole; the importer
// itself, through the headless host's native-open door, is
// `headless/standalone-open.spec.ts`.
//
// The docx-js artifact is built by scripts/build-wasm.sh (gitignored).
// Without it these suites skip with a reason; REQUIRE_REAL_DOCX=1 (CI after
// the wasm build) makes a missing artifact a failure.

import { existsSync, readFileSync } from "node:fs";

import type { LoweredDoc } from "@paged-media/doc-host-model";
import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { docBundle } from "../../src";
import { DocEngine, type OpenReport } from "../../src/engine";
import { itemOf, WordModel } from "../../src/model";
import { fileURLToPath } from "node:url";

// The engine is this package's own @paged-media/canvas-wasm devDependency.
// Without an anchor the headless harness resolves it from plugin-sdk's
// install location, which in the root Bun workspace is whichever version the
// store hoists, not the one this package pins.
export const ENGINE_ANCHOR = fileURLToPath(new URL(".", import.meta.url));

const WASM = new URL("../../bin/docx_js_bg.wasm", import.meta.url);

export const docxPresent = existsSync(WASM);

/** Fail (not skip) when the lane is required and the artifact is missing. */
export function requireDocx(suite: string): void {
  if (!docxPresent && process.env.REQUIRE_REAL_DOCX === "1") {
    throw new Error(
      `${suite}: REQUIRE_REAL_DOCX=1 but bin/docx_js_bg.wasm is not built (bash scripts/build-wasm.sh)`,
    );
  }
}

export const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

/** An opened document: its stories, the frame that names its Word file, the
 *  lowering and what the reader said. */
export interface Opened {
  storyIds: string[];
  frameId: ElementId;
  ir: LoweredDoc;
  report: OpenReport;
}

export interface OpenedDoc {
  h: HeadlessHost;
  host: BundleHost;
  opened: Opened;
}

/** A headless host with the bundle loaded and `name` opened standalone. */
export async function openDoc(name: string): Promise<OpenedDoc> {
  const bytes = fixture(name);
  const h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
  });
  const engine = await DocEngine.boot();
  try {
    const { paged, report } = engine.open(bytes, name);
    await h.load(paged);
    h.loadBundle(docBundle);
    const host = h.host;
    const opened = {
      storyIds: report.stories,
      frameId: { kind: "textFrame", id: report.frame } as ElementId,
      ir: engine.lowered(),
      report,
    };
    return { h, host, opened };
  } finally {
    engine.dispose();
  }
}

/** The fixture `name` placed on the page in view of `host`'s document. */
export async function placeDoc(
  host: BundleHost,
  name: string,
): Promise<{ frameId: ElementId; storyId: string; ir: LoweredDoc }> {
  const model = new WordModel(host);
  const placed = await model.place(name, fixture(name), undefined, host);
  const frameId = itemOf(placed.frame);
  return {
    frameId,
    storyId: placed.story.replace(/^story:/, ""),
    ir: await model.lowered((frameId as { id: string }).id, host),
  };
}

/** The text of every paragraph of a story, as the engine holds it. */
export async function storyTexts(
  host: BundleHost,
  storyId: string,
): Promise<string[]> {
  const c = await host.document.storyContent(storyId);
  return (c?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join(""));
}
