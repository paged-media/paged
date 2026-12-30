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

import type { ObjectEngine } from "./object-engine";

/** One stored revision (`f/<frameId>/r<rev>-<hash>.json`). */
export interface SessionRecord {
  v: 1;
  width: number;
  height: number;
  /** Hash of the manifest buffer. */
  manifest: string;
  /** Hashes of the buffers, in slot order. */
  buffers: string[];
  /** Bytes of the manifest and of each buffer (since ADR 491). */
  sizes?: number[];
  /** Hash of the baked image bytes placed in the frame. */
  baked: string;
  /** Smart objects an earlier version stored with an older render than
   *  their contents. */
  pendingRender?: number[];
  /** That version left the frame its previous picture. */
  pending?: boolean;
}

/** The frame marker's `data` once a session has been committed. */
export interface CommittedMarker {
  owns: "pixels";
  rev: number;
  record: string;
  baked: string;
  /** The frame still shows the previous picture (an earlier version). */
  pending?: boolean;
}

type MarkerHost = Pick<BundleHost, "document">;

/** The committed session a marker's value names, or null when it is not a
 *  marker of ours. */
export function parseMarker(value: string): Partial<CommittedMarker> | null {
  try {
    return committed(JSON.parse(value));
  } catch {
    return null;
  }
}

type Envelope = { v?: number; data?: Partial<CommittedMarker> } | null;

const committed = (marker: Envelope): Partial<CommittedMarker> | null =>
  marker?.v === 2 ? (marker.data ?? {}) : null;

/** The committed session `ref`'s marker names. Null when it carries none,
 *  and when it cannot be read. */
export async function readMarker(
  host: MarkerHost,
  ref: ElementId,
): Promise<Partial<CommittedMarker> | null> {
  return committed(
    (await host.document.getMetadata(ref).catch(() => null)) as Envelope,
  );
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
/** The frame label a committed session is kept in. */
export const MARKER_KEY = "x-paged:media.paged.image";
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

/** Store `r` (every buffer not already stored, then the record), then move
 *  the frame's image and marker to it in one undo step. A record is named by
 *  its content: an undo followed by another edit gives two revisions of one
 *  number, and both stay (ADR 491). Gives the record's path and how many
 *  buffers were new. Throws when the document refuses the step. */
export async function commitRevision(
  host: Pick<BundleHost, "document" | "parts">,
  engine: Pick<ObjectEngine, "storeSession">,
  { frameId, ref, rev, width, height, png, layers }: Revision,
): Promise<{ path: string; written: number }> {
  const baked = await sha256Hex(png);
  const have = new Set(await host.parts.list("px/"));
  const hashes = await Promise.all(layers.map(sha256Hex));
  let written = 0;
  for (let i = 0; i < layers.length; i++) {
    const p = blobPath(hashes[i]);
    if (have.has(p)) continue;
    await host.parts.write(p, layers[i]);
    have.add(p);
    written++;
  }
  const sizes = layers.map((b) => b.length);
  const { path, record, label } = engine.storeSession({
    frameId,
    rev,
    width,
    height,
    hashes,
    sizes,
    baked,
  });
  await host.parts.write(path, record);
  // The PNG crosses as bytes where the host takes them, else as the
  // JSON lane's number[] (the SDK's `mutateWithBytes` splices it in).
  const outcome = await host.document.mutateWithBytes(
    {
      op: "batch",
      args: {
        ops: [
          { op: "replaceImageBytes", args: { elementId: frameId, bytes: [] } },
          {
            op: "setPluginMetadata",
            args: {
              elementId: ref,
              key: MARKER_KEY,
              value: label,
              caller: "media.paged.image",
            },
          },
        ],
      },
    },
    png,
  );
  if (outcome.applied === false) throw new Error(refusalText(outcome.error));
  return { path, written };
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
      /** The record as it is stored. */
      raw: Uint8Array;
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
    return { ok: true, record, raw, manifest, buffers };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
