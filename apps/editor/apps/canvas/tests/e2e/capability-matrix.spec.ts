/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// E2E op suite — the capability matrix. Probes EVERY wire Mutation
// op against a live document with minimal valid args, classifies
// the outcome (supported / unsupported), and asserts the
// classification matches the checked-in table
// (harness/capabilities.ts). Engine support changing in EITHER
// direction fails here with instructions: update the table AND
// add/upgrade the real domain test.
//
// Edit/delete/rename/property probes create their OWN scratch
// resource first (setupUndo cleans it up on BOTH paths), so the
// classification reflects the engine — never whether the fixture
// happened to hold a deletable swatch or a non-builtin style.
//
// Capture mode: `E2E_CAPS=capture npx playwright test
// e2e/capability-matrix` prints the observed table (and writes
// /tmp/paged-e2e-capabilities.json) instead of asserting.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test, expect, type Page } from "@playwright/test";

import { openCanvas } from "../fidelity/canvas-driver";
import {
  CAPABILITIES,
  expectedStatus,
  type CapabilityStatus,
} from "./harness/capabilities";
import { buildZip } from "./harness/build-min-idml";
import {
  fixturePath,
  loadFixture,
  type LoadedFixture,
} from "./harness/fixtures";
import { readZipText, zipEntries } from "./harness/read-zip";

const CAPTURE = process.env.E2E_CAPS === "capture";

interface ProbeResult {
  op: string;
  status: CapabilityStatus;
  error?: string;
  skipped?: string;
}

interface Ctx {
  page: Page;
  fx: LoadedFixture;
}

/** Run one mutation; resolve {ok} or {error string}. `mutate()`
 *  RESOLVES with the reply envelope on failure (it never throws) —
 *  a rejected op comes back as `{kind:"mutationFailed", payload:
 *  {error}}`, a successful one as `mutationApplied`. So classify by
 *  the reply kind, not by a thrown error. */
async function tryMutate(
  page: Page,
  m: unknown,
): Promise<{ ok: boolean; error?: string }> {
  return page.evaluate(async (mm) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            mutate: (
              x: unknown,
            ) => Promise<{ kind: string; payload?: { error?: unknown } }>;
          };
        };
      }
    ).__canvas;
    try {
      const reply = await c.client.mutate(mm);
      if (reply?.kind === "mutationApplied") return { ok: true };
      const err = reply?.payload?.error;
      const errStr =
        err == null
          ? `reply kind: ${reply?.kind}`
          : typeof err === "string"
            ? err
            : JSON.stringify(err);
      return { ok: false, error: errStr.slice(0, 300) };
    } catch (err) {
      return {
        ok: false,
        error: `threw: ${err instanceof Error ? err.message : JSON.stringify(err).slice(0, 280)}`,
      };
    }
  }, m);
}

async function undoN(page: Page, n: number): Promise<void> {
  if (n <= 0) return;
  await page.evaluate(async (count) => {
    const c = (
      globalThis as unknown as {
        __canvas: { client: { undo: () => Promise<unknown> } };
      }
    ).__canvas;
    for (let i = 0; i < count; i++) await c.client.undo();
  }, n);
}

async function lastCollectionId(
  page: Page,
  name: string,
): Promise<string | null> {
  return page.evaluate(async (n) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (n: string) => Promise<Array<{ selfId: string }>>;
          };
        };
      }
    ).__canvas;
    const items = await c.client.collection(n);
    return items[items.length - 1]?.selfId ?? null;
  }, name);
}

/** The `selfId` of a collection item that was not there before. */
async function newCollectionId(
  page: Page,
  name: string,
  before: ReadonlySet<string>,
): Promise<string | null> {
  return page.evaluate(
    async ({ n, seen }) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              collection: (n: string) => Promise<Array<{ selfId: string }>>;
            };
          };
        }
      ).__canvas;
      const items = await c.client.collection(n);
      return items.find((i) => !seen.includes(i.selfId))?.selfId ?? null;
    },
    { n: name, seen: [...before] },
  );
}

async function collectionIds(page: Page, name: string): Promise<Set<string>> {
  return new Set(
    await page.evaluate(async (n) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              collection: (n: string) => Promise<Array<{ selfId: string }>>;
            };
          };
        }
      ).__canvas;
      return (await c.client.collection(n)).map((i) => i.selfId);
    }, name),
  );
}

/** A scratch hyperlink on the story's first character (insertHyperlink,
 *  classified above); its `Hyperlink` id off the hyperlinks collection. */
async function scratchHyperlink(
  page: Page,
  fx: LoadedFixture,
): Promise<string | null> {
  if (!fx.firstStory || fx.firstStory.characterCount < 2) return null;
  const before = await collectionIds(page, "hyperlinks");
  const made = await tryMutate(page, {
    op: "insertHyperlink",
    args: {
      storyId: fx.firstStory.selfId,
      start: 0,
      end: 1,
      url: "https://paged.media/probe-scratch",
    },
  });
  return made.ok ? newCollectionId(page, "hyperlinks", before) : null;
}

/** A scratch editorial note on the story's second character (insertNote,
 *  classified above); its `id` off the notes collection — the rows carry
 *  `id`, not `selfId`, since InDesign writes no Self for a note. */
async function scratchNote(
  page: Page,
  fx: LoadedFixture,
): Promise<string | null> {
  if (!fx.firstStory) return null;
  const made = await tryMutate(page, {
    op: "insertNote",
    args: { storyId: fx.firstStory.selfId, offset: 1, text: "Scratch note." },
  });
  if (!made.ok) return null;
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: { collection: (n: string) => Promise<Array<{ id: string }>> };
        };
      }
    ).__canvas;
    const notes = await c.client.collection("notes");
    return notes[notes.length - 1]?.id ?? null;
  });
}

/** A scratch endnote on the story's second character (insertEndnote,
 *  classified above; the first one makes the endnote story on a new
 *  page); its `id` off the endnotes collection, whose rows carry `id`. */
async function scratchEndnote(
  page: Page,
  fx: LoadedFixture,
): Promise<string | null> {
  if (!fx.firstStory) return null;
  const ids = () =>
    page.evaluate(async () => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              collection: (n: string) => Promise<Array<{ id: string }>>;
            };
          };
        }
      ).__canvas;
      return (await c.client.collection("endnotes")).map((e) => e.id);
    });
  const before = new Set(await ids());
  const made = await tryMutate(page, {
    op: "insertEndnote",
    args: {
      storyId: fx.firstStory.selfId,
      offset: 1,
      text: "Scratch endnote.",
    },
  });
  if (!made.ok) return null;
  return (await ids()).find((id) => !before.has(id)) ?? null;
}

/** The navigation fixture's first bookmark, off the bookmarks collection. */
async function firstBookmarkId(page: Page): Promise<string | null> {
  return (await collectionIds(page, "bookmarks")).values().next().value ?? null;
}

async function firstLayerId(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: { layers: () => Promise<Array<{ selfId: string }>> };
        };
      }
    ).__canvas;
    const layers = await c.client.layers();
    return layers[0]?.selfId ?? null;
  });
}

const RGB_SPEC = (selfId: string | null, name: string) => ({
  selfId,
  name,
  space: "RGB",
  value: [10, 120, 220],
  model: "Process",
  alternateSpace: null,
  alternateValue: [],
  tint: null,
  alpha: null,
});

/** Create a scratch swatch; return its id (or null if create failed). */
async function newSwatch(page: Page): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "createSwatch",
    args: { spec: RGB_SPEC(null, "scratch swatch") },
  });
  return r.ok ? lastCollectionId(page, "swatches") : null;
}

/** Create a scratch gradient (referencing any existing swatch). */
async function newGradient(page: Page): Promise<string | null> {
  const sw = await lastCollectionId(page, "swatches");
  if (!sw) return null;
  const r = await tryMutate(page, {
    op: "createGradient",
    args: {
      spec: {
        selfId: null,
        name: "scratch gradient",
        kind: "Linear",
        stops: [
          { stopColor: sw, locationPct: 0, midpointPct: null },
          { stopColor: sw, locationPct: 100, midpointPct: null },
        ],
      },
    },
  });
  return r.ok ? lastCollectionId(page, "gradients") : null;
}

/** Insert a scratch layer; return its id (generated fixtures expose
 *  no document layer, so set/move/remove probes target this). */
async function newLayer(page: Page): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "layerInsert",
    args: { position: 0, name: "scratch layer" },
  });
  return r.ok ? firstLayerId(page) : null;
}

/** Create a scratch spot swatch (registers a spot ink); return the
 *  first ink's id, or null if the engine doesn't surface one. */
async function newSpotInk(page: Page): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "createSwatch",
    args: {
      spec: {
        selfId: null,
        name: "PANTONE probe",
        space: "CMYK",
        value: [0, 100, 100, 0],
        model: "Spot",
        alternateSpace: "CMYK",
        alternateValue: [0, 100, 100, 0],
        tint: null,
        alpha: null,
      },
    },
  });
  if (!r.ok) return null;
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (n: string) => Promise<Array<{ selfId: string }>>;
          };
        };
      }
    ).__canvas;
    try {
      // InkSummary keys the spot colour as `spotId`, not `selfId`.
      const inks = (await c.client.collection("inks")) as unknown as Array<{
        spotId: string;
      }>;
      return inks[inks.length - 1]?.spotId ?? null;
    } catch {
      return null;
    }
  });
}

async function newColorGroup(page: Page): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "createColorGroup",
    args: { spec: { selfId: null, name: "scratch group", members: [] } },
  });
  return r.ok ? lastCollectionId(page, "colorGroups") : null;
}

// W1.22 — scratch NumberingList for the edit / delete probes.
async function newNumberingList(page: Page): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "createNumberingList",
    args: {
      spec: {
        selfId: null,
        name: "scratch list",
        continueAcrossStories: false,
        continueAcrossDocuments: false,
      },
    },
  });
  return r.ok ? lastCollectionId(page, "numberingLists") : null;
}

const STYLE_COLLECTION: Record<string, string> = {
  Paragraph: "paragraphStyles",
  Character: "characterStyles",
  Object: "objectStyles",
  Cell: "cellStyles",
  Table: "tableStyles",
};

/** A scratch article holding `members` (frame ids); its id off the
 *  articles collection (protocol 92, engine ADR 1394). */
async function newArticle(
  page: Page,
  members: string[],
): Promise<string | null> {
  const r = await tryMutate(page, {
    op: "createArticle",
    args: { name: "scratch article", members },
  });
  return r.ok ? lastCollectionId(page, "articles") : null;
}

/** The document's first font family and style, off the fonts collection. */
async function firstFont(
  page: Page,
): Promise<{ family: string; style: string | null } | null> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (
              n: string,
            ) => Promise<Array<{ family: string; styles?: string[] }>>;
          };
        };
      }
    ).__canvas;
    const fonts = await c.client.collection("fonts");
    const f = fonts[0];
    return f ? { family: f.family, style: f.styles?.[0] ?? null } : null;
  });
}

async function newStyle(page: Page, kind: string): Promise<string | null> {
  const r = await tryMutate(page, {
    op: `create${kind}Style`,
    args: { name: `scratch ${kind.toLowerCase()}` },
  });
  return r.ok ? lastCollectionId(page, STYLE_COLLECTION[kind]) : null;
}

/** Valid one-loose-colour ASE ("P", RGB 0.5/0.5/0.5, process) — the
 *  byte layout `paged_color::ase::write_ase` emits. An EMPTY ASE
 *  yields zero ops and the import translates to `None` (→ falsely
 *  "unsupported"); one real swatch exercises the supported path. */
function oneColorAseBytes(): number[] {
  return [
    0x41,
    0x53,
    0x45,
    0x46, // "ASEF"
    0x00,
    0x01,
    0x00,
    0x00, // version 1.0
    0x00,
    0x00,
    0x00,
    0x01, // 1 block
    0x00,
    0x01, // block type: colour
    0x00,
    0x00,
    0x00,
    0x18, // block length = 24
    0x00,
    0x02, // name length 2 (incl. null)
    0x00,
    0x50,
    0x00,
    0x00, // "P\0" UTF-16BE
    0x52,
    0x47,
    0x42,
    0x20, // "RGB "
    0x3f,
    0x00,
    0x00,
    0x00, // 0.5
    0x3f,
    0x00,
    0x00,
    0x00, // 0.5
    0x3f,
    0x00,
    0x00,
    0x00, // 0.5
    0x00,
    0x02, // colour type: process
  ];
}

const ANCHOR = (x: number, y: number) => ({
  anchor: [x, y] as [number, number],
  left: [x, y] as [number, number],
  right: [x, y] as [number, number],
});

/** Insert a scratch 4-anchor path on a page; return its created
 *  ElementId. Path-point ops need a real path node — the generated
 *  geometry fixture exposes only rectangles, which the point resolver
 *  rejects ("node not found"). `dx`/`dy` shift the quad (two calls
 *  give the OVERLAPPING pair the planar pathfinder verbs need);
 *  `open: true` leaves the subpath open (closePath / joinPaths). */
async function newPath(
  page: Page,
  pageId: string,
  dx = 0,
  dy = 0,
  open = false,
): Promise<{ kind: string; id: string } | null> {
  return page.evaluate(
    async ({ pid, dx, dy, open }) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              mutate: (m: unknown) => Promise<{
                kind: string;
                payload?: { createdId?: { kind: string; id: string } | null };
              }>;
            };
          };
        }
      ).__canvas;
      const a = (x: number, y: number) => ({
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
      });
      const reply = await c.client.mutate({
        op: "insertPath",
        args: {
          pageId: pid,
          anchors: [
            a(20 + dx, 20 + dy),
            a(120 + dx, 20 + dy),
            a(120 + dx, 120 + dy),
            a(20 + dx, 120 + dy),
          ],
          open,
        },
      });
      return reply.kind === "mutationApplied"
        ? (reply.payload?.createdId ?? null)
        : null;
    },
    { pid: pageId, dx, dy, open },
  );
}

/** A line across the square `newPath` draws. */
const ACROSS = [
  [10, 70],
  [130, 70],
];

/** A picture of one pixel. */
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A black square of 8 pixels on 16 × 16 white ones. */
const INK_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAAAAAA6mKC9AAAAFklEQVR42mP4jwYYyBRggIKBFqDQLwCg+79B5+o5zAAAAABJRU5ErkJggg==";
/** A library of symbols as an older version kept it: one, drawn nowhere. */
const OLDER_SYMBOLS = {
  op: "setDocumentMetadata",
  args: {
    key: "x-paged:media.paged.draw",
    value: JSON.stringify({
      v: 1,
      data: {
        recipes: {
          symbols: {
            h: "0",
            inline: JSON.stringify({
              v: 1,
              symbols: [
                {
                  id: "sym-1",
                  name: "Tile",
                  origin: [9, 9],
                  pieces: [
                    {
                      table: {
                        anchors: [
                          [0, 0],
                          [9, 0],
                          [9, 9],
                        ].map((anchor) => ({ anchor })),
                      },
                      paint: { fill: "Color/Black" },
                    },
                  ],
                },
              ],
            }),
          },
        },
      },
    }),
    caller: "media.paged.draw",
  },
};
const STYLE_FILE = JSON.stringify({
  paged: "graphicStyles",
  v: 2,
  styles: [
    { id: "a", name: "Bold", appearance: { base: { fill: "Color/Black" } } },
  ],
});

/** Two squares, the second 40 pt right and down of the first. */
async function twoPaths(page: Page, pageId: string) {
  const [one, two] = [
    await newPath(page, pageId),
    await newPath(page, pageId, 40, 40),
  ];
  return one && two ? [one, two] : null;
}

/** A square repeated beside itself: the recipe's id. */
async function newRepeat(page: Page, pageId: string): Promise<string | null> {
  const item = await newPath(page, pageId);
  if (!item) return null;
  const args = { items: [item], settings: { kind: "mirror", offsetPt: 80 } };
  const made = await tryMutate(page, { op: "makeRepeat", args });
  return made.ok ? "rep-1" : null;
}

/** Insert one scratch frame per bounds; return the created ElementIds
 *  (null if any insert failed). ONE setup undo per frame. */
async function newFrames(
  page: Page,
  pageId: string,
  boundsList: Array<[number, number, number, number]>,
): Promise<Array<{ kind: string; id: string }> | null> {
  return page.evaluate(
    async ({ pid, boundsList }) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              mutate: (m: unknown) => Promise<{
                kind: string;
                payload?: { createdId?: { kind: string; id: string } | null };
              }>;
            };
          };
        }
      ).__canvas;
      const out: Array<{ kind: string; id: string }> = [];
      for (const bounds of boundsList) {
        const reply = await c.client.mutate({
          op: "insertFrame",
          args: { pageId: pid, bounds },
        });
        const created =
          reply.kind === "mutationApplied"
            ? (reply.payload?.createdId ?? null)
            : null;
        if (!created) return null;
        out.push(created);
      }
      return out;
    },
    { pid: pageId, boundsList },
  );
}

/** The engine's snippet of page items: what Copy puts on the clipboard. */
async function snippetOf(
  page: Page,
  items: Array<{ kind: string; id: string }>,
): Promise<string | null> {
  return page.evaluate(async (elementIds) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            send: (m: unknown) => Promise<{
              kind: string;
              payload?: { snippet?: string | null };
            }>;
          };
        };
      }
    ).__canvas;
    const reply = await c.client.send({
      kind: "exportElements",
      payload: { elementIds },
    });
    return reply.kind === "elementsExported"
      ? (reply.payload?.snippet ?? null)
      : null;
  }, items);
}

/** Mint a FRAMELESS story: insertTextFrame mints a story alongside the
 *  frame (v-K1 fix), and deleting the frame leaves the story behind.
 *  attachTextToPath probes this shape (a framed story moves onto the
 *  path since engine ADR 1398, its frame taking a new empty story).
 *  TWO setup undos (the insert + the delete). */
async function newFramelessStory(
  page: Page,
  pageId: string,
): Promise<string | null> {
  return page.evaluate(async (pid) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            mutate: (m: unknown) => Promise<{
              kind: string;
              payload?: { createdId?: { kind: string; id: string } | null };
            }>;
            collection: (n: string) => Promise<Array<{ selfId: string }>>;
          };
        };
      }
    ).__canvas;
    const before = new Set(
      (await c.client.collection("stories")).map((s) => s.selfId),
    );
    const reply = await c.client.mutate({
      op: "insertTextFrame",
      args: { pageId: pid, bounds: [200, 200, 320, 260] },
    });
    if (reply.kind !== "mutationApplied") return null;
    const frameId = reply.payload?.createdId?.id ?? null;
    if (!frameId) return null;
    const minted = (await c.client.collection("stories")).find(
      (s) => !before.has(s.selfId),
    );
    if (!minted) return null;
    const del = await c.client.mutate({
      op: "deleteFrame",
      args: { frameId },
    });
    return del.kind === "mutationApplied" ? minted.selfId : null;
  }, pageId);
}

/** A real 70-byte 1×1 RGBA PNG (signature + IHDR + IDAT + IEND, CRCs
 *  valid) — replaceImageBytes DECODES the payload, so a stub signature
 *  would classify the decoder, not the op. */
const PNG_1X1: number[] = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120,
  156, 99, 144, 155, 240, 255, 63, 0, 5, 42, 2, 173, 139, 172, 239, 108, 0, 0,
  0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

/** Sweep the loaded fixture's first page for a table cell, returning
 *  `{ storyId, tableId, row, col }` from `HitResult.tableContext` — the
 *  table ops address the cell by story + table id + index. Null when no
 *  cell is found (the fixture carries no table). */
async function firstTableCell(
  page: Page,
  pageId: string,
  widthPt: number,
  heightPt: number,
): Promise<{
  storyId: string;
  tableId: string;
  row: number;
  col: number;
} | null> {
  return page.evaluate(
    async ({ pageId, widthPt, heightPt }) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              send: (m: unknown) => Promise<{
                kind: string;
                payload?: {
                  storyId?: string | null;
                  tableContext?: {
                    tableId: string;
                    row: number;
                    col: number;
                  } | null;
                };
              }>;
            };
          };
        }
      ).__canvas;
      for (let gy = 0.04; gy < 0.97; gy += 0.04) {
        for (let gx = 0.04; gx < 0.97; gx += 0.04) {
          const reply = await c.client.send({
            kind: "hitTest",
            payload: {
              pageId,
              docPoint: [widthPt * gx, heightPt * gy],
              filter: "any",
            },
          });
          const p = reply.payload;
          if (reply.kind === "hitResult" && p?.tableContext && p.storyId) {
            return {
              storyId: p.storyId,
              tableId: p.tableContext.tableId,
              row: p.tableContext.row,
              col: p.tableContext.col,
            };
          }
        }
      }
      return null;
    },
    { pageId, widthPt, heightPt },
  );
}

/** A probe: build the mutation (null = prerequisites missing → skip).
 *  setupUndo = undo steps to ALWAYS apply afterward (cleans up
 *  whatever build() created); undo = ADDITIONAL steps on success (the
 *  probe op's own reversal, default 1). */
interface Probe {
  op: string;
  build: (ctx: Ctx) => Promise<unknown | null>;
  setupUndo?: number;
  undo?: number;
}

/** Engine ADR 1002 — tagging is the template author's write: the probe
 *  takes the author role (which may do everything an editor may). */
async function asAuthor(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: { setSessionPolicy: (p: unknown) => Promise<unknown> };
        };
      }
    ).__canvas;
    await c.client.setSessionPolicy({ role: "author", overrides: [] });
  });
}

/** The XML structure ops (protocol 76), on the `text` fixture. */
const XML_PROBES: Probe[] = [
  {
    op: "createXmlTag",
    build: async () => ({
      op: "createXmlTag",
      args: { name: "ProbeCreate", color: "Red" },
    }),
  },
  {
    op: "deleteXmlTag",
    build: async ({ page }) => {
      const made = await tryMutate(page, {
        op: "createXmlTag",
        args: { name: "ProbeDelete" },
      });
      return made.ok
        ? { op: "deleteXmlTag", args: { name: "ProbeDelete" } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "tagItem",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      return fx.firstTextFrame
        ? { op: "tagItem", args: { item: fx.firstTextFrame.id, tag: "Probe" } }
        : null;
    },
  },
  {
    op: "untagItem",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      if (!fx.firstTextFrame) return null;
      const made = await tryMutate(page, {
        op: "tagItem",
        args: { item: fx.firstTextFrame.id, tag: "Probe" },
      });
      return made.ok
        ? { op: "untagItem", args: { item: fx.firstTextFrame.id } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "tagRange",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      return fx.firstStory && fx.firstStory.characterCount > 1
        ? {
            op: "tagRange",
            args: {
              storyId: fx.firstStory.selfId,
              start: 0,
              end: 1,
              tag: "Probe",
            },
          }
        : null;
    },
  },
  {
    op: "untagRange",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      if (!fx.firstStory || fx.firstStory.characterCount < 2) return null;
      const made = await tryMutate(page, {
        op: "tagRange",
        args: {
          storyId: fx.firstStory.selfId,
          start: 0,
          end: 1,
          tag: "Probe",
          selfId: "dxProbeRange",
        },
      });
      return made.ok
        ? { op: "untagRange", args: { element: "dxProbeRange" } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "setXmlAttribute",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      if (!fx.firstTextFrame) return null;
      const made = await tryMutate(page, {
        op: "tagItem",
        args: { item: fx.firstTextFrame.id, tag: "Probe" },
      });
      return made.ok
        ? {
            op: "setXmlAttribute",
            args: {
              element: fx.firstTextFrame.id,
              name: "label",
              value: "Probe",
            },
          }
        : null;
    },
    setupUndo: 1,
  },
];

// ── probes on the `text` fixture ────────────────────────────────
const TEXT_PROBES: Probe[] = [
  ...XML_PROBES,
  // ── protocol 92, engine ADR 1394 ──
  {
    op: "replaceFont",
    build: async ({ page }) => {
      const font = await firstFont(page);
      return font
        ? {
            op: "replaceFont",
            args: {
              family: font.family,
              style: font.style,
              withFamily: "Inter",
              withStyle: "Regular",
            },
          }
        : null;
    },
  },
  {
    op: "createArticle",
    build: async ({ fx }) =>
      fx.frames[0]
        ? {
            op: "createArticle",
            args: { name: "Probe article", members: [fx.frames[0].ref.id] },
          }
        : null,
  },
  {
    op: "renameArticle",
    build: async ({ page, fx }) => {
      const id = fx.frames[0]
        ? await newArticle(page, [fx.frames[0].ref.id])
        : null;
      return id
        ? { op: "renameArticle", args: { articleId: id, name: "Renamed" } }
        : null;
    },
  },
  {
    op: "deleteArticle",
    build: async ({ page, fx }) => {
      const id = fx.frames[0]
        ? await newArticle(page, [fx.frames[0].ref.id])
        : null;
      return id ? { op: "deleteArticle", args: { articleId: id } } : null;
    },
  },
  {
    op: "addArticleMember",
    build: async ({ page, fx }) => {
      const first = fx.frames[0]?.ref.id;
      const last = fx.frames[fx.frames.length - 1]?.ref.id;
      const id = first ? await newArticle(page, [first]) : null;
      return id && last
        ? { op: "addArticleMember", args: { articleId: id, item: last } }
        : null;
    },
  },
  {
    op: "removeArticleMember",
    build: async ({ page, fx }) => {
      const first = fx.frames[0]?.ref.id;
      const id = first ? await newArticle(page, [first]) : null;
      return id && first
        ? { op: "removeArticleMember", args: { articleId: id, item: first } }
        : null;
    },
  },
  {
    op: "moveArticleMember",
    build: async ({ page, fx }) => {
      const a = fx.frames[0]?.ref.id;
      const b = fx.frames[fx.frames.length - 1]?.ref.id;
      const id = a && b && a !== b ? await newArticle(page, [a, b]) : null;
      return id && b
        ? {
            op: "moveArticleMember",
            args: { articleId: id, item: b, index: 0 },
          }
        : null;
    },
  },
  {
    op: "anchorFrame",
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const frameId = (
        await newFrames(page, fx.pages[0].pageId, [[10, 10, 40, 40]])
      )?.[0]?.id;
      return frameId
        ? {
            op: "anchorFrame",
            args: { frameId, storyId: fx.firstStory.selfId, offset: 0 },
          }
        : null;
    },
  },
  {
    op: "releaseAnchoredFrame",
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const frameId = (
        await newFrames(page, fx.pages[0].pageId, [[10, 10, 40, 40]])
      )?.[0]?.id;
      if (!frameId) return null;
      const anchored = await tryMutate(page, {
        op: "anchorFrame",
        args: {
          frameId,
          storyId: fx.firstStory.selfId,
          offset: 0,
          position: "custom",
        },
      });
      return anchored.ok
        ? { op: "releaseAnchoredFrame", args: { frameId } }
        : null;
    },
  },
  {
    op: "applyFieldRemedy",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      const frame = fx.firstTextFrame;
      if (!frame) return null;
      const made = await tryMutate(page, {
        op: "setPluginMetadata",
        args: {
          elementId: frame,
          key: "x-paged:template",
          value: JSON.stringify({
            v: 1,
            data: {
              field: {
                name: "probeField",
                kind: "text",
                constraints: { remedies: [{ kind: "lines", lines: 2 }] },
              },
            },
          }),
        },
      });
      return made.ok
        ? {
            op: "applyFieldRemedy",
            args: {
              field: "probeField",
              frameId: frame.id,
              remedy: { kind: "lines", lines: 2 },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "setStyleExportTag",
    build: async ({ page }) => {
      const styleId = await newStyle(page, "Character");
      return styleId
        ? {
            op: "setStyleExportTag",
            args: { styleId, exportType: "PDF", tag: "Span" },
          }
        : null;
    },
  },
  {
    op: "insertText",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertText",
            args: { storyId: fx.firstStory.selfId, offset: 0, text: "X" },
          }
        : null,
  },
  {
    op: "deleteRange",
    build: async ({ fx }) =>
      fx.firstStory && fx.firstStory.characterCount > 1
        ? {
            op: "deleteRange",
            args: { storyId: fx.firstStory.selfId, start: 0, end: 1 },
          }
        : null,
  },
  {
    op: "formatInsertedText",
    build: async ({ page, fx }) => {
      const storyId = fx.firstStory?.selfId;
      if (!storyId || fx.firstStory!.characterCount < 2) return null;
      const formatting = await page.evaluate(async (sid) => {
        const { client } = (
          globalThis as unknown as {
            __canvas: {
              client: {
                send: (m: unknown) => Promise<{
                  payload: { formatting?: string | null };
                }>;
              };
            };
          }
        ).__canvas;
        const r = await client.send({
          kind: "exportText",
          payload: { storyId: sid, start: 0, end: 1, cell: null },
        });
        return r.payload.formatting ?? null;
      }, storyId);
      return formatting
        ? { op: "formatInsertedText", args: { storyId, offset: 0, formatting } }
        : null;
    },
  },
  {
    op: "applyStyle",
    build: async ({ page, fx }) => {
      // v28 shape: a named style ref + scope (range attributes go
      // through setElementProperty / the splitters instead).
      const style = await lastCollectionId(page, "paragraphStyles");
      return fx.firstStory && style
        ? {
            op: "applyStyle",
            args: {
              storyId: fx.firstStory.selfId,
              start: 0,
              end: 1,
              style,
              scope: "paragraph",
            },
          }
        : null;
    },
  },
  {
    op: "insertField",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertField",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              field: "pageNumber",
            },
          }
        : null,
  },
  {
    op: "moveFrame",
    build: async ({ fx }) =>
      fx.firstTextFrame
        ? {
            op: "moveFrame",
            args: {
              frameId: fx.firstTextFrame.id,
              transform: [1, 0, 0, 1, 4, 4],
            },
          }
        : null,
  },
  {
    op: "resizeFrame",
    build: async ({ fx }) =>
      fx.firstTextFrame
        ? {
            op: "resizeFrame",
            args: { frameId: fx.firstTextFrame.id, bounds: [0, 0, 180, 120] },
          }
        : null,
  },
  {
    op: "linkFrames",
    build: async ({ page, fx }) => {
      // v28 semantics: `to` must be an EMPTY frame — insert a scratch
      // text frame to thread into (setupUndo rolls it back).
      const from = fx.frames.find((f) => f.ref.kind === "textFrame");
      if (!from) return null;
      const createdId = await page.evaluate(async (pageId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (x: unknown) => Promise<{
                  kind: string;
                  payload?: { createdId?: unknown };
                }>;
              };
            };
          }
        ).__canvas;
        // Threading requires an EMPTY TEXT frame target (v28
        // insertTextFrame; a rectangle is not linkable).
        const reply = await c.client.mutate({
          op: "insertTextFrame",
          args: { pageId, bounds: [400, 400, 520, 480] },
        });
        if (reply?.kind !== "mutationApplied") return null;
        // createdId is an ElementId object ({kind, id}); the wire
        // wants the bare id string.
        const created = reply.payload?.createdId as
          { id?: string } | string | null | undefined;
        return typeof created === "string" ? created : (created?.id ?? null);
      }, fx.pages[0].pageId);
      return createdId
        ? {
            op: "linkFrames",
            args: { from: from.ref.id, to: createdId },
          }
        : null;
    },
    setupUndo: 1, // the scratch frame
  },
  {
    op: "unlinkFrames",
    build: async ({ fx }) =>
      fx.firstTextFrame
        ? {
            op: "unlinkFrames",
            args: { frame: fx.firstTextFrame.id },
          }
        : null,
  },
  {
    op: "insertPage",
    build: async () => ({
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    }),
  },
  {
    op: "deletePage",
    build: async ({ fx }) =>
      fx.pageCount > 1
        ? {
            op: "deletePage",
            args: { pageId: fx.pages[fx.pageCount - 1].pageId },
          }
        : null,
  },
  {
    op: "resizePage",
    build: async ({ fx }) => ({
      op: "resizePage",
      args: { pageId: fx.pages[0].pageId, bounds: [0, 0, 700, 900] },
    }),
  },
  {
    op: "setFacingPages",
    // v83 (engine ADR 1312): Document Setup's Facing pages — every page
    // laid out again as facing spreads, one undo step (the probe's undo
    // restores the fixture's spreads).
    build: async () => ({ op: "setFacingPages", args: { facing: true } }),
  },
  {
    op: "insertFrame",
    build: async ({ fx }) => ({
      op: "insertFrame",
      args: { pageId: fx.pages[0].pageId, bounds: [10, 10, 80, 80] },
    }),
  },
  {
    op: "deleteFrame",
    build: async ({ fx }) => {
      // Scratch frame so deletion is always legal and reversible.
      const rect = fx.frames.find((f) => f.ref.kind === "rectangle");
      const any = rect ?? fx.frames[fx.frames.length - 1];
      return any ? { op: "deleteFrame", args: { frameId: any.ref.id } } : null;
    },
  },
  {
    op: "insertLine",
    build: async ({ fx }) => ({
      op: "insertLine",
      args: { pageId: fx.pages[0].pageId, start: [10, 10], end: [120, 120] },
    }),
  },
  {
    op: "insertPath",
    build: async ({ fx }) => ({
      op: "insertPath",
      args: {
        pageId: fx.pages[0].pageId,
        anchors: [ANCHOR(20, 20), ANCHOR(120, 30), ANCHOR(70, 120)],
        open: false,
      },
    }),
  },
  {
    op: "setDocumentDefaults",
    build: async () => ({
      op: "setDocumentDefaults",
      args: { fillColor: null, strokeColor: null, strokeWeight: 2 },
    }),
  },
  {
    op: "setColorSettings",
    build: async () => ({
      op: "setColorSettings",
      args: { cmykProfileName: null, rgbPolicy: null, intent: null, bpc: true },
    }),
  },
  {
    op: "setProofSetup",
    build: async () => ({
      op: "setProofSetup",
      args: { profileName: null, intent: null },
    }),
  },
  {
    // v93 (engine ADR 1397): the session's view of hidden text. View
    // state, like the proof setup: nothing to undo.
    op: "setHiddenTextView",
    build: async () => ({ op: "setHiddenTextView", args: { show: true } }),
  },
  {
    op: "importSwatchLibrary",
    build: async () => ({
      op: "importSwatchLibrary",
      args: { bytes: oneColorAseBytes(), groupName: "probe" },
    }),
  },
  {
    op: "setInkSetting",
    build: async ({ page }) => {
      const spotId = await newSpotInk(page);
      return spotId
        ? { op: "setInkSetting", args: { spotId, convertToProcess: true } }
        : null;
    },
    setupUndo: 1, // the scratch spot swatch
  },
  {
    op: "setUseStandardLabForSpots",
    build: async () => ({
      op: "setUseStandardLabForSpots",
      args: { enabled: true },
    }),
  },
  {
    op: "batch",
    build: async ({ fx }) =>
      fx.firstTextFrame
        ? {
            op: "batch",
            args: {
              ops: [
                {
                  op: "setElementProperty",
                  args: {
                    elementId: fx.firstTextFrame,
                    path: "frameOpacity",
                    value: { type: "length", value: 70 },
                  },
                },
              ],
            },
          }
        : null,
  },
  {
    op: "setElementProperty",
    build: async ({ fx }) =>
      fx.firstTextFrame
        ? {
            op: "setElementProperty",
            args: {
              elementId: fx.firstTextFrame,
              path: "frameOpacity",
              value: { type: "length", value: 55 },
            },
          }
        : null,
  },
  // ── layers (each set/move/remove targets a scratch layer, since
  //    generated fixtures report no document layer) ───────────────
  {
    op: "layerInsert",
    build: async () => ({
      op: "layerInsert",
      args: { position: 0, name: "probe layer" },
    }),
  },
  {
    op: "layerSetVisible",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id
        ? { op: "layerSetVisible", args: { layerId: id, visible: false } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "layerSetLocked",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id
        ? { op: "layerSetLocked", args: { layerId: id, locked: true } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "layerSetPrintable",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id
        ? { op: "layerSetPrintable", args: { layerId: id, printable: false } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "layerSetName",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id
        ? { op: "layerSetName", args: { layerId: id, name: "probe renamed" } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "layerMove",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id
        ? { op: "layerMove", args: { layerId: id, newIndex: 0 } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "layerRemove",
    build: async ({ page }) => {
      const id = await newLayer(page);
      return id ? { op: "layerRemove", args: { layerId: id } } : null;
    },
    setupUndo: 1, // the scratch layerInsert (undone alongside on success)
  },
  // ── colour resources ──────────────────────────────────────────
  {
    op: "createSwatch",
    build: async () => ({
      op: "createSwatch",
      args: { spec: RGB_SPEC(null, "probe swatch") },
    }),
  },
  {
    op: "editSwatch",
    build: async ({ page }) => {
      const id = await newSwatch(page);
      return id
        ? {
            op: "editSwatch",
            args: { swatchId: id, spec: RGB_SPEC(id, "probe swatch 2") },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "deleteSwatch",
    build: async ({ page }) => {
      const id = await newSwatch(page);
      return id ? { op: "deleteSwatch", args: { swatchId: id } } : null;
    },
    setupUndo: 1,
  },
  {
    op: "createGradient",
    build: async ({ page }) => {
      const sw = await lastCollectionId(page, "swatches");
      return sw
        ? {
            op: "createGradient",
            args: {
              spec: {
                selfId: null,
                name: "probe gradient",
                kind: "Linear",
                stops: [
                  { stopColor: sw, locationPct: 0, midpointPct: null },
                  { stopColor: sw, locationPct: 100, midpointPct: null },
                ],
              },
            },
          }
        : null;
    },
  },
  {
    op: "editGradient",
    build: async ({ page }) => {
      const id = await newGradient(page);
      const sw = await lastCollectionId(page, "swatches");
      return id && sw
        ? {
            op: "editGradient",
            args: {
              gradientId: id,
              spec: {
                selfId: id,
                name: "probe gradient 2",
                kind: "Radial",
                stops: [
                  { stopColor: sw, locationPct: 0, midpointPct: null },
                  { stopColor: sw, locationPct: 100, midpointPct: null },
                ],
              },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "deleteGradient",
    build: async ({ page }) => {
      const id = await newGradient(page);
      return id ? { op: "deleteGradient", args: { gradientId: id } } : null;
    },
    setupUndo: 1,
  },
  {
    op: "createColorGroup",
    build: async () => ({
      op: "createColorGroup",
      args: { spec: { selfId: null, name: "probe group", members: [] } },
    }),
  },
  {
    op: "editColorGroup",
    build: async ({ page }) => {
      const id = await newColorGroup(page);
      return id
        ? {
            op: "editColorGroup",
            args: {
              groupId: id,
              spec: { selfId: id, name: "probe group 2", members: [] },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "deleteColorGroup",
    build: async ({ page }) => {
      const id = await newColorGroup(page);
      return id ? { op: "deleteColorGroup", args: { groupId: id } } : null;
    },
    setupUndo: 1,
  },
  // ── numbering lists ×3 (W1.22, create / edit / delete) ──────────
  {
    op: "createNumberingList",
    build: async () => ({
      op: "createNumberingList",
      args: {
        spec: {
          selfId: null,
          name: "probe list",
          continueAcrossStories: false,
          continueAcrossDocuments: false,
        },
      },
    }),
  },
  {
    op: "editNumberingList",
    build: async ({ page }) => {
      const id = await newNumberingList(page);
      return id
        ? {
            op: "editNumberingList",
            args: {
              listId: id,
              spec: {
                selfId: id,
                name: "probe list 2",
                continueAcrossStories: true,
                continueAcrossDocuments: false,
              },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "deleteNumberingList",
    build: async ({ page }) => {
      const id = await newNumberingList(page);
      return id ? { op: "deleteNumberingList", args: { listId: id } } : null;
    },
    setupUndo: 1,
  },
  // ── styles ×5 (create / rename / delete, each self-contained) ──
  ...(["Paragraph", "Character", "Object", "Cell", "Table"] as const).flatMap(
    (kind): Probe[] => [
      {
        op: `create${kind}Style`,
        build: async () => ({
          op: `create${kind}Style`,
          args: { name: `probe ${kind.toLowerCase()} style` },
        }),
      },
      {
        op: `rename${kind}Style`,
        build: async ({ page }) => {
          const id = await newStyle(page, kind);
          return id
            ? {
                op: `rename${kind}Style`,
                args: { styleId: id, name: "probe renamed" },
              }
            : null;
        },
        setupUndo: 1,
      },
      {
        op: `delete${kind}Style`,
        build: async ({ page }) => {
          const id = await newStyle(page, kind);
          return id
            ? { op: `delete${kind}Style`, args: { styleId: id } }
            : null;
        },
        setupUndo: 1,
      },
    ],
  ),
  {
    op: "setStyleProperty",
    build: async ({ page }) => {
      const id = await newStyle(page, "Paragraph");
      return id
        ? {
            op: "setStyleProperty",
            args: {
              collection: "paragraph",
              styleId: id,
              path: "characterFontSize",
              value: { type: "length", value: 13 },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  // ── the Word model (engine ADRs 1018, 1021): a style's parent, list
  //    levels and numbering restarts on a story range, find and replace ──
  {
    op: "setStyleBasedOn",
    // Re-parents a scratch paragraph style onto no parent.
    build: async ({ page }) => {
      const id = await newStyle(page, "Paragraph");
      return id
        ? {
            op: "setStyleBasedOn",
            args: { collection: "paragraph", styleId: id, basedOn: null },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "setListLevel",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "setListLevel",
            args: { storyId: fx.firstStory.selfId, start: 0, end: 1, level: 2 },
          }
        : null,
  },
  {
    op: "restartNumbering",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "restartNumbering",
            args: {
              storyId: fx.firstStory.selfId,
              start: 0,
              end: 1,
              startAt: 3,
            },
          }
        : null,
  },
  {
    op: "findReplace",
    // Replaces a word the probe types into the first story first.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const storyId = fx.firstStory.selfId;
      const typed = await tryMutate(page, {
        op: "insertText",
        args: { storyId, offset: 0, text: "Probeword " },
      });
      return typed.ok
        ? {
            op: "findReplace",
            args: { spec: { find: "Probeword", storyId }, replace: "X" },
          }
        : null;
    },
    setupUndo: 1,
  },
  // ── Word's document structure (engine ADR 1022): bookmarks, index
  //    markers, cross-references, a table of contents, field updates ──
  {
    op: "insertTextAnchor",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertTextAnchor",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              name: "ProbeMark",
            },
          }
        : null,
  },
  {
    op: "deleteTextAnchor",
    // No collection lists text destinations, and the engine mints ids
    // in sequence: a scratch bookmark shows the next id, its undo frees
    // it, and the anchor inserted next takes it.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const before = await collectionIds(page, "bookmarks");
      const made = await tryMutate(page, {
        op: "createBookmark",
        args: { name: "Probe id", page: fx.pages[0].pageId },
      });
      if (!made.ok) return null;
      const fresh = [...(await collectionIds(page, "bookmarks"))].find(
        (id) => !before.has(id),
      );
      await undoN(page, 1);
      if (!fresh) return null;
      const placed = await tryMutate(page, {
        op: "insertTextAnchor",
        args: { storyId: fx.firstStory.selfId, offset: 0, name: "ProbeMark" },
      });
      return placed.ok
        ? {
            op: "deleteTextAnchor",
            args: {
              anchorId: `HyperlinkTextDestination/${fresh.split("/").pop()}`,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "insertIndexMarker",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertIndexMarker",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              topic: ["Probe"],
            },
          }
        : null,
  },
  {
    op: "insertCrossReference",
    // A reference to the story's own first paragraph.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertCrossReference",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              target: { storyId: fx.firstStory.selfId, paragraph: 0 },
              referTo: "text",
            },
          }
        : null,
  },
  {
    op: "insertTableOfContents",
    // One level, on a scratch paragraph style.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const style = await newStyle(page, "Paragraph");
      return style
        ? {
            op: "insertTableOfContents",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              levels: [{ style, level: 1 }],
              title: "Contents",
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "updateFields",
    // Updates a DATE field the probe inserts first.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const storyId = fx.firstStory.selfId;
      const seeded = await tryMutate(page, {
        op: "insertField",
        args: { storyId, offset: 0, field: { word: { code: "DATE" } } },
      });
      return seeded.ok
        ? {
            op: "updateFields",
            args: { storyId, now: "2026-10-25T09:30:00" },
          }
        : null;
    },
    setupUndo: 1,
  },
  // ── the v62 re-capture: story-addressed doors the table had never
  //    heard of (the 94→117 drift; args from the generated .d.ts +
  //    the real consumers — showcase 11-tables, plugin-doc, D-01) ────
  {
    op: "insertTable",
    // v37+ standalone door (the v40-era note in capabilities.ts about
    // table-create riding a NodeSpec is history): a table lands INSIDE
    // a story — the showcase inserts into a poured frame's story via
    // this exact shape. Mints a STRUCTURED ElementId::Table.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertTable",
            args: { storyId: fx.firstStory.selfId, rows: 2, cols: 2 },
          }
        : null,
  },
  {
    op: "deleteTable",
    // proto 66 (the sheet campaign, core f3bfefe / de297f5) — removes a
    // whole table from its story by `{storyId, tableId}`; the removal is
    // captured whole, so one undo restores every cell. The probe deletes
    // a table it mints first with `insertTable` (the minted id is the
    // STRUCTURED ElementId::Table), so the fixture's own text is never
    // the thing removed.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const tableId = await page.evaluate(async (storyId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (m: unknown) => Promise<{
                  kind: string;
                  payload?: {
                    createdId?: {
                      kind: string;
                      id: { story_id: string; table_id: string } | string;
                    } | null;
                  };
                }>;
              };
            };
          }
        ).__canvas;
        const r = await c.client.mutate({
          op: "insertTable",
          args: { storyId, rows: 2, cols: 2 },
        });
        const created =
          r.kind === "mutationApplied" ? r.payload?.createdId : null;
        return created &&
          created.kind === "table" &&
          typeof created.id === "object"
          ? created.id.table_id
          : null;
      }, fx.firstStory.selfId);
      return tableId
        ? {
            op: "deleteTable",
            args: { storyId: fx.firstStory.selfId, tableId },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertTable
  },
  {
    op: "insertAnchoredFrame",
    // proto 52 (plugin-doc's inline-image door) — anchors a w×h frame
    // at a story offset; `imageUri` optional (null = plain frame).
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertAnchoredFrame",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 0,
              width: 72,
              height: 54,
              imageUri: null,
            },
          }
        : null,
  },
  {
    op: "insertHyperlink",
    // proto 53 (plugin-doc) — contiguous char offsets, like applyStyle.
    build: async ({ fx }) =>
      fx.firstStory && fx.firstStory.characterCount > 1
        ? {
            op: "insertHyperlink",
            args: {
              storyId: fx.firstStory.selfId,
              start: 0,
              end: 1,
              url: "https://paged.media/probe",
            },
          }
        : null,
  },
  // v73 in core 0.71.13 (ADRs 163–164): footnotes and hyperlink edits
  // over the wire. The editor has no UI of its own for any of them; the
  // paged.* script functions, the wire and the generic core-command
  // picker reach them.
  {
    op: "insertFootnote",
    // ADR 163 — the reference at a contiguous char offset, the note's
    // text after its number and separator.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertFootnote",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 1,
              text: "Probe note.",
            },
          }
        : null,
  },
  {
    op: "deleteFootnote",
    // Deletes a scratch footnote this probe inserts first, addressed by
    // the note's id off the footnotes collection.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const before = await collectionIds(page, "footnotes");
      const made = await tryMutate(page, {
        op: "insertFootnote",
        args: { storyId: fx.firstStory.selfId, offset: 1, text: "Scratch." },
      });
      if (!made.ok) return null;
      const footnoteId = await newCollectionId(page, "footnotes", before);
      return footnoteId
        ? {
            op: "deleteFootnote",
            args: { storyId: fx.firstStory.selfId, footnoteId },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertFootnote
  },
  {
    op: "deleteHyperlink",
    // ADR 164 — by the Hyperlink's Self id; a scratch link made first.
    build: async ({ page, fx }) => {
      const hyperlinkId = await scratchHyperlink(page, fx);
      return hyperlinkId
        ? { op: "deleteHyperlink", args: { hyperlinkId } }
        : null;
    },
    setupUndo: 1, // the scratch insertHyperlink
  },
  {
    op: "editHyperlink",
    // ADR 164 — rename and re-point a scratch link.
    build: async ({ page, fx }) => {
      const hyperlinkId = await scratchHyperlink(page, fx);
      return hyperlinkId
        ? {
            op: "editHyperlink",
            args: {
              hyperlinkId,
              name: "Probe link",
              url: "https://paged.media/probe-edited",
            },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertHyperlink
  },
  // protocol 72 in core 0.72.0 (ADRs 168, 172): Generate Index and the
  // editorial-note ops. No editor UI of its own yet.
  {
    op: "generateIndex",
    // ADR 168 — the index replaces the story's text (a title only when the
    // fixture has no topics).
    build: async ({ fx }) =>
      fx.firstStory
        ? { op: "generateIndex", args: { storyId: fx.firstStory.selfId } }
        : null,
  },
  {
    op: "insertNote",
    // ADR 172 — a note is one character of the text that prints nothing.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertNote",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 1,
              text: "Probe note.",
            },
          }
        : null,
  },
  {
    op: "editNote",
    build: async ({ page, fx }) => {
      const noteId = await scratchNote(page, fx);
      return noteId
        ? { op: "editNote", args: { noteId, text: "Edited." } }
        : null;
    },
    setupUndo: 1, // the scratch insertNote
  },
  {
    op: "deleteNote",
    build: async ({ page, fx }) => {
      const noteId = await scratchNote(page, fx);
      return noteId ? { op: "deleteNote", args: { noteId } } : null;
    },
    setupUndo: 1, // the scratch insertNote
  },
  {
    op: "convertNoteToText",
    build: async ({ page, fx }) => {
      const noteId = await scratchNote(page, fx);
      return noteId ? { op: "convertNoteToText", args: { noteId } } : null;
    },
    setupUndo: 1, // the scratch insertNote
  },
  // protocol 73 in core 0.73.0 (ADR 174): endnotes. No editor UI of its
  // own yet.
  {
    op: "insertEndnote",
    // ADR 174 — the reference at a story offset; the first endnote of a
    // document also makes the endnote story on a page of its own.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertEndnote",
            args: {
              storyId: fx.firstStory.selfId,
              offset: 1,
              text: "Probe endnote.",
            },
          }
        : null,
  },
  {
    op: "deleteEndnote",
    build: async ({ page, fx }) => {
      const endnoteId = await scratchEndnote(page, fx);
      return endnoteId ? { op: "deleteEndnote", args: { endnoteId } } : null;
    },
    setupUndo: 1, // the scratch insertEndnote
  },
  {
    op: "convertFootnoteToEndnote",
    // A scratch footnote first, by its id off the footnotes collection.
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const before = await collectionIds(page, "footnotes");
      const made = await tryMutate(page, {
        op: "insertFootnote",
        args: { storyId: fx.firstStory.selfId, offset: 1, text: "Scratch." },
      });
      if (!made.ok) return null;
      const footnoteId = await newCollectionId(page, "footnotes", before);
      return footnoteId
        ? {
            op: "convertFootnoteToEndnote",
            args: { storyId: fx.firstStory.selfId, footnoteId },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertFootnote
  },
  {
    op: "setFlowGrowRule",
    // proto 64 (plugin-doc's standalone open, ADR 026/029) — the story's
    // frame chain grows generated pages while it oversets. maxPages null
    // = unbounded; copyFrameOptions keeps the last frame's options.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "setFlowGrowRule",
            args: {
              storyId: fx.firstStory.selfId,
              grow: true,
              maxPages: null,
              copyFrameOptions: true,
            },
          }
        : null,
  },
  {
    op: "setFieldValue",
    // v43 (D-01) — re-resolves a placeholder FIELD's cached display,
    // and the fixture carries none: insert one, then address it at the
    // ENUMERATED offset (insert → enumerate → re-resolve, the
    // placeholder_wire.rs sequence).
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const made = await tryMutate(page, {
        op: "insertField",
        args: {
          storyId: fx.firstStory.selfId,
          offset: 0,
          field: { placeholder: { plugin: "media.paged.probe", key: "k" } },
        },
      });
      if (!made.ok) return null;
      const item = await page.evaluate(async () => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                send: (m: unknown) => Promise<{
                  kind: string;
                  payload?: {
                    items?: Array<{
                      storyId: string;
                      offset: number;
                      plugin: string;
                    }>;
                  };
                }>;
              };
            };
          }
        ).__canvas;
        const reply = await c.client.send({
          kind: "requestDocumentPlaceholders",
        });
        return (
          reply.payload?.items?.find((i) => i.plugin === "media.paged.probe") ??
          null
        );
      });
      return item
        ? {
            op: "setFieldValue",
            args: {
              storyId: item.storyId,
              offset: item.offset,
              value: "€ 9,99",
            },
          }
        : null;
    },
    setupUndo: 1, // the scratch placeholder field
  },
];

// ── probes on the `geometry` fixture (paths + boolean) ──────────
// Path-point ops target a scratch path created per probe (setupUndo
// undoes the insert on both paths) so the classification is the
// engine's, never the fixture's shape inventory.
/** Engine ADR 1039 — symbols (protocol 78). Each probe makes a scratch
 *  frame and a symbol of it (`Symbol/probe`, the source left on the page),
 *  so each counts two setup undos, three where it places an instance. */
async function scratchSymbol(page: Page, pageId: string): Promise<boolean> {
  const frames = await newFrames(page, pageId, [[10, 10, 40, 40]]);
  if (!frames) return false;
  const made = await tryMutate(page, {
    op: "createSymbol",
    args: {
      name: "Probe",
      elementIds: frames,
      symbolId: "Symbol/probe",
      replace: false,
    },
  });
  return made.ok;
}

/** An instance of `Symbol/probe` on the page; its ElementId. */
async function scratchInstance(
  page: Page,
  pageId: string,
): Promise<{ kind: string; id: string } | null> {
  return page.evaluate(async (pid) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            mutate: (m: unknown) => Promise<{
              kind: string;
              payload?: { createdId?: { kind: string; id: string } | null };
            }>;
          };
        };
      }
    ).__canvas;
    const reply = await c.client.mutate({
      op: "placeSymbolInstance",
      args: { symbolId: "Symbol/probe", pageId: pid, at: [200, 200] },
    });
    return reply.kind === "mutationApplied"
      ? (reply.payload?.createdId ?? null)
      : null;
  }, pageId);
}

const SYMBOL_PROBES: Probe[] = [
  {
    op: "createSymbol",
    build: async ({ page, fx }) => {
      const frames = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 40, 40],
      ]);
      return frames
        ? {
            op: "createSymbol",
            args: { name: "Probe", elementIds: frames, replace: false },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "redefineSymbol",
    build: async ({ page, fx }) => {
      if (!(await scratchSymbol(page, fx.pages[0].pageId))) return null;
      return {
        op: "redefineSymbol",
        args: { symbolId: "Symbol/probe", elementIds: [], name: "Probe 2" },
      };
    },
    setupUndo: 2,
  },
  {
    op: "placeSymbolInstance",
    build: async ({ page, fx }) =>
      (await scratchSymbol(page, fx.pages[0].pageId))
        ? {
            op: "placeSymbolInstance",
            args: {
              symbolId: "Symbol/probe",
              pageId: fx.pages[0].pageId,
              at: [200, 200],
            },
          }
        : null,
    setupUndo: 2,
  },
  {
    op: "breakSymbolLink",
    build: async ({ page, fx }) => {
      if (!(await scratchSymbol(page, fx.pages[0].pageId))) return null;
      const instance = await scratchInstance(page, fx.pages[0].pageId);
      return instance
        ? { op: "breakSymbolLink", args: { elementId: instance } }
        : null;
    },
    setupUndo: 3,
  },
  {
    op: "deleteSymbol",
    build: async ({ page, fx }) =>
      (await scratchSymbol(page, fx.pages[0].pageId))
        ? { op: "deleteSymbol", args: { symbolId: "Symbol/probe" } }
        : null,
    setupUndo: 2,
  },
  // Engine ADR 1042 — a frame with a zig zag, expanded for good.
  {
    op: "expandAppearance",
    build: async ({ page, fx }) => {
      const frames = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 40, 40],
      ]);
      if (!frames) return null;
      const set = await tryMutate(page, {
        op: "setElementProperty",
        args: {
          elementId: frames[0],
          path: "frameEffectStack",
          value: {
            type: "effectStack",
            value: { entries: [{ kind: "zigZag", enabled: true, size: 4 }] },
          },
        },
      });
      return set.ok
        ? { op: "expandAppearance", args: { elementId: frames[0] } }
        : null;
    },
    setupUndo: 2,
  },
];

const GEOMETRY_PROBES: Probe[] = [
  {
    op: "pathPointInsert",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "pathPointInsert",
            args: { elementId: t, index: 1, anchor: ANCHOR(30, 30) },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "pathPointRemove",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? { op: "pathPointRemove", args: { elementId: t, index: 0 } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "pathPointCurveType",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "pathPointCurveType",
            args: { elementId: t, index: 0, smooth: true },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "pathPointSet",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "pathPointSet",
            args: {
              elementId: t,
              index: 0,
              role: "anchor",
              position: [15, 15],
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "pathOpenAt",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t ? { op: "pathOpenAt", args: { elementId: t, index: 0 } } : null;
    },
    setupUndo: 1,
  },
  // ── v30 kernel path ops (outline / offset / simplify) ───────────
  // Each targets a scratch path created per probe (setupUndo undoes
  // the insert on both paths) so the classification is the engine's.
  {
    op: "outlineStroke",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "outlineStroke",
            args: {
              elementId: t,
              width: 2,
              cap: "butt",
              join: "miter",
              miterLimit: 4,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "offsetPath",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "offsetPath",
            args: { elementId: t, delta: 3, join: "miter", miterLimit: 4 },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "simplifyPath",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? { op: "simplifyPath", args: { elementId: t, tolerance: 1.5 } }
        : null;
    },
    setupUndo: 1,
  },
  // ── group ops (v32) ───────────────────────────────────────────
  {
    op: "createGroup",
    build: async ({ page, fx }) => {
      const ids = await page.evaluate(async (pageId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (m: unknown) => Promise<{
                  kind: string;
                  payload?: {
                    createdId?: { kind: string; id: string } | null;
                  };
                }>;
              };
            };
          }
        ).__canvas;
        const a = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [10, 10, 60, 60] },
        });
        const b = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [70, 70, 120, 120] },
        });
        return { a: a.payload?.createdId, b: b.payload?.createdId };
      }, fx.pages[0].pageId);
      if (!ids.a || !ids.b) return null;
      return { op: "createGroup", args: { memberIds: [ids.a, ids.b] } };
    },
    setupUndo: 2, // the two scratch insertFrame ops
  },
  {
    op: "dissolveGroup",
    build: async ({ page, fx }) => {
      const groupId = await page.evaluate(async (pageId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (m: unknown) => Promise<{
                  kind: string;
                  payload?: {
                    createdId?: { kind: string; id: string } | null;
                  };
                }>;
              };
            };
          }
        ).__canvas;
        const a = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [10, 10, 60, 60] },
        });
        const b = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [70, 70, 120, 120] },
        });
        if (!a.payload?.createdId || !b.payload?.createdId) return null;
        const g = await c.client.mutate({
          op: "createGroup",
          args: { memberIds: [a.payload.createdId, b.payload.createdId] },
        });
        return g.payload?.createdId?.id ?? null;
      }, fx.pages[0].pageId);
      if (!groupId) return null;
      return { op: "dissolveGroup", args: { groupId } };
    },
    setupUndo: 3, // two inserts + the createGroup
  },
  // ── duplicateElements (v65, core d22bc31) ─────────────────────
  // A whole clone of each element, directly above its source, moved by
  // `offset` — paged.draw's Reflect ▸ Copy rides it. One scratch frame,
  // duplicated; the probe's own undo removes the clone, the setup undo
  // the frame.
  {
    op: "duplicateElements",
    build: async ({ page, fx }) => {
      const made = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 60, 60],
      ]);
      return made
        ? {
            op: "duplicateElements",
            args: { elementIds: made, offset: [12, 12] },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertFrame
  },
  // ── pasteElements (page-item clipboard) ───────────────────────
  // Edit ▸ Paste of a page-item copy: the engine's snippet (what the
  // worker's `exportElements` answers for Copy) placed on a page, centred
  // on `center`. One scratch frame is exported and pasted; the probe's own
  // undo removes the pasted copy, the setup undo the frame.
  {
    op: "pasteElements",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const made = await newFrames(page, pageId, [[10, 10, 60, 60]]);
      if (!made) return null;
      const snippet = await snippetOf(page, made);
      return snippet
        ? {
            op: "pasteElements",
            args: { snippet, pageId, center: [120, 120] },
          }
        : null;
    },
    setupUndo: 1, // the scratch insertFrame
  },
  // ── group transform (v40 re-capture) ──────────────────────────
  // setGroupTransform writes an affine onto an existing group — so
  // build a scratch group first (two frames + createGroup, same as
  // dissolveGroup), then transform it. The matrix [a b c d e f] here
  // is a pure translate (identity 2×2 + a 12pt nudge); we only need
  // the engine to ACCEPT + reverse the op, not assert geometry.
  {
    op: "setGroupTransform",
    build: async ({ page, fx }) => {
      const groupId = await page.evaluate(async (pageId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (m: unknown) => Promise<{
                  kind: string;
                  payload?: {
                    createdId?: { kind: string; id: string } | null;
                  };
                }>;
              };
            };
          }
        ).__canvas;
        const a = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [10, 10, 60, 60] },
        });
        const b = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [70, 70, 120, 120] },
        });
        if (!a.payload?.createdId || !b.payload?.createdId) return null;
        const g = await c.client.mutate({
          op: "createGroup",
          args: { memberIds: [a.payload.createdId, b.payload.createdId] },
        });
        return g.payload?.createdId?.id ?? null;
      }, fx.pages[0].pageId);
      if (!groupId) return null;
      return {
        op: "setGroupTransform",
        args: { groupId, transform: [1, 0, 0, 1, 12, 0] },
      };
    },
    setupUndo: 3, // two inserts + the createGroup
  },
  // ── plugin-metadata carrier (v33) ─────────────────────────────
  {
    op: "setPluginMetadata",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "setPluginMetadata",
            args: {
              elementId: t,
              key: "x-paged:probe",
              value: '{"v":1,"data":{}}',
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "pathfinderBoolean",
    build: async ({ page, fx }) => {
      const ids = await page.evaluate(async (pageId) => {
        const c = (
          globalThis as unknown as {
            __canvas: {
              client: {
                mutate: (m: unknown) => Promise<{
                  payload?: { createdId?: { kind: string; id: string } };
                }>;
              };
            };
          }
        ).__canvas;
        const a = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [10, 10, 90, 90] },
        });
        const b = await c.client.mutate({
          op: "insertFrame",
          args: { pageId, bounds: [50, 50, 140, 140] },
        });
        return { a: a.payload?.createdId, b: b.payload?.createdId };
      }, fx.pages[0].pageId);
      if (!ids.a || !ids.b) return null;
      return {
        op: "pathfinderBoolean",
        args: { kept: ids.a, others: [ids.b], kind: "union" },
      };
    },
    setupUndo: 2, // the two scratch insertFrame ops
  },
  // ── v28 operations (W0.5 batch) ───────────────────────────────
  {
    op: "insertTextFrame",
    build: async ({ fx }) => ({
      op: "insertTextFrame",
      args: { pageId: fx.pages[0].pageId, bounds: [30, 30, 140, 150] },
    }),
  },
  {
    op: "insertOval",
    build: async ({ fx }) => ({
      op: "insertOval",
      args: { pageId: fx.pages[0].pageId, bounds: [20, 20, 120, 90] },
    }),
  },
  {
    op: "insertGuide",
    build: async ({ page }) => {
      const spreadId = await lastCollectionId(page, "spreads");
      return spreadId
        ? {
            op: "insertGuide",
            args: { spreadId, orientation: "horizontal", position: 100 },
          }
        : null;
    },
  },
  // ── protocol 93, engine ADR 1398 ──
  {
    op: "setGuideLocked",
    build: async ({ page }) => {
      const spreadId = await lastCollectionId(page, "spreads");
      if (!spreadId) return null;
      const made = await tryMutate(page, {
        op: "insertGuide",
        args: { spreadId, orientation: "vertical", position: 40 },
      });
      return made.ok
        ? {
            op: "setGuideLocked",
            args: { guideId: `Guide/${spreadId}/0`, locked: true },
          }
        : null;
    },
    setupUndo: 1, // the scratch guide
  },
  {
    op: "setTargetEffectProperty",
    build: async ({ page, fx }) => {
      const frame = (
        await newFrames(page, fx.pages[0].pageId, [[10, 10, 40, 40]])
      )?.[0];
      return frame
        ? {
            op: "setTargetEffectProperty",
            args: {
              elementId: frame,
              target: "stroke",
              path: "frameDropShadow",
              value: { type: "bool", value: true },
            },
          }
        : null;
    },
    setupUndo: 1, // the scratch frame
  },
  {
    op: "moveFrameToPage",
    build: async ({ page, fx }) => {
      const frame = (
        await newFrames(page, fx.pages[0].pageId, [[10, 10, 40, 40]])
      )?.[0];
      if (!frame) return null;
      const lastPage = fx.pages[fx.pages.length - 1]!.pageId;
      const made = await tryMutate(page, {
        op: "insertPage",
        args: { afterPageId: lastPage, masterId: null },
      });
      const pageId = made.ok ? await lastCollectionId(page, "pages") : null;
      return pageId
        ? {
            op: "moveFrameToPage",
            args: {
              frameId: frame.id,
              pageId,
              transform: [1, 0, 0, 1, 20, 20],
            },
          }
        : null;
    },
    setupUndo: 2, // the scratch frame and page
  },
  {
    op: "moveGuide",
    build: async ({ page }) => {
      // Guides are addressed positionally (Guide/<spread>/<index>);
      // insert a scratch guide, then move index 0 on that spread.
      const spreadId = await lastCollectionId(page, "spreads");
      if (!spreadId) return null;
      const made = await tryMutate(page, {
        op: "insertGuide",
        args: { spreadId, orientation: "vertical", position: 50 },
      });
      return made.ok
        ? {
            op: "moveGuide",
            args: { guideId: `Guide/${spreadId}/0`, position: 80 },
          }
        : null;
    },
    setupUndo: 1, // the scratch guide
  },
  {
    op: "deleteGuide",
    build: async ({ page }) => {
      const spreadId = await lastCollectionId(page, "spreads");
      if (!spreadId) return null;
      const made = await tryMutate(page, {
        op: "insertGuide",
        args: { spreadId, orientation: "vertical", position: 60 },
      });
      return made.ok
        ? { op: "deleteGuide", args: { guideId: `Guide/${spreadId}/0` } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "applyMasterToPage",
    build: async ({ fx }) => ({
      // master:null = detach — exercises the op without needing a
      // master spread in the fixture; undo restores the prior ref.
      op: "applyMasterToPage",
      args: { page: fx.pages[0].pageId, master: null },
    }),
  },
  {
    op: "duplicatePage",
    build: async ({ fx }) => ({
      op: "duplicatePage",
      args: { page: fx.pages[0].pageId },
    }),
  },
  {
    // v93 (engine ADR 1397): the whole spread, named by one of its pages.
    op: "duplicateSpread",
    build: async ({ fx }) => ({
      op: "duplicateSpread",
      args: { spread: fx.pages[0].pageId },
    }),
  },
  // ── protocol 70 (core f6a8c56 — the presentation batch, ADR 129/130):
  //    page order, page/document plugin labels, master CRUD and master
  //    item edits. Shapes from canvas-wasm 0.70.0's generated .d.ts and
  //    core's tests (master_crud.rs, on_master.rs, page_metadata.rs).
  //    Master ids are the BARE MasterSpread self ids the `masterPages`
  //    collection lists ("MasterSpread/<id>" is accepted too). ────────
  {
    op: "movePage",
    // `after: null` = to the front; the inverse restores the order.
    build: async ({ fx }) =>
      fx.pageCount > 1
        ? {
            op: "movePage",
            args: { page: fx.pages[fx.pageCount - 1].pageId, after: null },
          }
        : null,
  },
  {
    op: "placePage",
    // Engine ADR 1011 — the first page placed off the stack; the inverse
    // returns it to its default slot.
    build: async ({ fx }) => ({
      op: "placePage",
      args: { page: fx.pages[0].pageId, originPt: [900, 40] },
    }),
  },
  {
    op: "setPageMetadata",
    // A page's plugin label — read back on the `pages` collection's
    // `pluginMetadata`; gated by key namespace like item metadata.
    build: async ({ fx }) => ({
      op: "setPageMetadata",
      args: {
        page: fx.pages[0].pageId,
        key: "x-paged:probe",
        value: '{"v":1,"data":{}}',
      },
    }),
  },
  {
    op: "setDocumentMetadata",
    // The document-scoped plugin label (host.document.setDocumentMetadata).
    build: async () => ({
      op: "setDocumentMetadata",
      args: { key: "x-paged:probe", value: '{"v":1,"data":{}}' },
    }),
  },
  {
    op: "createMaster",
    // A fresh one-page master of a given size (no page applies it, so
    // nothing repaints until applyMasterToPage); undo deletes it.
    build: async () => ({
      op: "createMaster",
      args: {
        master: "uProbeCreate",
        name: "Probe",
        widthPt: 300,
        heightPt: 400,
      },
    }),
  },
  {
    op: "renameMaster",
    // Renames a scratch master this probe creates first.
    build: async ({ page }) => {
      const made = await tryMutate(page, {
        op: "createMaster",
        args: { master: "uProbeRename", widthPt: 300, heightPt: 400 },
      });
      return made.ok
        ? {
            op: "renameMaster",
            args: { master: "uProbeRename", name: "Renamed" },
          }
        : null;
    },
    setupUndo: 1, // the scratch master
  },
  {
    op: "deleteMaster",
    // Refused while any page applies the master, so the probe deletes a
    // scratch master no page uses; undo restores it exactly.
    build: async ({ page }) => {
      const made = await tryMutate(page, {
        op: "createMaster",
        args: { master: "uProbeDelete", widthPt: 300, heightPt: 400 },
      });
      return made.ok
        ? { op: "deleteMaster", args: { master: "uProbeDelete" } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "onMaster",
    // Wraps an ordinary mutation so it lands on a master's spread (the
    // master stands in as the document's only spread for the inner
    // apply). Page/spread-list ops are refused inside it. The probe adds
    // a guide to a scratch master — addressable by the master's own id,
    // unlike an item insert, which would need the master page's id.
    build: async ({ page }) => {
      const made = await tryMutate(page, {
        op: "createMaster",
        args: { master: "uProbeOn", widthPt: 300, heightPt: 400 },
      });
      return made.ok
        ? {
            op: "onMaster",
            args: {
              master: "uProbeOn",
              mutation: {
                op: "insertGuide",
                args: {
                  spreadId: "uProbeOn",
                  orientation: "vertical",
                  position: 60,
                },
              },
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  // ── protocol 71 (core v0.71 — the object model, ADR 131/132): one
  //    address grammar and a typed Set, plus authored text variables.
  //    Shapes from canvas-wasm 0.71.1's generated .d.ts; a text
  //    variable's id is `dTextVariablen<name>` (core's own tests). ──────
  {
    op: "set",
    // ADR 132's typed Set: an address, a schema path and a wire Value;
    // the editor's object-model fields write through it.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "set",
            args: {
              address: `storyRange:${fx.firstStory.selfId}@0..1`,
              path: "paragraphSpaceBefore",
              value: { type: "length", value: 6 },
            },
          }
        : null,
  },
  {
    op: "clearProperty",
    // Protocol 91 (engine ADR 1389): removes a local value, returning the
    // range to what its style gives; the bar and inspector reset it.
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "clearProperty",
            args: {
              address: `storyRange:${fx.firstStory.selfId}@0..1`,
              path: "paragraphSpaceBefore",
            },
          }
        : null,
  },
  {
    op: "setTextDefaults",
    // Protocol 91 (engine ADR 1389): what the next new story is set in.
    build: async () => ({
      op: "setTextDefaults",
      args: { pointSize: 11 },
    }),
  },
  {
    op: "createTextVariable",
    // A custom text variable (the Text Variables panel's New…).
    build: async () => ({
      op: "createTextVariable",
      args: { name: "ProbeCreate", contents: "9.99" },
    }),
  },
  {
    op: "deleteTextVariable",
    // Deletes a scratch variable this probe creates first.
    build: async ({ page }) => {
      const made = await tryMutate(page, {
        op: "createTextVariable",
        args: { name: "ProbeDelete", contents: "x" },
      });
      return made.ok
        ? {
            op: "deleteTextVariable",
            args: { variableId: "dTextVariablenProbeDelete" },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "insertSection",
    build: async ({ fx }) => ({
      op: "insertSection",
      args: { atPage: fx.pages[0].pageId, prefix: "A-", startAt: 1 },
    }),
  },
  {
    op: "editSection",
    build: async ({ page, fx }) => {
      const made = await tryMutate(page, {
        op: "insertSection",
        args: { atPage: fx.pages[0].pageId, prefix: "B-", startAt: 5 },
      });
      if (!made.ok) return null;
      const sectionId = await lastCollectionId(page, "sections");
      return sectionId
        ? { op: "editSection", args: { sectionId, prefix: "C-" } }
        : null;
    },
    setupUndo: 1, // the scratch section
  },
  {
    op: "deleteSection",
    build: async ({ page, fx }) => {
      const made = await tryMutate(page, {
        op: "insertSection",
        args: { atPage: fx.pages[0].pageId, prefix: "D-", startAt: 9 },
      });
      if (!made.ok) return null;
      const sectionId = await lastCollectionId(page, "sections");
      return sectionId ? { op: "deleteSection", args: { sectionId } } : null;
    },
    setupUndo: 1,
  },
  // ── the v62 re-capture: the 19 element-addressed doors the table
  //    had never heard of (the 94→117 drift). Args come from the
  //    generated .d.ts + the real consumers: core's wire tests
  //    (opacity_mask_and_text_path / planar_regions / reorder /
  //    place_image / render_effect_sweep / batch_composition) and the
  //    plugin-draw builders (join-average / pathfinder-region). ──────
  {
    op: "closePath",
    // Closes an OPEN subpath — a closed scratch quad has nothing to
    // close, so the scratch path is inserted `open: true`.
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId, 0, 0, true);
      return t
        ? { op: "closePath", args: { elementId: t, subpath: null } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "joinPaths",
    // Welds `otherId` INTO `elementId` — both must be OPEN paths.
    build: async ({ page, fx }) => {
      const a = await newPath(page, fx.pages[0].pageId, 0, 0, true);
      const b = await newPath(page, fx.pages[0].pageId, 150, 0, true);
      return a && b
        ? { op: "joinPaths", args: { elementId: a, otherId: b } }
        : null;
    },
    setupUndo: 2,
  },
  // A path cut into pieces given in its own space: it keeps the first, and
  // each other piece is a complete copy right above it (engine ADR 1506).
  {
    op: "splitPath",
    build: async ({ page, fx }) => {
      const t = await newPath(page, fx.pages[0].pageId);
      const at = (x: number, y: number) => ({
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
      });
      const quad = (x: number) => ({
        anchors: [at(x, 0), at(x + 20, 0), at(x + 20, 40), at(x, 40)],
      });
      return t
        ? {
            op: "splitPath",
            args: { elementId: t, pieces: [quad(0), quad(20)] },
          }
        : null;
    },
    setupUndo: 1,
  },
  // The six planar region verbs (v57, B-22) all take `elementIds`
  // top-to-bottom over the SAME overlapping scratch pair; each is one
  // wire op and one undo step (planar_regions_wire.rs pins this).
  ...(
    [
      "pathfinderDivide",
      "pathfinderTrim",
      "pathfinderMerge",
      "pathfinderCrop",
      "pathfinderOutline",
      "pathfinderMinusBack",
    ] as const
  ).map((op): Probe => ({
    op,
    build: async ({ page, fx }) => {
      const a = await newPath(page, fx.pages[0].pageId);
      const b = await newPath(page, fx.pages[0].pageId, 50, 50);
      return a && b ? { op, args: { elementIds: [b, a] } } : null;
    },
    setupUndo: 2,
  })),
  {
    op: "pathfinderFaces",
    // The shape-builder verb: unite/delete NAMED faces of the planar
    // arrangement. Face ids are engine-minted (`0-1#0` = the overlap
    // of inputs 0 and 1) — read them back through the
    // requestPlanarRegions door rather than guessing the format.
    build: async ({ page, fx }) => {
      const a = await newPath(page, fx.pages[0].pageId);
      const b = await newPath(page, fx.pages[0].pageId, 50, 50);
      if (!a || !b) return null;
      const faceId = await page.evaluate(
        async ({ a, b }) => {
          const c = (
            globalThis as unknown as {
              __canvas: {
                client: {
                  send: (m: unknown) => Promise<{
                    kind: string;
                    payload?: {
                      result?: {
                        found: boolean;
                        faces: Array<{ id: string }>;
                      };
                    };
                  }>;
                };
              };
            }
          ).__canvas;
          const reply = await c.client.send({
            kind: "requestPlanarRegions",
            payload: { elementIds: [a, b], point: null },
          });
          const res = reply.payload?.result;
          return res?.found && res.faces.length > 0 ? res.faces[0].id : null;
        },
        { a, b },
      );
      return faceId
        ? {
            op: "pathfinderFaces",
            args: { elementIds: [a, b], faces: [faceId], mode: "keep" },
          }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "pasteInto",
    // Nests `childId` inside `containerId` (the container clips) —
    // the child deliberately sticks out, as in render_effect_sweep.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [100, 100, 300, 300],
        [150, 150, 400, 400],
      ]);
      return ids
        ? { op: "pasteInto", args: { containerId: ids[0], childId: ids[1] } }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "releaseFrom",
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [100, 100, 300, 300],
        [150, 150, 400, 400],
      ]);
      if (!ids) return null;
      const nested = await tryMutate(page, {
        op: "pasteInto",
        args: { containerId: ids[0], childId: ids[1] },
      });
      return nested.ok
        ? { op: "releaseFrom", args: { childId: ids[1] } }
        : null;
    },
    setupUndo: 3, // two inserts + the pasteInto
  },
  {
    op: "applyOpacityMask",
    // C-28 (v58): `maskId` leaves the z-table and masks `targetId`.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 90, 90],
        [50, 50, 140, 140],
      ]);
      return ids
        ? {
            op: "applyOpacityMask",
            args: {
              targetId: ids[0],
              maskId: ids[1],
              maskType: "alpha",
              invert: false,
            },
          }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "releaseOpacityMask",
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 90, 90],
        [50, 50, 140, 140],
      ]);
      if (!ids) return null;
      const masked = await tryMutate(page, {
        op: "applyOpacityMask",
        args: {
          targetId: ids[0],
          maskId: ids[1],
          maskType: "alpha",
          invert: false,
        },
      });
      return masked.ok
        ? { op: "releaseOpacityMask", args: { targetId: ids[0] } }
        : null;
    },
    setupUndo: 3, // two inserts + the applyOpacityMask
  },
  {
    op: "attachTextToPath",
    // C-29 (v58): links a story to a path host. The engine REQUIRES a
    // story flowing into NO frame ("a story belongs to exactly one
    // flow"), so the fixture's framed stories are unattachable —
    // newFramelessStory mints one (insertTextFrame + deleteFrame).
    build: async ({ page, fx }) => {
      const storyId = await newFramelessStory(page, fx.pages[0].pageId);
      if (!storyId) return null;
      const t = await newPath(page, fx.pages[0].pageId);
      return t
        ? {
            op: "attachTextToPath",
            args: {
              elementId: t,
              storyId,
              pathTypeAlignment: "CenterPathType",
              flipPathEffect: null,
              startBracket: null,
              endBracket: null,
            },
          }
        : null;
    },
    setupUndo: 3, // insertTextFrame + deleteFrame + the scratch path
  },
  {
    op: "detachTextFromPath",
    build: async ({ page, fx }) => {
      const storyId = await newFramelessStory(page, fx.pages[0].pageId);
      if (!storyId) return null;
      const t = await newPath(page, fx.pages[0].pageId);
      if (!t) return null;
      const attached = await tryMutate(page, {
        op: "attachTextToPath",
        args: {
          elementId: t,
          storyId,
          pathTypeAlignment: null,
          flipPathEffect: null,
          startBracket: null,
          endBracket: null,
        },
      });
      return attached.ok
        ? { op: "detachTextFromPath", args: { elementId: t } }
        : null;
    },
    setupUndo: 4, // frameless-story pair + the path + the attach
  },
  {
    op: "reorderElement",
    // Reorder the BACKMOST of two scratch frames to the front — a real
    // move (the second insert is already frontmost, so reordering IT
    // would probe the no-op lane instead).
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 60, 60],
        [70, 70, 120, 120],
      ]);
      return ids
        ? { op: "reorderElement", args: { elementId: ids[0], to: "front" } }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "placeImage",
    // v43 (D-14): `elementId` is the BARE self id (not an ElementId
    // object). An unreachable uri still APPLIES — the op records the
    // link; resolving it is the asset provider's job.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      return ids
        ? {
            op: "placeImage",
            args: {
              elementId: ids[0].id,
              uri: "file:///unreachable/probe.png",
              fit: "FillProportionally",
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "replaceImageBytes",
    // v50 (C-1 Stage B): bare self id + decoded-on-apply PNG bytes.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      return ids
        ? {
            op: "replaceImageBytes",
            args: { elementId: ids[0].id, bytes: PNG_1X1 },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "relinkImage",
    // v81 (engine ADR 1308): a placed picture's frame takes a new link
    // source, with the picked file's bytes embedded. Probed as Relink is
    // used: on a frame that already holds a placed picture.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      return ids
        ? after(
            page,
            {
              op: "placeImage",
              args: {
                elementId: ids[0].id,
                uri: "file:///unreachable/probe.png",
                fit: "FillProportionally",
              },
            },
            {
              op: "relinkImage",
              args: {
                elementId: ids[0].id,
                uri: "file:///probe-relinked.png",
                bytes: PNG_1X1,
              },
            },
          )
        : null;
    },
    setupUndo: 2, // the frame + the placed picture
  },
  {
    op: "removePicture",
    // v93 (engine ADR 1397): the picture taken out of its frame, the
    // frame kept. Probed on a frame given a picture's bytes.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      return ids
        ? after(
            page,
            {
              op: "replaceImageBytes",
              args: { elementId: ids[0].id, bytes: PNG_1X1 },
            },
            { op: "removePicture", args: { elementId: ids[0].id } },
          )
        : null;
    },
    setupUndo: 2, // the frame + its picture
  },
  {
    op: "fitFrame",
    // v93 (engine ADR 1397): the engine's fitting as a mutation, on a
    // frame given a picture's bytes.
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      return ids
        ? after(
            page,
            {
              op: "replaceImageBytes",
              args: { elementId: ids[0].id, bytes: PNG_1X1 },
            },
            {
              op: "fitFrame",
              args: { elementId: ids[0].id, fit: "Proportionally" },
            },
          )
        : null;
    },
    setupUndo: 2, // the frame + its picture
  },
  {
    op: "bindCreated",
    // Only meaningful INSIDE a batch: it names the batch's most recent
    // createdId so later children can address it as `$h:<handle>` (the
    // resolver replaces the WHOLE address — the declared kind on the
    // handle ref never has to predict the minted kind). Probed as the
    // full sentence: insert → bind → write through the handle. The
    // batch is ONE undo step (C-14 atomicity).
    build: async ({ fx }) => ({
      op: "batch",
      args: {
        ops: [
          {
            op: "insertFrame",
            args: { pageId: fx.pages[0].pageId, bounds: [10, 10, 80, 80] },
          },
          { op: "bindCreated", args: { handle: "probe" } },
          {
            op: "setElementProperty",
            args: {
              elementId: { kind: "rectangle", id: "$h:probe" },
              path: "frameOpacity",
              value: { type: "length", value: 60 },
            },
          },
        ],
      },
    }),
  },
];

/** Three scratch frames, one step each: what an operation on a set of page
 *  items is probed with. */
const threeFrames = (page: Page, pageId: string) =>
  newFrames(page, pageId, [
    [10, 10, 40, 40],
    [60, 30, 90, 80],
    [100, 120, 140, 160],
  ]);

/** An operation on the three scratch frames. */
const onItems = (
  op: string,
  args: (items: Array<{ kind: string; id: string }>) => unknown,
): Probe => ({
  op,
  build: async ({ page, fx }) => {
    const items = await threeFrames(page, fx.pages[0].pageId);
    return items ? { op, args: args(items) } : null;
  },
  setupUndo: 3,
});

/** The composite operations (engine ADRs 1528 to 1531 and 1533), on the
 *  `geometry` fixture. */
const COMPOSITE_PROBES: Probe[] = [
  onItems("alignItems", (items) => ({ items, align: "right", to: "margins" })),
  onItems("transformItems", (items) => ({
    items,
    change: { rotate: 30, translate: [4, -6] },
    about: "CenterAnchor",
  })),
  onItems("resizeItems", (items) => ({ items, width: 50 })),
  onItems("arrangeItems", (items) => ({
    items: items.slice(0, 1),
    to: "front",
  })),
  onItems("deleteItems", (items) => ({ items })),
  onItems("makeClippingMask", (items) => ({ items })),
  {
    op: "releaseClippingMask",
    build: async ({ page, fx }) => {
      const items = await threeFrames(page, fx.pages[0].pageId);
      if (!items) return null;
      const made = await tryMutate(page, {
        op: "makeClippingMask",
        args: { items },
      });
      return made.ok
        ? { op: "releaseClippingMask", args: { items: items.slice(0, 1) } }
        : null;
    },
    setupUndo: 4,
  },
  {
    // The three frames kept in line: the repair moves two of them.
    op: "repairConstraint",
    build: async ({ page, fx }) => {
      const members = await threeFrames(page, fx.pages[0].pageId);
      if (!members) return null;
      const kept = await tryMutate(page, {
        op: "setDocumentMetadata",
        args: {
          key: "x-paged:constraints",
          value: JSON.stringify({
            v: 1,
            data: {
              constraints: [
                { id: "row", kind: "align", members, params: { edge: "top" } },
              ],
            },
          }),
        },
      });
      return kept.ok
        ? { op: "repairConstraint", args: { constraintId: "row" } }
        : null;
    },
    setupUndo: 4,
  },
  {
    op: "makeAlternates",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      const items = await threeFrames(page, fx.pages[0].pageId);
      return items
        ? { op: "makeAlternates", args: { items, field: "cover" } }
        : null;
    },
    setupUndo: 3,
  },
  {
    op: "insertPolygon",
    build: async ({ fx }) => ({
      op: "insertPolygon",
      args: {
        pageId: fx.pages[0].pageId,
        bounds: [20, 20, 100, 100],
        sides: 5,
        starInset: 40,
      },
    }),
  },
  {
    op: "insertBarcode",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      return {
        op: "insertBarcode",
        args: {
          pageId: fx.pages[0].pageId,
          symbology: "ean13",
          data: "4006381333931",
          center: [100, 100],
        },
      };
    },
  },
  {
    op: "editAnchors",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      return item
        ? {
            op: "editAnchors",
            args: { item, anchors: [0, 2], edit: { move: [6, -4] } },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "cutPathAt",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const item = await newPath(page, pageId);
      return item
        ? {
            op: "cutPathAt",
            args: { item, point: [70, 21], page: pageId, tolerance: 2 },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "reversePath",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      return item ? { op: "reversePath", args: { items: [item] } } : null;
    },
    setupUndo: 1,
  },
  {
    op: "averageEndpoints",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId, 0, 0, true);
      return item ? { op: "averageEndpoints", args: { items: [item] } } : null;
    },
    setupUndo: 1,
  },
  {
    op: "makeCompoundPath",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      return items ? { op: "makeCompoundPath", args: { items } } : null;
    },
    setupUndo: 2,
  },
  {
    op: "releaseCompoundPath",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      if (!items) return null;
      const made = await tryMutate(page, {
        op: "makeCompoundPath",
        args: { items },
      });
      return made.ok
        ? { op: "releaseCompoundPath", args: { items: items.slice(0, 1) } }
        : null;
    },
    setupUndo: 3,
  },
  {
    op: "convertToPath",
    build: async ({ page, fx }) => {
      const items = await threeFrames(page, fx.pages[0].pageId);
      return items
        ? { op: "convertToPath", args: { items: items.slice(0, 1) } }
        : null;
    },
    setupUndo: 3,
  },
  {
    op: "createOutlines",
    build: async ({ fx }) => {
      const frame = fx.frames.find((f) => f.ref.kind === "textFrame");
      return frame
        ? { op: "createOutlines", args: { items: [frame.ref] } }
        : null;
    },
  },
  {
    op: "cutPathsAlong",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const item = await newPath(page, pageId);
      return item
        ? {
            op: "cutPathsAlong",
            args: { page: pageId, line: ACROSS, items: [item] },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "erasePathsAlong",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const item = await newPath(page, pageId);
      return item
        ? {
            op: "erasePathsAlong",
            args: { page: pageId, line: ACROSS, width: 6, items: [item] },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    // The open square's two ends are 100 pt apart.
    op: "joinPathsAlong",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const item = await newPath(page, pageId, 0, 0, true);
      return item
        ? {
            op: "joinPathsAlong",
            args: {
              page: pageId,
              line: [
                [20, 20],
                [20, 120],
              ],
              tolerance: 4,
              items: [item],
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "buildShapes",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      return items
        ? {
            op: "buildShapes",
            args: { items, line: ACROSS, regions: [], remove: false },
          }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "reshapePath",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      return item
        ? { op: "reshapePath", args: { item, point: [20, 20], to: [30, 30] } }
        : null;
    },
    setupUndo: 1,
  },
  ...(["makeRepeat", "makePattern"] as const).map((op) => ({
    op,
    build: async ({ page, fx }: Ctx) => {
      const item = await newPath(page, fx.pages[0].pageId);
      return item ? { op, args: { items: [item] } } : null;
    },
    setupUndo: 1,
  })),
  {
    op: "savePatternSwatch",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const args = { items: [item] };
      const made = await tryMutate(page, { op: "makePattern", args });
      return made.ok
        ? { op: "savePatternSwatch", args: { recipe: "pat-1" } }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "makeBlend",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      return items ? { op: "makeBlend", args: { items } } : null;
    },
    setupUndo: 2,
  },
  {
    op: "putObjectsOnPath",
    build: async ({ page, fx }) => {
      const pair = await twoPaths(page, fx.pages[0].pageId);
      if (!pair) return null;
      const [item, path] = pair;
      return {
        op: "putObjectsOnPath",
        args: { items: [item], path, settings: { fitToArtboard: false } },
      };
    },
    setupUndo: 2,
  },
  {
    op: "updateRecipe",
    build: async ({ page, fx }) => {
      const recipe = await newRepeat(page, fx.pages[0].pageId);
      const repeat = { kind: "grid", columns: 2, rows: 1 };
      return recipe ? { op: "updateRecipe", args: { recipe, repeat } } : null;
    },
    setupUndo: 2,
  },
  {
    op: "updateRecipes",
    build: async ({ page, fx }) => {
      const recipe = await newRepeat(page, fx.pages[0].pageId);
      return recipe
        ? { op: "updateRecipes", args: { recipes: [recipe] } }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "releaseRecipe",
    build: async ({ page, fx }) => {
      const recipe = await newRepeat(page, fx.pages[0].pageId);
      return recipe ? { op: "releaseRecipe", args: { recipe } } : null;
    },
    setupUndo: 2,
  },
  {
    op: "makeLivePaint",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      if (!items) return null;
      return { op: "makeLivePaint", args: { items } };
    },
    setupUndo: 2,
  },
  {
    op: "paintLivePaint",
    build: async ({ page, fx }) => {
      const items = await twoPaths(page, fx.pages[0].pageId);
      if (!items) return null;
      const args = { items };
      const made = await tryMutate(page, { op: "makeLivePaint", args });
      if (!made.ok) return null;
      return {
        op: "paintLivePaint",
        args: { recipe: "lp-1", faces: ["0#0", "0-1#0"] },
      };
    },
    setupUndo: 3,
  },
  {
    op: "closeLivePaintGap",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const item = await newPath(page, pageId, 0, 0, true);
      const other = item && (await newPath(page, pageId, 200, 0));
      if (!item || !other) return null;
      const settings = { gapSize: 100 };
      const args = { items: [item, other], settings };
      const made = await tryMutate(page, { op: "makeLivePaint", args });
      if (!made.ok) return null;
      return { op: "closeLivePaintGap", args: { recipe: "lp-1" } };
    },
    setupUndo: 3,
  },
  {
    op: "makeEnvelope",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return { op: "makeEnvelope", args: { items: [item] } };
    },
    setupUndo: 1,
  },
  {
    op: "expandEnvelope",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const args = { items: [item] };
      const made = await tryMutate(page, { op: "makeEnvelope", args });
      if (!made.ok) return null;
      return { op: "expandEnvelope", args: { items: [item] } };
    },
    setupUndo: 2,
  },
  {
    op: "setPerspectiveGrid",
    build: async ({ fx }) => {
      return {
        op: "setPerspectiveGrid",
        args: { page: fx.pages[0].pageId, kind: 3 },
      };
    },
    undo: 0,
  },
  {
    op: "putOnPerspective",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const args = { page: fx.pages[0].pageId, visible: true };
      const shown = await tryMutate(page, { op: "setPerspectiveGrid", args });
      if (!shown.ok) return null;
      return { op: "putOnPerspective", args: { items: [item] } };
    },
    setupUndo: 1,
  },
  {
    op: "moveOnPerspective",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const args = { page: fx.pages[0].pageId, visible: true };
      const shown = await tryMutate(page, { op: "setPerspectiveGrid", args });
      if (!shown.ok) return null;
      const put = { op: "putOnPerspective", args: { items: [item] } };
      if (!(await tryMutate(page, put)).ok) return null;
      return {
        op: "moveOnPerspective",
        args: { items: [item], from: [200, 200], to: [220, 230] },
      };
    },
    setupUndo: 2,
  },
  {
    op: "drawOnPerspective",
    build: async ({ page, fx }) => {
      const args = { page: fx.pages[0].pageId, visible: true };
      const shown = await tryMutate(page, { op: "setPerspectiveGrid", args });
      if (!shown.ok) return null;
      return {
        op: "drawOnPerspective",
        args: {
          page: fx.pages[0].pageId,
          shape: "ellipse",
          from: [100, 300],
          to: [180, 380],
        },
      };
    },
  },
  {
    op: "releaseFromPerspective",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const args = { page: fx.pages[0].pageId, visible: true };
      const shown = await tryMutate(page, { op: "setPerspectiveGrid", args });
      if (!shown.ok) return null;
      const put = { op: "putOnPerspective", args: { items: [item] } };
      if (!(await tryMutate(page, put)).ok) return null;
      return { op: "releaseFromPerspective", args: { items: [item] } };
    },
    setupUndo: 2,
  },
  {
    op: "insertArc",
    build: async ({ fx }) => {
      return {
        op: "insertArc",
        args: { page: fx.pages[0].pageId, center: [150, 300], radii: [40, 30] },
      };
    },
  },
  {
    op: "insertSpiral",
    build: async ({ fx }) => {
      return {
        op: "insertSpiral",
        args: { page: fx.pages[0].pageId, center: [150, 300], radius: 40 },
      };
    },
  },
  {
    op: "insertRectGrid",
    build: async ({ fx }) => {
      return {
        op: "insertRectGrid",
        args: { page: fx.pages[0].pageId, bounds: [300, 100, 360, 180] },
      };
    },
  },
  {
    op: "insertPolarGrid",
    build: async ({ fx }) => {
      return {
        op: "insertPolarGrid",
        args: { page: fx.pages[0].pageId, center: [150, 300], radius: 40 },
      };
    },
  },
  {
    op: "insertFlare",
    build: async ({ fx }) => {
      return {
        op: "insertFlare",
        args: { page: fx.pages[0].pageId, center: [150, 300], end: [250, 350] },
      };
    },
  },
  {
    op: "paintStroke",
    build: async ({ fx }) => {
      return {
        op: "paintStroke",
        args: {
          page: fx.pages[0].pageId,
          anchors: [
            { anchor: [100, 300], left: [100, 300], right: [100, 300] },
            { anchor: [200, 330], left: [200, 330], right: [200, 330] },
          ],
        },
      };
    },
  },
  {
    op: "eraseStroke",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "eraseStroke",
        args: {
          page: fx.pages[0].pageId,
          anchors: [
            { anchor: [10, 70], left: [10, 70], right: [10, 70] },
            { anchor: [130, 70], left: [130, 70], right: [130, 70] },
          ],
          items: [item],
        },
      };
    },
    setupUndo: 1,
  },
  {
    op: "liquifyPaths",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "liquifyPaths",
        args: {
          page: fx.pages[0].pageId,
          kind: "warp",
          line: [
            [30, 30],
            [45, 40],
            [60, 50],
          ],
          items: [item],
        },
      };
    },
    setupUndo: 1,
  },
  {
    op: "puppetWarp",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "puppetWarp",
        args: {
          items: [item],
          pins: [{ at: [100, 200] }, { at: [180, 260], to: [200, 280] }],
        },
      };
    },
    setupUndo: 1,
  },
  {
    op: "replaceSymbol",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      if (!(await scratchSymbol(page, pageId))) return null;
      const placed = await scratchInstance(page, pageId);
      const value = { type: "transform", value: [2, 0, 0, 2, 300, 300] };
      const args = { elementId: placed, path: "frameTransform", value };
      const turned = await tryMutate(page, { op: "setElementProperty", args });
      if (!turned.ok) return null;
      return {
        op: "replaceSymbol",
        args: { items: [placed], resetTransform: true },
      };
    },
    setupUndo: 4,
  },
  {
    op: "spraySymbol",
    build: async ({ page, fx }) => {
      if (!(await scratchSymbol(page, fx.pages[0].pageId))) return null;
      return {
        op: "spraySymbol",
        args: {
          page: fx.pages[0].pageId,
          symbol: "Symbol/probe",
          line: [[200, 200]],
        },
      };
    },
    setupUndo: 2,
  },
  {
    op: "brushSymbols",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      if (!(await scratchSymbol(page, pageId))) return null;
      if (!(await scratchInstance(page, pageId))) return null;
      return {
        op: "brushSymbols",
        args: {
          page: pageId,
          brush: "size",
          line: [[200, 200]],
          diameter: 2000,
        },
      };
    },
    setupUndo: 3,
  },
  {
    op: "recolorArtwork",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "recolorArtwork",
        args: { items: [item], settings: { base: "#00a040", neutrals: true } },
      };
    },
    setupUndo: 1,
  },
  {
    op: "replaceWithPicture",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "replaceWithPicture",
        args: {
          page: fx.pages[0].pageId,
          items: [item],
          bounds: [100, 100, 200, 200],
          uri: PIXEL,
        },
      };
    },
    setupUndo: 1,
  },
  {
    op: "saveGraphicStyle",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "saveGraphicStyle",
        args: { from: item, name: "Look", items: [item] },
      };
    },
    setupUndo: 1,
  },
  {
    op: "applyGraphicStyle",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = { op: "saveGraphicStyle", args: { from: item } };
      if (!(await tryMutate(page, save)).ok) return null;
      return {
        op: "applyGraphicStyle",
        args: { style: "gs-1", items: [item] },
      };
    },
    setupUndo: 2,
  },
  {
    op: "redefineGraphicStyle",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = { op: "saveGraphicStyle", args: { from: item } };
      if (!(await tryMutate(page, save)).ok) return null;
      return {
        op: "redefineGraphicStyle",
        args: { style: "gs-1", from: item },
      };
    },
    setupUndo: 2,
  },
  {
    op: "breakGraphicStyleLink",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = {
        op: "saveGraphicStyle",
        args: { from: item, items: [item] },
      };
      if (!(await tryMutate(page, save)).ok) return null;
      return { op: "breakGraphicStyleLink", args: { items: [item] } };
    },
    setupUndo: 2,
  },
  {
    op: "renameGraphicStyle",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = { op: "saveGraphicStyle", args: { from: item } };
      if (!(await tryMutate(page, save)).ok) return null;
      return {
        op: "renameGraphicStyle",
        args: { style: "gs-1", name: "Other" },
      };
    },
    setupUndo: 2,
  },
  {
    op: "deleteGraphicStyle",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = { op: "saveGraphicStyle", args: { from: item } };
      if (!(await tryMutate(page, save)).ok) return null;
      return { op: "deleteGraphicStyle", args: { style: "gs-1" } };
    },
    setupUndo: 2,
  },
  {
    op: "mergeGraphicStyles",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const save = { op: "saveGraphicStyle", args: { from: item } };
      if (!(await tryMutate(page, save)).ok) return null;
      return { op: "mergeGraphicStyles", args: { styles: ["gs-1", "gs-1"] } };
    },
    setupUndo: 2,
  },
  {
    op: "importGraphicStyles",
    build: async () => {
      return { op: "importGraphicStyles", args: { json: STYLE_FILE } };
    },
  },
  {
    op: "setAppearance",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "setAppearance",
        args: {
          items: [item],
          fills: [
            { color: "Color/Black" },
            { color: "Color/Paper", opacity: 50 },
          ],
        },
      };
    },
    setupUndo: 1,
  },
  {
    op: "convertAppearances",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      const older = {
        op: "setPluginMetadata",
        args: {
          elementId: item,
          key: "x-paged:media.paged.draw",
          value:
            '{"v":1,"data":{"appearance":{"fills":[{"color":"Color/Black"},{"color":"Color/Paper"}],"strokes":[]}}}',
          caller: "media.paged.draw",
        },
      };
      if (!(await tryMutate(page, older)).ok) return null;
      return { op: "convertAppearances", args: { items: [item] } };
    },
    setupUndo: 2,
  },
  {
    op: "traceImage",
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      if (!ids) return null;
      const [item] = ids;
      const place = {
        op: "placeImage",
        args: { elementId: item!.id, uri: INK_PNG },
      };
      if (!(await tryMutate(page, place)).ok) return null;
      return {
        op: "traceImage",
        args: { item, settings: { preset: "blackAndWhiteLogo" } },
      };
    },
    setupUndo: 2,
  },
  {
    op: "setTraceLive",
    build: async ({ page, fx }) => {
      const ids = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 120, 120],
      ]);
      if (!ids) return null;
      const [item] = ids;
      const place = {
        op: "placeImage",
        args: { elementId: item!.id, uri: INK_PNG },
      };
      if (!(await tryMutate(page, place)).ok) return null;
      const trace = {
        op: "traceImage",
        args: { item, settings: { preset: "blackAndWhiteLogo" } },
      };
      if (!(await tryMutate(page, trace)).ok) return null;
      return { op: "setTraceLive", args: { item, live: true } };
    },
    setupUndo: 3,
  },
  {
    op: "convertSymbols",
    build: async ({ page }) => {
      const older = OLDER_SYMBOLS;
      if (!(await tryMutate(page, older)).ok) return null;
      return { op: "convertSymbols", args: {} };
    },
    setupUndo: 1,
  },
  {
    op: "applyBrush",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return { op: "applyBrush", args: { items: [item], brush: "confetti" } };
    },
    setupUndo: 1,
  },
  {
    op: "removeBrush",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;

      const brush = {
        op: "applyBrush",
        args: { items: [item], brush: "dots" },
      };
      if (!(await tryMutate(page, brush)).ok) return null;
      return { op: "removeBrush", args: { items: [item] } };
    },
    setupUndo: 2,
  },
  {
    op: "applyWidthProfile",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "applyWidthProfile",
        args: { items: [item], profile: "lens" },
      };
    },
    setupUndo: 1,
  },
  {
    op: "saveBrush",
    build: async ({ page, fx }) => {
      const item = await newPath(page, fx.pages[0].pageId);
      if (!item) return null;
      return {
        op: "saveBrush",
        args: { from: item, type: "scatter", name: "Leaf" },
      };
    },
    setupUndo: 1,
  },
  {
    op: "createGuides",
    build: async ({ fx }) => ({
      op: "createGuides",
      args: {
        page: fx.pages[0].pageId,
        rows: 2,
        rowGutter: 0,
        columns: 3,
        columnGutter: 12,
        fit: "page",
      },
    }),
  },
  {
    op: "resizeArtboard",
    build: async ({ fx }) => ({
      op: "resizeArtboard",
      args: { page: fx.pages[0].pageId, rect: [0, 0, 300, 400] },
    }),
  },
  {
    op: "nameArtboard",
    build: async ({ fx }) => ({
      op: "nameArtboard",
      args: { page: fx.pages[0].pageId, name: "Cover" },
    }),
  },
  {
    op: "addArtboard",
    build: async ({ fx }) => ({
      op: "addArtboard",
      args: { after: fx.pages[0].pageId, size: [300, 200], name: "Back" },
    }),
  },
  {
    op: "orderArtboard",
    build: async ({ fx }) =>
      fx.pageCount > 1
        ? {
            op: "orderArtboard",
            args: { page: fx.pages[fx.pageCount - 1].pageId, after: null },
          }
        : null,
  },
  {
    // A scratch page of another size, so there is something to arrange.
    op: "arrangeArtboards",
    build: async ({ page, fx }) => {
      const made = await tryMutate(page, {
        op: "insertPage",
        args: {
          afterPageId: fx.pages[fx.pages.length - 1]!.pageId,
          masterId: null,
        },
      });
      return made.ok
        ? { op: "arrangeArtboards", args: { columns: 1, spacing: 24 } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "replaceMaster",
    build: async ({ page, fx }) => {
      for (const setup of [
        {
          op: "createMaster",
          args: { master: "uProbeOld", widthPt: 300, heightPt: 400 },
        },
        {
          op: "createMaster",
          args: { master: "uProbeNew", widthPt: 300, heightPt: 400 },
        },
        {
          op: "applyMasterToPage",
          args: { page: fx.pages[0].pageId, master: "uProbeOld" },
        },
      ])
        if (!(await tryMutate(page, setup)).ok) return null;
      return {
        op: "replaceMaster",
        args: { master: "uProbeOld", with: "uProbeNew", delete: true },
      };
    },
    setupUndo: 3,
  },
  {
    op: "moveSwatchesToGroup",
    build: async ({ page }) => {
      const swatch = await newSwatch(page);
      return swatch
        ? {
            op: "moveSwatchesToGroup",
            args: { swatches: [swatch], newGroup: "Probe" },
          }
        : null;
    },
    setupUndo: 1,
  },
];

/** The first five characters of the fixture's first story, larger than
 *  their style: what the style operations read. */
async function largerStart(
  page: Page,
  fx: LoadedFixture,
): Promise<string | null> {
  const story = fx.firstStory;
  if (!story) return null;
  const address = `storyRange:${story.selfId}@0..5`;
  const set = await tryMutate(page, {
    op: "set",
    args: {
      address,
      path: "characterFontSize",
      value: { type: "length", value: 33 },
    },
  });
  return set.ok ? address : null;
}

/** The composite operations on text (engine ADRs 1529 and 1530), on the
 *  `text` fixture. */
const COMPOSITE_TEXT_PROBES: Probe[] = [
  {
    op: "formatText",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "formatText",
            args: {
              storyId: fx.firstStory.selfId,
              start: 0,
              end: 3,
              writes: [
                {
                  path: "characterFontSize",
                  value: { type: "length", value: 17 },
                },
              ],
            },
          }
        : null,
  },
  {
    op: "clearOverrides",
    build: async ({ page, fx }) => {
      const address = await largerStart(page, fx);
      return address ? { op: "clearOverrides", args: { address } } : null;
    },
    setupUndo: 1,
  },
  {
    op: "createParagraphStyleFrom",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      const text = await largerStart(page, fx);
      return text
        ? {
            op: "createParagraphStyleFrom",
            args: { text, name: "Taken", apply: true },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "redefineStyle",
    build: async ({ page, fx }) => {
      const made = await tryMutate(page, {
        op: "createParagraphStyle",
        args: { selfId: "ParagraphStyle/probeLead", name: "Lead" },
      });
      const text = made.ok ? await largerStart(page, fx) : null;
      return text
        ? {
            op: "redefineStyle",
            args: { text, style: "style:paragraph/ParagraphStyle/probeLead" },
          }
        : null;
    },
    setupUndo: 2,
  },
  {
    op: "setTemplateField",
    build: async ({ page, fx }) => {
      await asAuthor(page);
      const frame = fx.frames[0];
      return frame
        ? {
            op: "setTemplateField",
            args: {
              item: frame.ref,
              policy: {
                field: { name: "greeting", kind: "text", label: "Greeting" },
              },
            },
          }
        : null;
    },
  },
];

// ── probes on the `tables` fixture (v30 table ops) ──────────────
// Each addresses the FIRST table cell (resolved via a hit-test sweep
// in the test body and passed through `ctx.fx`'s page geometry). The
// six ops target the cell's story + table id + row/col index; insert/
// delete are reversible (one undo). Row height / column width set an
// absolute value (reversible). The cell is resolved once and stashed
// ── probes on the `conditions` fixture (conditional text, v28) ─────
// The `text` fixture carries no conditions, so these two ops classified
// "unsupported" for want of something to address, not because the engine
// refused them. The generated `conditions` fixture has both conditions and
// a condition set.
const CONDITION_PROBES: Probe[] = [
  {
    op: "setConditionVisible",
    build: async ({ page }) => {
      const condition = await lastCollectionId(page, "conditions");
      return condition
        ? { op: "setConditionVisible", args: { condition, visible: false } }
        : null;
    },
  },
  {
    op: "activateConditionSet",
    build: async ({ page }) => {
      const set = await lastCollectionId(page, "conditionSets");
      return set ? { op: "activateConditionSet", args: { set } } : null;
    },
  },
];

// on a module-level ref the build()s read.
let TABLE_CELL: {
  storyId: string;
  tableId: string;
  row: number;
  col: number;
} | null = null;

const TABLE_PROBES: Probe[] = [
  // ── composite edits of a table (engine ADR 1529) ──
  {
    op: "mergeCells",
    build: async () =>
      TABLE_CELL
        ? {
            op: "mergeCells",
            args: {
              tableId: TABLE_CELL.tableId,
              row: 0,
              col: 0,
              rows: 1,
              columns: 2,
              keep: "first",
            },
          }
        : null,
  },
  {
    op: "distributeColumns",
    build: async ({ page }) => {
      if (!TABLE_CELL) return null;
      const wider = await tryMutate(page, {
        op: "setColumnWidth",
        args: {
          storyId: TABLE_CELL.storyId,
          tableId: TABLE_CELL.tableId,
          col: 0,
          width: 120,
        },
      });
      return wider.ok
        ? { op: "distributeColumns", args: { tableId: TABLE_CELL.tableId } }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "createCellStyleFrom",
    build: async () => {
      if (!TABLE_CELL) return null;
      const cell = `cell:${TABLE_CELL.tableId}/0,0`;
      return {
        op: "createCellStyleFrom",
        args: { cell, name: "Head", applyTo: [cell] },
      };
    },
  },
  {
    op: "setRowHeight",
    build: async () =>
      TABLE_CELL
        ? {
            op: "setRowHeight",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              row: TABLE_CELL.row,
              height: 36,
            },
          }
        : null,
  },
  {
    op: "setColumnWidth",
    build: async () =>
      TABLE_CELL
        ? {
            op: "setColumnWidth",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              col: TABLE_CELL.col,
              width: 80,
            },
          }
        : null,
  },
  {
    op: "insertTableRow",
    build: async () =>
      TABLE_CELL
        ? {
            op: "insertTableRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              at: TABLE_CELL.row,
            },
          }
        : null,
  },
  {
    op: "deleteTableRow",
    build: async ({ page }) => {
      if (!TABLE_CELL) return null;
      // Insert a scratch row first so the delete is always legal +
      // reversible (deleting the last row would empty the table).
      const made = await tryMutate(page, {
        op: "insertTableRow",
        args: {
          storyId: TABLE_CELL.storyId,
          tableId: TABLE_CELL.tableId,
          at: TABLE_CELL.row,
        },
      });
      return made.ok
        ? {
            op: "deleteTableRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              at: TABLE_CELL.row,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "insertTableColumn",
    build: async () =>
      TABLE_CELL
        ? {
            op: "insertTableColumn",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              at: TABLE_CELL.col,
            },
          }
        : null,
  },
  {
    op: "deleteTableColumn",
    build: async ({ page }) => {
      if (!TABLE_CELL) return null;
      const made = await tryMutate(page, {
        op: "insertTableColumn",
        args: {
          storyId: TABLE_CELL.storyId,
          tableId: TABLE_CELL.tableId,
          at: TABLE_CELL.col,
        },
      });
      return made.ok
        ? {
            op: "deleteTableColumn",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              at: TABLE_CELL.col,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  // ── v35 table ops (header/footer rows + cell span) ──────────────
  // Header/footer ops take only story+table id; span addresses the
  // cell. All reversible by the engine (one undo on success).
  {
    op: "insertHeaderRow",
    build: async () =>
      TABLE_CELL
        ? {
            op: "insertHeaderRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
            },
          }
        : null,
  },
  {
    op: "removeHeaderRow",
    build: async ({ page }) => {
      if (!TABLE_CELL) return null;
      // Add a header row first so the removal is always legal +
      // reversible (no header to remove on a fresh body table).
      const made = await tryMutate(page, {
        op: "insertHeaderRow",
        args: { storyId: TABLE_CELL.storyId, tableId: TABLE_CELL.tableId },
      });
      return made.ok
        ? {
            op: "removeHeaderRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "insertFooterRow",
    build: async () =>
      TABLE_CELL
        ? {
            op: "insertFooterRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
            },
          }
        : null,
  },
  {
    op: "removeFooterRow",
    build: async ({ page }) => {
      if (!TABLE_CELL) return null;
      const made = await tryMutate(page, {
        op: "insertFooterRow",
        args: { storyId: TABLE_CELL.storyId, tableId: TABLE_CELL.tableId },
      });
      return made.ok
        ? {
            op: "removeFooterRow",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "setCellSpan",
    build: async () =>
      TABLE_CELL
        ? {
            op: "setCellSpan",
            args: {
              storyId: TABLE_CELL.storyId,
              tableId: TABLE_CELL.tableId,
              row: TABLE_CELL.row,
              col: TABLE_CELL.col,
              rowSpan: 2,
              columnSpan: 2,
            },
          }
        : null,
  },
];

// ── probes on the `sample` fixture (an InDesign document) ───────
// v73 in core 0.71.13 (ADR 165): Update Table of Contents rewrites a
// TOC story from its TOC style over the current layout, and refuses a
// story that names none. No generated fixture carries one; sample.idml
// does: Story_u28e69 applies "TOCStyle/TOC Style". Wire / script only
// in the editor (no Layout ▸ Update Table of Contents yet).
const SAMPLE_TOC_STORY = "u28e69";
const SAMPLE_PROBES: Probe[] = [
  {
    op: "updateTableOfContents",
    build: async () => ({
      op: "updateTableOfContents",
      args: { storyId: SAMPLE_TOC_STORY },
    }),
  },
];

// ── probes on the `navigation` fixture ─────────────────────────
// protocol 72 in core 0.72.0 (ADRs 169, 173): cross-references updated,
// bookmarks created / renamed / moved / deleted. The fixture carries a
// cross-reference source and two bookmarks to text destinations.
const NAVIGATION_PROBES: Probe[] = [
  {
    op: "updateCrossReferences",
    build: async () => ({ op: "updateCrossReferences", args: {} }),
  },
  {
    op: "createBookmark",
    build: async ({ fx }) => ({
      op: "createBookmark",
      args: { name: "Probe bookmark", page: fx.pages[0].pageId },
    }),
  },
  {
    op: "renameBookmark",
    build: async ({ page }) => {
      const bookmarkId = await firstBookmarkId(page);
      return bookmarkId
        ? {
            op: "renameBookmark",
            args: { bookmarkId, name: "Renamed by the probe" },
          }
        : null;
    },
  },
  {
    op: "moveBookmark",
    build: async ({ page }) => {
      const bookmarkId = await firstBookmarkId(page);
      return bookmarkId ? { op: "moveBookmark", args: { bookmarkId } } : null;
    },
  },
  {
    op: "deleteBookmark",
    build: async ({ page }) => {
      const bookmarkId = await firstBookmarkId(page);
      return bookmarkId ? { op: "deleteBookmark", args: { bookmarkId } } : null;
    },
  },
  {
    op: "setBookmarkDestination",
    build: async ({ page, fx }) => {
      const bookmarkId = await firstBookmarkId(page);
      return bookmarkId
        ? {
            op: "setBookmarkDestination",
            args: { bookmarkId, page: fx.pages[0].pageId },
          }
        : null;
    },
  },
];

// ── probes on a tracked-changes copy of the `text` fixture ──────
// protocol 74 (core ADR 184): Accept / Reject of a tracked deletion,
// addressed by its place, as the `trackedChanges` collection lists it.
// No generated fixture carries a tracked change and no Mutation op makes
// one, so the probe repackages `text.idml` with one `<Change
// ChangeType="DeletedText">` after the first story's first `<Content>`,
// the way InDesign 20.0.1 writes a deletion inside a character range.
// No editor UI issues either op yet.

/** `text.idml` with one tracked deletion ("gamma ") in its first story,
 *  written to `out`. Every other part is copied unchanged. */
function writeTrackedTextFixture(out: string): void {
  const src = readFileSync(fixturePath("text"));
  const names = zipEntries(src)
    .sort((a, b) => a.localHeaderOffset - b.localHeaderOffset)
    .map((e) => e.name);
  const story = names.find((n) => n.startsWith("Stories/"));
  let injected = false;
  const entries = names.map((name) => {
    let data = readZipText(src, name) ?? "";
    if (name === story) {
      const at = data.indexOf("</Content>");
      if (at >= 0) {
        const end = at + "</Content>".length;
        data =
          data.slice(0, end) +
          '<Change ChangeType="DeletedText" UserName="Probe" Date="2026-10-19T00:00:00"><Content>gamma </Content></Change>' +
          data.slice(end);
        injected = true;
      }
    }
    return { name, data, store: name === "mimetype" };
  });
  if (!injected) throw new Error("text.idml: no story <Content> to track");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildZip(entries));
}

/** The first row of the trackedChanges collection: its story and place. */
async function firstTrackedChange(
  page: Page,
): Promise<{ storyId: string; offset: number } | null> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (
              n: string,
            ) => Promise<Array<{ storyId: string; offset: number }>>;
          };
        };
      }
    ).__canvas;
    const rows = await c.client.collection("trackedChanges");
    return rows[0]
      ? { storyId: rows[0].storyId, offset: rows[0].offset }
      : null;
  });
}

const TRACKED_PROBES: Probe[] = [
  {
    op: "acceptTrackedChange",
    build: async ({ page }) => {
      const at = await firstTrackedChange(page);
      return at ? { op: "acceptTrackedChange", args: at } : null;
    },
  },
  {
    op: "rejectTrackedChange",
    build: async ({ page }) => {
      const at = await firstTrackedChange(page);
      return at ? { op: "rejectTrackedChange", args: at } : null;
    },
  },
];

// ── review: comments and recorded changes (doc ADR 613) ─────────
// On the `text` fixture. Each edit/reply/resolve/delete probe inserts a
// scratch comment first, each accept/reject probe records a scratch
// change first (setupUndo 1), so the classification is the engine's.
const PROBE_COMMENT = "9001";
const PROBE_CHANGE = "probe-change";
const PROBE_THREAD = "9101";

const scratchComment = (fx: LoadedFixture) =>
  fx.firstStory && {
    op: "insertComment",
    args: {
      storyId: fx.firstStory.selfId,
      start: 0,
      end: 3,
      comment: { id: PROBE_COMMENT, author: "Probe", text: "Probe comment" },
    },
  };

const scratchChange = (fx: LoadedFixture) =>
  fx.firstStory && {
    op: "recordChange",
    args: {
      storyId: fx.firstStory.selfId,
      start: 0,
      end: 3,
      change: { kind: "insert", id: PROBE_CHANGE, author: "Probe" },
    },
  };

/** The probe op after a scratch setup op; null when the setup is refused. */
async function after(
  page: Page,
  setup: unknown,
  m: unknown,
): Promise<unknown | null> {
  return setup && (await tryMutate(page, setup)).ok ? m : null;
}

const REVIEW_PROBES: Probe[] = [
  { op: "insertComment", build: async ({ fx }) => scratchComment(fx) },
  {
    op: "replyComment",
    build: async ({ page, fx }) =>
      after(page, scratchComment(fx), {
        op: "replyComment",
        args: {
          parentId: PROBE_COMMENT,
          comment: { id: "9002", author: "Probe", text: "Probe reply" },
        },
      }),
    setupUndo: 1,
  },
  {
    op: "editComment",
    build: async ({ page, fx }) =>
      after(page, scratchComment(fx), {
        op: "editComment",
        args: { commentId: PROBE_COMMENT, text: "Edited by the probe" },
      }),
    setupUndo: 1,
  },
  {
    op: "resolveComment",
    build: async ({ page, fx }) =>
      after(page, scratchComment(fx), {
        op: "resolveComment",
        args: { commentId: PROBE_COMMENT, resolved: true },
      }),
    setupUndo: 1,
  },
  {
    op: "deleteComment",
    build: async ({ page, fx }) =>
      after(page, scratchComment(fx), {
        op: "deleteComment",
        args: { commentId: PROBE_COMMENT },
      }),
    setupUndo: 1,
  },
  {
    op: "insertCommentThread",
    build: async ({ fx }) => ({
      op: "insertCommentThread",
      args: {
        anchor: { kind: "page", page: fx.pages[0].pageId, at: [10, 10] },
        comment: { id: PROBE_THREAD, author: "Probe", text: "Probe thread" },
      },
    }),
  },
  {
    op: "setCommentAnchor",
    build: async ({ page, fx }) =>
      after(
        page,
        {
          op: "insertCommentThread",
          args: {
            anchor: { kind: "page", page: fx.pages[0].pageId, at: [10, 10] },
            comment: {
              id: PROBE_THREAD,
              author: "Probe",
              text: "Probe thread",
            },
          },
        },
        {
          op: "setCommentAnchor",
          args: {
            threadId: PROBE_THREAD,
            anchor: { kind: "page", page: fx.pages[0].pageId, at: [20, 20] },
          },
        },
      ),
    setupUndo: 1,
  },
  {
    op: "setPerson",
    build: async () => ({
      op: "setPerson",
      args: { person: { id: "probe-person", name: "Probe Person" } },
    }),
  },
  {
    op: "setTheme",
    build: async () => ({
      op: "setTheme",
      args: {
        theme: {
          name: "Probe",
          colors: [{ slot: "accent1", value: "FF0000" }],
        },
      },
    }),
  },
  {
    op: "setThemeColor",
    build: async ({ page }) =>
      after(
        page,
        {
          op: "setTheme",
          args: { theme: { name: "Probe", colors: [] } },
        },
        { op: "setThemeColor", args: { slot: "accent1", value: "00FF00" } },
      ),
    setupUndo: 1,
  },
  {
    op: "setThemeFonts",
    build: async ({ page }) =>
      after(
        page,
        {
          op: "setTheme",
          args: { theme: { name: "Probe", colors: [] } },
        },
        {
          op: "setThemeFonts",
          args: { which: "major", fonts: { latin: "Georgia" } },
        },
      ),
    setupUndo: 1,
  },
  {
    op: "createThemeFromSwatches",
    // A document with no theme (the probe runs before any setTheme here), a
    // plain RGB scratch swatch for the slot.
    build: async ({ page }) => {
      const id = await newSwatch(page);
      return id
        ? {
            op: "createThemeFromSwatches",
            args: {
              name: "Probe",
              slots: [{ slot: "accent1", swatch: id }],
              relink: true,
            },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "setStyleThemeFont",
    build: async ({ page }) => {
      const id = await newStyle(page, "Paragraph");
      return id
        ? after(
            page,
            { op: "setTheme", args: { theme: { name: "Probe", colors: [] } } },
            {
              op: "setStyleThemeFont",
              args: { collection: "paragraph", styleId: id, which: "minor" },
            },
          )
        : null;
    },
    setupUndo: 2,
  },
  { op: "recordChange", build: async ({ fx }) => scratchChange(fx) },
  {
    op: "acceptChange",
    build: async ({ page, fx }) =>
      after(page, scratchChange(fx), {
        op: "acceptChange",
        args: { storyId: fx.firstStory?.selfId, id: PROBE_CHANGE },
      }),
    setupUndo: 1,
  },
  {
    op: "rejectChange",
    build: async ({ page, fx }) =>
      after(page, scratchChange(fx), {
        op: "rejectChange",
        args: { storyId: fx.firstStory?.selfId, id: PROBE_CHANGE },
      }),
    setupUndo: 1,
  },
];

// ── content controls (engine ADR 1052), on `text` ────────────────
// Controls come from a Word import and no IDML fixture holds one, so each
// probe names a control that is not there: the engine's refusal is the
// classification (a real control is covered by the engine's script tests).
const CONTENT_CONTROL_PROBES: Probe[] = [
  {
    op: "setContentControlValue",
    build: async ({ fx }) =>
      fx.firstStory && {
        op: "setContentControlValue",
        args: {
          storyId: fx.firstStory.selfId,
          controlId: "probe-control",
          value: "Probe",
        },
      },
  },
  {
    op: "toggleContentControl",
    build: async ({ fx }) =>
      fx.firstStory && {
        op: "toggleContentControl",
        args: { storyId: fx.firstStory.selfId, controlId: "probe-control" },
      },
  },
  {
    op: "chooseContentControlItem",
    build: async ({ fx }) =>
      fx.firstStory && {
        op: "chooseContentControlItem",
        args: {
          storyId: fx.firstStory.selfId,
          controlId: "probe-control",
          index: 0,
        },
      },
  },
];

// ── a page item's hyperlink (engine ADR 1026), on `geometry` ─────
const ITEM_LINK_PROBES: Probe[] = [
  {
    op: "insertItemHyperlink",
    build: async ({ page, fx }) => {
      const frames = await newFrames(page, fx.pages[0].pageId, [
        [10, 10, 40, 40],
      ]);
      return frames
        ? {
            op: "insertItemHyperlink",
            args: { item: frames[0]!.id, url: "https://paged.media" },
          }
        : null;
    },
    setupUndo: 1,
  },
];

// ── masters based on masters, override lists (engine ADR 1026) ───
// On the `masters` fixture: its first page applies a master with a
// rectangle; the probe overrides that rectangle onto the page, or
// records it in the page's override list. The ids come from the
// fixture's own XML, the way the engine's script tests find them.

/** The first page's id and the first rectangle of the master it applies. */
function firstPageMasterRect(
  path: string,
  pageId: string,
): { pageId: string; rect: string; master: string; masterPage: string } | null {
  const src = readFileSync(path);
  const names = zipEntries(src).map((e) => e.name);
  let master: string | null = null;
  for (const n of names.filter((n) => n.startsWith("Spreads/"))) {
    const xml = readZipText(src, n) ?? "";
    const m = new RegExp(
      `<Page [^>]*Self="${pageId}"[^>]*AppliedMaster="([^"]+)"`,
    ).exec(xml);
    if (m) master = m[1]!;
  }
  if (!master) return null;
  const xml = readZipText(src, `MasterSpreads/MasterSpread_${master}.xml`);
  const id = (tag: string) =>
    new RegExp(`<${tag} [^>]*Self="([^"]+)"`).exec(xml ?? "")?.[1];
  const [rect, masterPage] = [id("Rectangle"), id("Page")];
  return rect && masterPage ? { pageId, rect, master, masterPage } : null;
}

const MASTER_PROBES: Probe[] = [
  {
    op: "overrideMasterItems",
    build: async ({ fx }) => {
      const at = firstPageMasterRect(
        fixturePath("masters"),
        fx.pages[0].pageId,
      );
      return at
        ? {
            op: "overrideMasterItems",
            args: { page: at.pageId, items: [at.rect] },
          }
        : null;
    },
  },
  {
    op: "setPageOverrides",
    build: async ({ fx }) => {
      const at = firstPageMasterRect(
        fixturePath("masters"),
        fx.pages[0].pageId,
      );
      return at
        ? {
            op: "setPageOverrides",
            args: { page: at.pageId, overrides: [at.rect] },
          }
        : null;
    },
  },
];

// ── a slide deck (engine ADR 1580) ────────────────────────────────
// The `masters` fixture as a deck: its first page is a slide on the master it
// applies, a layout with a title. Three steps.

/** Apply `m` and answer the element it made. */
async function make(
  page: Page,
  m: unknown,
): Promise<{ kind: string; id: string } | null> {
  return page.evaluate(async (mm) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            mutate: (x: unknown) => Promise<{
              payload?: { createdId?: { kind: string; id: string } | null };
            }>;
          };
        };
      }
    ).__canvas;
    return (await c.client.mutate(mm)).payload?.createdId ?? null;
  }, m);
}

const slideLabel = (data: object) => ({
  key: "x-paged:media.paged.slide",
  value: JSON.stringify({ v: 1, data }),
});

const onDeck = (
  op: string,
  args: (deck: {
    slide: string;
    layout: string;
    title: { kind: string; id: string };
  }) => unknown,
  undo = 1,
): Probe => ({
  op,
  build: async ({ page, fx }) => {
    const at = firstPageMasterRect(fixturePath("masters"), fx.pages[0].pageId);
    if (!at) return null;
    for (const [on, data] of [
      [at.masterPage, { master: { kind: "layout" } }],
      [at.pageId, { layout: at.master }],
    ] as const) {
      const labelled = await tryMutate(page, {
        op: "setPageMetadata",
        args: { page: on, ...slideLabel(data) },
      });
      if (!labelled.ok) return null;
    }
    const title = await make(page, {
      op: "insertPlaceholder",
      args: { layout: at.master, role: "title" },
    });
    const deck = { slide: at.pageId, layout: at.master };
    return title ? { op, args: args({ ...deck, title }) } : null;
  },
  setupUndo: 3,
  undo,
});

const THEME_SLOTS = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  ...[1, 2, 3, 4, 5, 6].map((n) => `accent${n}`),
  "hlink",
  "folHlink",
];

const DECK_PROBES: Probe[] = [
  onDeck("insertSlide", ({ slide, layout }) => ({
    afterPageId: slide,
    layout,
  })),
  onDeck("deleteSlides", ({ slide }) => ({ slides: [slide] })),
  onDeck("setSlideLayout", ({ slide, layout }) => ({
    slides: [slide],
    layout,
  })),
  // The slide has no shape of its own to put back: no step.
  onDeck("resetSlides", ({ slide }) => ({ slides: [slide] }), 0),
  onDeck("setSlideSection", ({ slide }) => ({ slide, name: "Part" })),
  onDeck("insertPlaceholder", ({ layout }) => ({ layout, role: "body" })),
  onDeck("deletePlaceholder", ({ title }) => ({ item: title })),
  onDeck("setPlaceholderStyle", ({ title }) => ({
    item: title,
    writes: [
      { path: "characterFontSize", value: { type: "length", value: 31 } },
    ],
  })),
  onDeck("applySlideTheme", () => ({
    theme: {
      name: "Probe",
      colors: THEME_SLOTS.map((slot) => [slot, "00CC33"]),
      major: "Georgia",
      minor: "Verdana",
    },
  })),
];

/** A document's structure (engine ADR 1581), and a diagram's text. */
const STRUCTURE_PROBES: Probe[] = [
  {
    op: "setSmartArtText",
    build: async ({ page, fx }) => {
      const frame = await make(page, {
        op: "batch",
        args: {
          ops: [
            {
              op: "insertTextFrame",
              args: { pageId: fx.pages[0].pageId, bounds: [40, 40, 200, 300] },
            },
            { op: "bindCreated", args: { handle: "shape" } },
            {
              op: "insertText",
              args: { storyId: "$h:shape", offset: 0, text: "One" },
            },
            {
              op: "setPluginMetadata",
              args: {
                elementId: { kind: "textFrame", id: "$h:shape" },
                ...slideLabel({
                  frame: "diagram",
                  smartart: { points: [{ id: "a", depth: 0, text: "One" }] },
                  dgm: { shape: "s", points: [["a", 1]] },
                }),
              },
            },
          ],
        },
      });
      return frame
        ? {
            op: "setSmartArtText",
            args: { item: frame, point: "a", text: "Two" },
          }
        : null;
    },
    setupUndo: 1,
  },
  {
    op: "insertBreak",
    build: async ({ fx }) =>
      fx.firstStory
        ? {
            op: "insertBreak",
            args: { storyId: fx.firstStory.selfId, offset: 1, kind: "page" },
          }
        : null,
  },
  {
    op: "setPageSetup",
    build: async ({ fx }) => ({
      op: "setPageSetup",
      args: {
        page: fx.pages[0].pageId,
        size: [500, 600],
        margins: [30, 30, 30, 30],
      },
    }),
  },
  {
    op: "setSectionHeaders",
    build: async ({ page, fx }) => {
      if (!fx.firstStory) return null;
      const storyId = fx.firstStory.selfId;
      for (const step of [
        {
          op: "createMaster",
          args: { master: "uHead", name: "H", widthPt: 612, heightPt: 792 },
        },
        {
          op: "setFlowGrowRule",
          args: { storyId, grow: true, master: "uHead" },
        },
      ])
        if (!(await tryMutate(page, step)).ok) return null;
      return {
        op: "setSectionHeaders",
        args: { storyId, differentFirstPage: true },
      };
    },
    setupUndo: 2,
  },
  {
    op: "insertMedia",
    build: async ({ fx }) => ({
      op: "insertMedia",
      args: {
        pageId: fx.pages[0].pageId,
        media: {
          kind: "movie",
          source: { type: "link", uri: "https://example.org/a.mp4" },
        },
      },
    }),
  },
  {
    op: "replaceItem",
    build: async ({ page, fx }) => {
      const pageId = fx.pages[0].pageId;
      const made = await newFrames(page, pageId, [
        [10, 10, 60, 60],
        [80, 10, 120, 60],
      ]);
      const snippet = made && (await snippetOf(page, made.slice(0, 1)));
      return snippet
        ? { op: "replaceItem", args: { item: made![1], snippet } }
        : null;
    },
    setupUndo: 2,
  },
];

async function runProbes(
  page: Page,
  probes: Probe[],
  fx: LoadedFixture,
  results: ProbeResult[],
): Promise<void> {
  for (const probe of probes) {
    if (CAPTURE) process.stdout.write(`[probe] ${probe.op}\n`);
    const setup = probe.setupUndo ?? 0;
    let m: unknown | null;
    try {
      m = await probe.build({ page, fx });
    } catch (err) {
      await undoN(page, setup);
      results.push({
        op: probe.op,
        status: "unsupported",
        error: `build threw: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    if (m === null) {
      await undoN(page, setup);
      results.push({
        op: probe.op,
        status: "unsupported",
        skipped: "prerequisites missing in fixture",
      });
      continue;
    }
    const r = await tryMutate(page, m);
    if (r.ok) {
      results.push({ op: probe.op, status: "supported" });
      await undoN(page, (probe.undo ?? 1) + setup);
    } else {
      results.push({ op: probe.op, status: "unsupported", error: r.error });
      await undoN(page, setup);
    }
  }
}

test("AC-E2E-CAPS — every wire op's engine support matches the table", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const results: ProbeResult[] = [];
  if (CAPTURE) {
    // Surface worker panics live — a dead worker otherwise reads as
    // a silent tryMutate hang.
    page.on("console", (msg) => {
      const t = msg.text();
      if (/panic|error|unreachable/i.test(t))
        process.stdout.write(`[console] ${t.slice(0, 300)}\n`);
    });
    page.on("pageerror", (err) =>
      process.stdout.write(`[pageerror] ${String(err).slice(0, 300)}\n`),
    );
  }

  await openCanvas(page);
  const textFx = await loadFixture(page, "text");
  await runProbes(page, TEXT_PROBES, textFx, results);
  await runProbes(page, COMPOSITE_TEXT_PROBES, textFx, results);
  await runProbes(page, STRUCTURE_PROBES, textFx, results);

  const geoFx = await loadFixture(page, "geometry");
  await runProbes(page, GEOMETRY_PROBES, geoFx, results);
  await runProbes(page, COMPOSITE_PROBES, geoFx, results);
  await runProbes(page, SYMBOL_PROBES, geoFx, results);
  await runProbes(page, ITEM_LINK_PROBES, geoFx, results);

  const condFx = await loadFixture(page, "conditions");
  await runProbes(page, CONDITION_PROBES, condFx, results);

  // ── v30 table ops on the `tables` fixture ──────────────────────
  const tableFx = await loadFixture(page, "tables");
  const p0 = tableFx.pages[0];
  TABLE_CELL = await firstTableCell(page, p0.pageId, p0.widthPt, p0.heightPt);
  if (CAPTURE) {
    process.stdout.write(`[tables] firstCell=${JSON.stringify(TABLE_CELL)}\n`);
  }
  await runProbes(page, TABLE_PROBES, tableFx, results);

  const sampleFx = await loadFixture(page, "sample");
  await runProbes(page, SAMPLE_PROBES, sampleFx, results);

  const navFx = await loadFixture(page, "navigation");
  await runProbes(page, NAVIGATION_PROBES, navFx, results);

  const trackedPath = test.info().outputPath("text-tracked.idml");
  writeTrackedTextFixture(trackedPath);
  const trackedFx = await loadFixture(page, {
    label: "text-tracked",
    absPath: trackedPath,
  });
  await runProbes(page, TRACKED_PROBES, trackedFx, results);

  const reviewFx = await loadFixture(page, "text");
  await runProbes(page, REVIEW_PROBES, reviewFx, results);
  await runProbes(page, CONTENT_CONTROL_PROBES, reviewFx, results);

  const mastersFx = await loadFixture(page, "masters");
  await runProbes(page, MASTER_PROBES, mastersFx, results);
  await runProbes(page, DECK_PROBES, mastersFx, results);

  // ── report ────────────────────────────────────────────────────
  const table = results
    .map(
      (r) =>
        `${r.op.padEnd(28)} ${r.status}${r.error ? `  [${r.error.slice(0, 90)}]` : ""}${r.skipped ? `  (skipped: ${r.skipped})` : ""}`,
    )
    .join("\n");
  console.log(`\nCAPABILITY PROBE RESULTS\n${table}\n`);
  if (CAPTURE) {
    writeFileSync(
      "/tmp/paged-e2e-capabilities.json",
      JSON.stringify(results, null, 2),
    );
    return;
  }

  // Assert vs the checked-in table.
  const issues: string[] = [];
  for (const r of results) {
    if (r.skipped) continue; // prerequisite-skips don't gate
    const exp = expectedStatus(r.op);
    if (!exp) {
      issues.push(`${r.op}: probed but missing from CAPABILITIES table`);
      continue;
    }
    if (exp.status !== r.status) {
      issues.push(
        `${r.op}: table says ${exp.status}, engine says ${r.status}${r.error ? ` (${r.error.slice(0, 100)})` : ""} — update harness/capabilities.ts AND the domain test`,
      );
    }
  }
  // Table rows never probed (typo guard).
  for (const c of CAPABILITIES) {
    if (!results.find((r) => r.op === c.op)) {
      issues.push(`${c.op}: in CAPABILITIES table but never probed`);
    }
  }
  expect(issues, issues.join("\n")).toEqual([]);
});

// AC-E2E-CAPS-COVER (the table must ENUMERATE the engine: every Mutation
// op of the engine's generated .d.ts has a row) needs no browser and is a
// unit test: test/unit/contract/capability-table.test.ts. This probe
// asserts the table is CORRECT, that one that it is COMPLETE.
