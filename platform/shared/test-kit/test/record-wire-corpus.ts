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

// Records the wire corpus (platform/extensions/packages/plugin-sdk/test/
// fixtures/wire-corpus/): drives the headless engine the editor's tests run
// (this kit's `headlessEngineModule`, the workspace's canvas-wasm) through a
// session of representative requests and writes each request with the
// reply the engine answered, one JSON file per exchange. Hand-written
// entries (`"source": "hand-written"`) are kept; the generated typings
// (corpus.generated.ts) are rewritten from the whole corpus.
//
//   bun test/record-wire-corpus.ts        (in platform/shared/test-kit)
//
// Then run the corpus check: `bun test test/wire-corpus.spec.ts` and
// `bun run typecheck` in platform/extensions/packages/plugin-sdk.

import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  CORPUS_DIR,
  CORPUS_TYPES,
  readCorpus,
  renderCorpusTypes,
  type CorpusEntry,
} from "../../../extensions/packages/plugin-sdk/test/wire-corpus-kit.ts";
import { headlessEngineModule } from "../src/headless/engine.ts";

type Door = CorpusEntry["door"];
type Reply = NonNullable<CorpusEntry["reply"]>;
interface Engine {
  handleMessage(input: string): string;
  handleMessageDetached?(input: string): string;
  takeDetachedBytes?(): Uint8Array | undefined;
  free(): void;
}

/** A byte field (`number[]`) longer than this is cut to its first bytes. */
const KEEP_BYTES = 16;

const module_ = await headlessEngineModule();
const engine = module_.create() as unknown as Engine;
const entries: CorpusEntry[] = [];
let seq = 0;
let order = 0;

/** Cut every long byte array of `reply.payload` to its first bytes; the
 *  paths it cut. */
function trimBytes(reply: Reply | null): string[] {
  const payload = reply?.["payload"];
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return [];
  const cut: string[] = [];
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (
      Array.isArray(v) &&
      v.length > KEEP_BYTES &&
      v.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
    ) {
      (payload as Record<string, unknown>)[k] = v.slice(0, KEEP_BYTES);
      cut.push(`reply.payload.${k}`);
    }
  }
  return cut;
}

/** One exchange: `kind` with `payload` through `door`, recorded as
 *  `<nn>-<name>`. Returns the reply. */
function exchange(
  name: string,
  kind: string,
  payload?: unknown,
  door: Door = "handleMessage",
): Reply | null {
  const request: CorpusEntry["request"] = {
    seq: ++seq,
    protocol: module_.protocolVersion,
    kind,
    ...(payload === undefined ? {} : { payload }),
  };
  const call =
    door === "handleMessageDetached"
      ? engine.handleMessageDetached
      : engine.handleMessage;
  if (!call) throw new Error(`this engine has no ${door}`);
  const text = call.call(engine, JSON.stringify(request));
  const reply = text ? (JSON.parse(text) as Reply) : null;
  if (door === "handleMessageDetached") engine.takeDetachedBytes?.();
  const trimmed = trimBytes(reply);
  entries.push({
    name: `${String(++order).padStart(2, "0")}-${name}`,
    source: "recorded",
    engine: module_.version,
    door,
    request,
    reply,
    ...(trimmed.length > 0 ? { trimmed } : {}),
  });
  return reply;
}

const payloadOf = (r: Reply | null) =>
  (r?.["payload"] ?? {}) as Record<string, any>;

// ---- the session

exchange("hello", "hello");
const doc = exchange("new-blank-document", "newBlankDocument", {
  widthPt: 200,
  heightPt: 100,
});
const pageId = payloadOf(doc)["pageIds"][0] as string;
const frame = payloadOf(
  exchange("mutate-insert-frame", "mutate", {
    op: "insertFrame",
    args: { pageId, bounds: [10, 10, 50, 80] },
  }),
)["createdId"] as { kind: string; id: string };
exchange("mutate-batch-minted", "mutate", {
  op: "batch",
  args: {
    ops: [
      { op: "insertTextFrame", args: { pageId, bounds: [60, 10, 90, 190] } },
      { op: "bindCreated", args: { handle: "t" } },
      { op: "insertText", args: { storyId: "$h:t", offset: 0, text: "Hello" } },
    ],
  },
});
const opacity = exchange("mutate-set-element-property", "mutate", {
  op: "setElementProperty",
  args: {
    elementId: frame,
    path: "frameOpacity",
    value: { type: "number", value: 50 },
  },
});
exchange("mutate-move-frame", "mutate", {
  op: "moveFrame",
  args: { frameId: frame.id, transform: [1, 0, 0, 1, 5, 5] },
});
exchange("mutate-refused-unknown-frame", "mutate", {
  op: "moveFrame",
  args: { frameId: "no-such-frame", transform: [1, 0, 0, 1, 5, 5] },
});
exchange("undo", "undo");
exchange("redo", "redo");
exchange("request-query", "requestQuery", { selector: "frame" });
exchange("request-element-geometry", "requestElementGeometry", {
  ids: [frame],
});
exchange("request-layers", "requestLayers");
exchange("request-document-meta", "requestDocumentMeta");
exchange("request-undo-log", "requestUndoLog", { limit: 10 });
exchange("request-scene-tree", "requestSceneTree");
exchange("export-swatch-library", "exportSwatchLibrary", {});
const begun = exchange("export-pdf-begin", "exportPdfBegin", { options: {} });
const session = payloadOf(begun)["session"] as number;
exchange("export-pdf-page", "exportPdfPage", { session });
exchange("export-pdf-finish", "exportPdfFinish", { session });
exchange("export-idml", "exportIdml", {});
exchange("export-paged", "exportPaged", {});

// The kinds this corpus also holds by hand: say when the engine produces
// them, so the hand-written entry can give way to a recorded one.
const notes: string[] = [];
if (engine.handleMessageDetached) {
  exchange("export-paged-detached", "exportPaged", {}, "handleMessageDetached");
  notes.push(
    "the detached door answers here: the hand-written detached entries can be re-recorded",
  );
}
if (payloadOf(opacity)["changedIds"] !== undefined)
  notes.push(
    "mutationApplied carries changedIds here: the hand-written changedIds entry can be re-recorded",
  );
engine.free();

// ---- write

let removed = 0;
for (const f of readdirSync(CORPUS_DIR)) {
  if (!f.endsWith(".json")) continue;
  const old = JSON.parse(
    readFileSync(join(CORPUS_DIR, f), "utf8"),
  ) as CorpusEntry;
  if (old.source === "recorded") {
    rmSync(join(CORPUS_DIR, f));
    removed++;
  }
}
for (const e of entries)
  writeFileSync(
    join(CORPUS_DIR, `${e.name}.json`),
    `${JSON.stringify(e, null, 2)}\n`,
  );
writeFileSync(CORPUS_TYPES, renderCorpusTypes(readCorpus()));
console.log(
  `wire corpus: ${entries.length} recorded from @paged-media/canvas-wasm@${module_.version} (${removed} replaced), ` +
    `${readCorpus().length - entries.length} hand-written kept`,
);
for (const n of notes) console.log(`note: ${n}`);
