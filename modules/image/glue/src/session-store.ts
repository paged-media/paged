// Storing an image session IN THE DOCUMENT, so the layers survive saving
// and reopening.
//
// Layout under the plugin's own part namespace (`paged/media.paged.image/`):
//
//   px/<sha256>.bin           one buffer: a manifest, a layer's pixels, a
//                             mask or a smart object's source. Named by
//                             content, so a layer that did not change
//                             between two commits is stored once.
//   f/<frameId>/r<rev>.json   one revision: the manifest and buffer hashes,
//                             the size, and the hash of the BAKED image
//                             that revision put in the frame.
//
// Parts are written BEFORE the frame's image and marker change, and are
// never overwritten, so the document's own undo can only ever land on a
// marker whose revision exists. The frame's placed image is the baked
// composite — the page renders, prints and exports without this plugin.

import type {
  BundleHost,
  ElementId,
  PartsSurface,
} from "@paged-media/plugin-api";
import { sha256Hex } from "@paged-media/helpers";
import { refusalText } from "@paged-media/panel-kit";

/** One stored revision (`f/<frameId>/r<rev>.json`). */
export interface SessionRecord {
  v: 1;
  width: number;
  height: number;
  /** Hash of the manifest buffer. */
  manifest: string;
  /** Hashes of the buffers, in slot order. */
  buffers: string[];
  /** Hash of the baked image bytes placed in the frame. */
  baked: string;
}

/** The frame marker's `data` once a session has been committed. */
export interface CommittedMarker {
  owns: "pixels";
  rev: number;
  record: string;
  baked: string;
}

type MarkerHost = Pick<BundleHost, "document">;

/** The committed session `ref`'s marker names. Null when it carries none,
 *  and when it cannot be read. */
export async function readMarker(
  host: MarkerHost,
  ref: ElementId,
): Promise<Partial<CommittedMarker> | null> {
  type Stored = { v?: number; data?: Partial<CommittedMarker> } | null;
  const marker = (await host.document
    .getMetadata(ref)
    .catch(() => null)) as unknown as Stored;
  return marker?.v === 2 ? (marker.data ?? {}) : null;
}

/** The revision the frame's marker names, or null when it carries no
 *  committed session. A commit into a frame that already has one
 *  continues its numbering: revision records are never rewritten, and
 *  the document's undo can still land on the old one. */
export async function markerRevision(
  host: MarkerHost,
  ref: ElementId,
): Promise<number | null> {
  const rev = (await readMarker(host, ref))?.rev;
  return typeof rev === "number" ? rev : null;
}

/** True when the frame holds no placed image: an empty frame, or one
 *  whose link no longer resolves. False when it holds one, and false
 *  when the read fails — a frame we cannot read is never overwritten
 *  on a guess. */
export async function frameIsEmpty(
  host: Pick<BundleHost, "assets">,
  id: string,
): Promise<boolean> {
  try {
    return (await host.assets.getPlacedImage(id)) === null;
  } catch {
    return false;
  }
}

/** The stored revision a frame shows: its marker's record when the
 *  frame's image is exactly what that revision baked (the object model's
 *  and the reopen's rule), else null. */
export async function frameRecordOf(
  host: MarkerHost,
  ref: ElementId,
  placed: Uint8Array,
): Promise<string | null> {
  const marker = await readMarker(host, ref);
  if (!marker?.record) return null;
  return (await sha256Hex(placed)) === marker.baked ? marker.record : null;
}

export const blobPath = (sha: string) => `px/${sha}.bin`;
export const recordPath = (frameId: string, rev: number) =>
  `f/${frameId.replace(/[^A-Za-z0-9_-]/g, "_")}/r${rev}.json`;

/**
 * Write a session: every buffer not already stored, then the record.
 * `exported` is the engine's `layersExport()` — manifest first.
 * Returns the record's path and how many buffers were new.
 */
export async function writeSession(
  parts: PartsSurface,
  frameId: string,
  rev: number,
  exported: Uint8Array[],
  size: { width: number; height: number },
  bakedSha: string,
): Promise<{ path: string; written: number }> {
  const have = new Set(await parts.list("px/"));
  const hashes = await Promise.all(exported.map(sha256Hex));
  let written = 0;
  for (let i = 0; i < exported.length; i++) {
    const p = blobPath(hashes[i]);
    if (have.has(p)) continue;
    await parts.write(p, exported[i]);
    have.add(p);
    written++;
  }
  const record: SessionRecord = {
    v: 1,
    width: size.width,
    height: size.height,
    manifest: hashes[0],
    buffers: hashes.slice(1),
    baked: bakedSha,
  };
  const path = recordPath(frameId, rev);
  await parts.write(path, new TextEncoder().encode(JSON.stringify(record)));
  return { path, written };
}

/** One revision as the engine held it when its commit began. */
export interface Revision {
  frameId: string;
  /** The frame's element (its kind included), for the marker. */
  ref: ElementId;
  rev: number;
  width: number;
  height: number;
  /** The baked composite. */
  png: Uint8Array;
  /** The engine's `layersExport()`. */
  layers: Uint8Array[];
}

/** Store `r`, then move the frame's image and marker to it in one undo
 *  step. Throws when the document refuses the step. */
export async function commitRevision(
  host: Pick<BundleHost, "document" | "parts">,
  r: Revision,
): Promise<{ path: string; written: number }> {
  const baked = await sha256Hex(r.png);
  const stored = await writeSession(
    host.parts,
    r.frameId,
    r.rev,
    r.layers,
    { width: r.width, height: r.height },
    baked,
  );
  const marker: CommittedMarker = {
    owns: "pixels",
    rev: r.rev,
    record: stored.path,
    baked,
  };
  // The PNG crosses as bytes where the host takes them, else as the
  // JSON lane's number[] (the SDK's `mutateWithBytes` splices it in).
  const outcome = await host.document.mutateWithBytes(
    {
      op: "batch",
      args: {
        ops: [
          {
            op: "replaceImageBytes",
            args: { elementId: r.frameId, bytes: [] },
          },
          {
            op: "setPluginMetadata",
            args: {
              elementId: r.ref,
              key: "x-paged:media.paged.image",
              value: JSON.stringify({ v: 2, data: marker }),
              caller: "media.paged.image",
            },
          },
        ],
      },
    },
    r.png,
  );
  if (outcome.applied === false) throw new Error(refusalText(outcome.error));
  return stored;
}

/** Read a session back: the record, the manifest and the buffers, each
 *  verified against its hash. Null (with the reason) when anything is
 *  missing or does not match. */
export async function readSession(
  parts: PartsSurface,
  path: string,
): Promise<
  | {
      ok: true;
      record: SessionRecord;
      manifest: Uint8Array;
      buffers: Uint8Array[];
    }
  | { ok: false; reason: string }
> {
  const raw = await parts.read(path);
  if (!raw)
    return { ok: false, reason: `the stored session ${path} is missing` };
  let record: SessionRecord;
  try {
    record = JSON.parse(new TextDecoder().decode(raw)) as SessionRecord;
  } catch {
    return { ok: false, reason: `the stored session ${path} is not readable` };
  }
  if (record.v !== 1)
    return { ok: false, reason: `stored session version ${record.v}` };
  const fetch = async (sha: string) => {
    const b = await parts.read(blobPath(sha));
    if (!b)
      throw new Error(`stored layer data ${sha.slice(0, 12)}… is missing`);
    if ((await sha256Hex(b)) !== sha)
      throw new Error(`stored layer data ${sha.slice(0, 12)}… is damaged`);
    return b;
  };
  try {
    const manifest = await fetch(record.manifest);
    const buffers = await Promise.all(record.buffers.map(fetch));
    return { ok: true, record, manifest, buffers };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Delete what no reachable revision needs: this frame's records older
 * than its newest `keep` (revision `rev` is the newest), then every
 * stored buffer that no remaining record — of any frame — names. Parts
 * are written before the document points at them and never rewritten,
 * so deleting only the unreachable ones keeps every revision the
 * document's undo can land on. Returns how many parts went.
 */
export async function collectGarbage(
  parts: PartsSurface,
  del: (path: string) => Promise<boolean>,
  frameId: string,
  rev: number,
  keep: number,
): Promise<{ records: number; buffers: number }> {
  const dir = recordPath(frameId, 0).replace(/r0\.json$/, "");
  let records = 0;
  for (const path of await parts.list(dir)) {
    // `r<rev>.json` (the session's commits) or `r<rev>-<hash>.json` (the
    // object model's, content-addressed).
    const m = /\/r(\d+)(?:-[0-9a-f]+)?\.json$/.exec(path);
    if (m && Number(m[1]) <= rev - keep) {
      if (await del(path)) records++;
    }
  }
  const live = new Set<string>();
  for (const path of await parts.list("f/")) {
    if (!path.endsWith(".json")) continue;
    const raw = await parts.read(path);
    if (!raw) continue;
    try {
      const r = JSON.parse(new TextDecoder().decode(raw)) as SessionRecord;
      live.add(blobPath(r.manifest));
      for (const b of r.buffers) live.add(blobPath(b));
    } catch {
      // An unreadable record keeps nothing alive and is left for a human.
    }
  }
  let buffers = 0;
  for (const path of await parts.list("px/")) {
    if (!live.has(path) && (await del(path))) buffers++;
  }
  return { records, buffers };
}
