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

// The page-item clipboard (ADR 231, finding F-28 / SH-201): Cut, Copy,
// Paste, Paste in Place and Duplicate for page items, as InDesign has them.
//
// WHAT IS ON THE CLIPBOARD. Copy asks the engine for a SNIPPET of the
// selection (`exportElements`, engine ADR 193): the items whole — a group
// with its members, a frame with a copy of its story — plus the swatches
// and styles they name. That JSON is the internal format, held here, so a
// paste works after a Cut deleted the items and after another document was
// opened in their place. The system clipboard gets two standard forms where
// the browser allows a write: `text/plain` (the copied frames' text, for
// any other application) and `text/html` carrying a marker of this copy (and
// the snippet itself when it is small), so a paste can tell "still my copy"
// from "the user copied something else since".
//
// PASTE. With a snippet that is still the clipboard's, Paste centres the
// copies on the view (InDesign's Paste) and Paste in Place keeps their
// position on the page; both land on the page in view, on top of its
// stacking order, as one undo step, and select what they made. Text from
// elsewhere becomes a new text frame at the centre of the view, and a
// picture from elsewhere (a screenshot) is placed there, through Place.
// Our own copy is pasted only while nothing says that the clipboard holds
// something else since: a clipboard with content the editor cannot paste
// says so, and a copy the browser would not write stays the newest one until
// something else may have been copied (`clipboard-order.ts`). With a text
// caret the keys are the story's (`useTextEditing`): copy and cut a range,
// paste text into the story.
//
// VECTORS (ADR 289). Copy also asks the engine for the selection as an
// SVG document (`exportSvg`, `paged-svg`, text as outlines) and writes it
// as `image/svg+xml` where the browser takes that type; with no frame text
// to carry, the SVG is the `text/plain` form too, as Illustrator writes
// it. Paste of an SVG — the `image/svg+xml` flavour, or plain text that IS
// an SVG document (preferred: the browser sanitises the first and drops
// its `<style>`) — imports through `paged-svg` as native page items, one
// undo step, centred on the view (Paste) or at the page origin (Paste in
// place: SVG user space is page space), the import's losses reported. No
// browser lets a page write PDF to the clipboard (`ClipboardItem.supports
// ("application/pdf")` is false), and none exposes Illustrator's PDF
// flavour to a read; what it does expose is recorded in ADR 289.
//
// DUPLICATE (InDesign: Alt+Shift+Cmd+D) copies the selection in place,
// offset by InDesign's default step of 1p0 (12 pt) right and down, directly
// above each source, one undo step (`duplicateElements`).

import {
  base64ToBytes,
  bytesToBase64,
  escapeXmlAttr,
} from "@paged-media/helpers";
import type {
  CommandContribution,
  KeybindingContribution,
  PagedEditor,
  PlaceDropPayload,
  RouteContribution,
} from "@paged-media/shell";
import type {
  ElementId,
  Mutation,
  SvgReport,
  WorkerToMain,
} from "@paged-media/client";
import { viewportToDoc } from "@paged-media/client";
import {
  PLACE_DROPPED_COMMAND,
  placed,
  scoped,
  scopeOf,
} from "@paged-media/shell";

import { clipboardChanges, copyDone, copying } from "./clipboard-order";
import { objectVerbApplies, refusalOf } from "./object";
import { currentPageTarget, TEXT_FRAME_SIZE_PT } from "./insert";
import { defineMessages, t } from "@paged-media/strings";
import {
  TEXT_CLIPBOARD,
  textClipOf,
  textIsSelected,
  type TextClipboardVerbs,
} from "../ui/text-editing/text-clipboard";

const M = defineMessages("app.clipboardCommands", {
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  pasteInPlace: "Paste in place",
  duplicate: "Duplicate",
  refused: "{verb} refused: {reason}",
  needsItem: "{verb} needs a selected page item.",
  noAnswer: "the selection could not be read",
  nothingToCopy: "nothing to copy",
  needsDocument: "{verb} needs an open document.",
  clipboardEmpty: "{verb}: the clipboard holds nothing to paste.",
  clipboardForeign:
    "{verb}: the clipboard holds something that cannot be pasted here.",
  pastedImage: "Pasted image",
  svgUnreadable: "{verb}: the clipboard's SVG could not be read: {error}",
  svgNothing: "{verb}: the clipboard's SVG draws nothing.",
  svgApproximated: "{verb} (SVG): {message} ({count}×)",
});

/** What the undo steps of a cut and a paste of text are called. */
export const CLIPBOARD_WORDS = { cut: M.cut, paste: M.paste } as const;

// The words of this file's menu rows; the shell's menu bar shows each
// path segment through them (`menu.<segment>`).
defineMessages("menu", {
  Cut: "Cut",
  Copy: "Copy",
  Paste: "Paste",
  "Paste in place": "Paste in place",
  Duplicate: "Duplicate",
});

// The palette categories of this file's commands (`commandCategory.<name>`).
defineMessages("commandCategory", {
  Edit: "Edit",
});

export const PAGED_EDIT_CUT = "paged.edit.cut";
export const PAGED_EDIT_COPY = "paged.edit.copy";
export const PAGED_EDIT_PASTE = "paged.edit.paste";
export const PAGED_EDIT_PASTE_IN_PLACE = "paged.edit.pasteInPlace";
export const PAGED_EDIT_DUPLICATE = "paged.edit.duplicate";

export const CLIPBOARD_DIAGNOSTIC_SOURCE = "paged.clipboard";

/** InDesign's Duplicate step (its Step and Repeat default, 1p0 each way). */
export const DUPLICATE_OFFSET_PT: readonly [number, number] = [12, 12];

/** The HTML attribute that marks a copy this editor wrote. */
const MARKER_ATTR = "data-paged-clip";
/** The HTML attribute that carries the snippet (small copies only). */
const SNIPPET_ATTR = "data-paged-snippet";
/** The largest snippet the HTML form carries (base64 grows it by a third;
 *  a copy with photos stays internal). */
const SNIPPET_IN_HTML_MAX = 512 * 1024;

/** What Copy put on the clipboard. */
export interface PageItemClip {
  /** The engine's snippet JSON (the internal format). */
  snippet: string;
  /** The copied frames' text: the plain-text form. */
  text: string;
  /** The copy as an SVG document (`image/svg+xml`), when the engine
   *  wrote one (ADR 289). */
  svg?: string;
  /** How many items were copied (roots). */
  count: number;
  /** This copy's marker on the system clipboard. */
  token: string;
  /** The browser would not write this copy to the system clipboard: how
   *  often its content may have changed by then (`clipboardChanges`). What
   *  is on it is older than this copy until that number moves. */
  refusedAt?: number;
}

/** Where the commands report: the Problems channel (`report` in main). */
export type ClipboardReport = (
  severity: "info" | "warning" | "error",
  message: string,
) => void;

/** The forms a copy puts on, and a paste reads off, the system
 *  clipboard. `svg` is the `image/svg+xml` flavour (ADR 289). */
export interface ClipboardForms {
  text: string;
  html: string;
  svg?: string;
  /** Read only: a picture, where there is no text and no drawing. */
  image?: ClipboardImage;
  /** Read only: it holds content of a type the editor does not read. */
  other?: true;
}

/** A picture on the system clipboard, as its encoded bytes. */
export interface ClipboardImage {
  bytes: Uint8Array;
  mimeType: string;
}

/** The system clipboard, as far as the browser lets us reach it. Injected
 *  so tests (and a host without one) can stand in. */
export interface SystemClipboard {
  /** Write the forms (an `svg` the platform will not take is left out);
   *  resolves false when refused. */
  write(forms: ClipboardForms): Promise<boolean>;
  /** Read the forms; null when refused. */
  read(): Promise<ClipboardForms | null>;
}

const SESSION = Math.random().toString(36).slice(2, 10);
let seq = 0;
let clip: PageItemClip | null = null;
const listeners = new Set<() => void>();

/** The page-item clipboard (one per editor session). */
export const pageItemClipboard = {
  current(): PageItemClip | null {
    return clip;
  },
  set(next: PageItemClip | null): void {
    clip = next;
    for (const l of [...listeners]) l();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const toBase64 = (s: string): string =>
  bytesToBase64(new TextEncoder().encode(s));

function fromBase64(s: string): string | null {
  try {
    return new TextDecoder().decode(base64ToBytes(s));
  } catch {
    // Not base64 of UTF-8 text: not a payload this editor wrote.
    return null;
  }
}

/** The plain-text form of a copy: its frames' text, else its SVG code
 *  (as Illustrator writes it, so another application's text paste lands
 *  the drawing). */
export function plainTextOf(c: PageItemClip): string {
  return c.text || c.svg || "";
}

/** The HTML form of a copy: its text, marked as this editor's. */
export function clipHtml(c: PageItemClip): string {
  const carry =
    c.snippet.length <= SNIPPET_IN_HTML_MAX
      ? ` ${SNIPPET_ATTR}="${toBase64(c.snippet)}"`
      : "";
  const body = escapeXmlAttr(c.text).replace(/\n/g, "<br>");
  return `<div ${MARKER_ATTR}="${c.token}"${carry}>${body}</div>`;
}

/** What a system clipboard's content is to this editor. */
export type ClipboardContent =
  | { kind: "items"; snippet: string }
  | { kind: "svg"; svg: string }
  | { kind: "text"; text: string }
  | { kind: "image"; image: ClipboardImage }
  /** Something the editor cannot paste. */
  | { kind: "foreign" }
  | { kind: "empty" };

/** `text` when it is an SVG document (an XML declaration, comments and a
 *  doctype may come first), else null. Illustrator's plain-text flavour
 *  is its SVG code. */
export function svgDocumentOf(text: string | undefined): string | null {
  if (!text) return null;
  const body = text.replace(/^\uFEFF/, "").trim();
  return /^(?:<\?xml[^>]*\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*<svg[\s>]/i.test(
    body,
  ) && /<\/svg>\s*$/i.test(body)
    ? body
    : null;
}

/** Decide what a paste pastes. The system clipboard wins when it holds
 *  something newer than our copy (no marker, or another copy's), also when
 *  that is nothing the editor can paste; our copy (internal) when the
 *  clipboard still carries its marker, or when the browser will not let us
 *  read the clipboard at all. */
export function resolvePaste(
  system: ClipboardForms | null,
  internal: PageItemClip | null,
): ClipboardContent {
  const ours: ClipboardContent = internal
    ? { kind: "items", snippet: internal.snippet }
    : { kind: "empty" };
  if (!system) return ours;
  const marker = new RegExp(`${MARKER_ATTR}="([^"]+)"`).exec(system.html);
  if (marker) {
    // An earlier copy of this page still there: the browser refused to
    // write the one after it, which is ours.
    if (
      internal &&
      (marker[1] === internal.token || marker[1]!.startsWith(`${SESSION}:`))
    )
      return ours;
    const carried = new RegExp(`${SNIPPET_ATTR}="([^"]+)"`).exec(system.html);
    const snippet = carried ? fromBase64(carried[1]) : null;
    if (snippet) return { kind: "items", snippet };
  }
  // Our own plain text with the marker lost on the way (a browser that
  // keeps text/plain only) is still our copy.
  if (
    internal &&
    system.text &&
    !system.html &&
    system.text === plainTextOf(internal)
  )
    return ours;
  // Vectors (ADR 289): plain text that is an SVG document first (the
  // source as written; the browser's `image/svg+xml` is sanitised, its
  // `<style>` dropped), then the SVG flavour itself.
  const svg = svgDocumentOf(system.text) ?? svgDocumentOf(system.svg);
  if (svg) return { kind: "svg", svg };
  if (system.text)
    return { kind: "text", text: system.text.replace(/\r\n?/g, "\n") };
  if (system.image) return { kind: "image", image: system.image };
  if (system.other || system.html.trim()) return { kind: "foreign" };
  // Nothing the browser names. Our copy put text there, if it had any: with
  // that gone, something else came since (files, say).
  const replaced =
    internal !== null &&
    internal.refusedAt === undefined &&
    plainTextOf(internal) !== "";
  return replaced ? { kind: "foreign" } : ours;
}

/** The SVG MIME type of the async clipboard (Chromium 124+ writes it as
 *  the platform's SVG flavour, `public.svg-image` on macOS). */
export const SVG_MIME = "image/svg+xml";

/** Does the browser's clipboard take `type`? `ClipboardItem.supports`
 *  where it exists; where it does not, only the two universal types. */
export function clipboardTakes(type: string): boolean {
  const CI = (
    globalThis as { ClipboardItem?: { supports?: (t: string) => boolean } }
  ).ClipboardItem;
  if (typeof CI?.supports === "function") {
    try {
      return CI.supports(type);
    } catch {
      // A browser whose supports() throws for the type does not take it.
      return false;
    }
  }
  return type === "text/plain" || type === "text/html";
}

/** The browser's async clipboard (where it exists and the user allows). */
export function browserClipboard(): SystemClipboard {
  const system: SystemClipboard = {
    async write({ text, html, svg }) {
      const nav = globalThis.navigator as Navigator | undefined;
      const cb = nav?.clipboard;
      if (!cb) return false;
      try {
        if (typeof ClipboardItem !== "undefined" && cb.write) {
          const forms: Record<string, Blob> = {
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          };
          if (svg && clipboardTakes(SVG_MIME)) {
            try {
              await cb.write([
                new ClipboardItem({
                  ...forms,
                  [SVG_MIME]: new Blob([svg], { type: SVG_MIME }),
                }),
              ]);
              return true;
            } catch {
              /* a browser that names the type but refuses it: without */
            }
          }
          await cb.write([new ClipboardItem(forms)]);
          return true;
        }
        await cb.writeText(text);
        return true;
      } catch {
        // The browser refused the write (permission, focus): false is the
        // refusal SystemClipboard.write promises; the page's own clipboard
        // still holds the copy.
        return false;
      }
    },
    async read() {
      const cb = (globalThis.navigator as Navigator | undefined)?.clipboard;
      if (!cb) return null;
      await copyDone();
      try {
        if (cb.read) {
          const items = await cb.read();
          let text = "";
          let html = "";
          let svg = "";
          let picture: { item: ClipboardItem; type: string } | null = null;
          for (const item of items) {
            if (!text && item.types.includes("text/plain"))
              text = await (await item.getType("text/plain")).text();
            if (!html && item.types.includes("text/html"))
              html = await (await item.getType("text/html")).text();
            if (!svg && item.types.includes(SVG_MIME))
              svg = await (await item.getType(SVG_MIME)).text();
            const type = item.types.find(
              (t) => t.startsWith("image/") && t !== SVG_MIME,
            );
            if (type) picture ??= { item, type };
          }
          if (svg) return { text, html, svg };
          // A spreadsheet's cells or a word processor's text come with a
          // picture of themselves: the picture is read only on its own.
          if (picture && !text)
            return {
              text,
              html,
              image: {
                bytes: new Uint8Array(
                  await (
                    await picture.item.getType(picture.type)
                  ).arrayBuffer(),
                ),
                mimeType: picture.type,
              },
            };
          const known = ["text/plain", "text/html"];
          return items.some((i) => i.types.some((t) => !known.includes(t)))
            ? { text, html, other: true }
            : { text, html };
        }
        return { text: await cb.readText(), html: "" };
      } catch {
        // The browser refused the read (permission, focus): null is the
        // refusal SystemClipboard.read promises, and the paste falls back to
        // the page's own clipboard.
        return null;
      }
    },
  };
  return { ...system, write: (content) => copying(system.write(content)) };
}

/** The deps the clipboard runners need beyond the live editor. */
export interface ClipboardDeps {
  report: ClipboardReport;
  /** A pasted SVG's losses for the compatibility report (editor ADR
   *  1212). */
  compat?: (losses: SvgReport["losses"]) => void;
  system: SystemClipboard;
  /** Delete these items as Object ▸ Delete does (Cut's second half). */
  deleteItems: (ids: readonly ElementId[]) => Promise<void>;
  /** Place a picture as File ▸ Place does. Absent, or not offered by the
   *  host: a pasted picture is nothing this editor can paste. */
  placeImage?: (
    paged: PagedEditor,
    payload: PlaceDropPayload,
  ) => Promise<unknown>;
}

const isPageItem = (id: ElementId): boolean =>
  id.kind === "textFrame" ||
  id.kind === "rectangle" ||
  id.kind === "oval" ||
  id.kind === "graphicLine" ||
  id.kind === "polygon" ||
  id.kind === "group";

const VERB_KEYS: Readonly<Record<string, string>> = {
  Cut: M.cut,
  Copy: M.copy,
  Paste: M.paste,
  "Paste in place": M.pasteInPlace,
  Duplicate: M.duplicate,
};

/** A verb's words for a report. */
function verbText(verb: string): string {
  const key = VERB_KEYS[verb];
  return key ? t(key) : verb;
}

/** "<verb> refused: <reason>", in the editor's words. */
function refusedText(verb: string, reason: string): string {
  return t(M.refused, { verb: verbText(verb), reason });
}

function selectedItems(paged: PagedEditor): ElementId[] {
  return paged.selection.elementSelection.filter(isPageItem);
}

/** Copy the selection to the clipboard. Resolves the clip, or null when
 *  nothing was copied (reported). */
export async function copySelection(
  paged: PagedEditor,
  deps: ClipboardDeps,
  verb = "Copy",
  ids = selectedItems(paged),
): Promise<PageItemClip | null> {
  if (ids.length === 0) {
    deps.report("info", t(M.needsItem, { verb: verbText(verb) }));
    return null;
  }
  const reply = await paged.client.send({
    kind: "exportElements",
    payload: { elementIds: ids },
  });
  if (reply.kind !== "elementsExported") {
    deps.report("error", refusedText(verb, refusalOf(reply) ?? t(M.noAnswer)));
    return null;
  }
  const { snippet, refused } = reply.payload;
  const text = reply.payload.text ?? "";
  const count = reply.payload.count ?? 0;
  if (!snippet) {
    deps.report("error", refusedText(verb, refused ?? t(M.nothingToCopy)));
    return null;
  }
  const svg = await selectionSvg(paged, ids);
  const next: PageItemClip = {
    snippet,
    text,
    count,
    token: `${SESSION}:${++seq}`,
    ...(svg ? { svg } : {}),
  };
  pageItemClipboard.set(next);
  // Best effort: the internal copy stands whether or not the browser lets
  // us write the system clipboard.
  const writing = deps.system.write({
    text: plainTextOf(next),
    html: clipHtml(next),
    ...(svg ? { svg } : {}),
  });
  const refusedAt = clipboardChanges();
  if (await writing) return next;
  const kept: PageItemClip = { ...next, refusedAt };
  pageItemClipboard.set(kept);
  return kept;
}

/** The copied items as one SVG document (ADR 289): the engine's
 *  `paged-svg` export of the items on the first selected item's page,
 *  text as outlines. Null when the engine cannot write one; the copy
 *  stands without it. */
async function selectionSvg(
  paged: PagedEditor,
  ids: readonly ElementId[],
): Promise<string | null> {
  try {
    const geometry = await paged.client.elementGeometry([...ids]);
    const pageId = geometry.find((g) => g.pageId)?.pageId;
    if (!pageId) return null;
    const onPage = ids.filter((_, i) => geometry[i]?.pageId === pageId);
    const { svg } = await paged.client.exportSvg(
      pageId,
      onPage.length > 0 ? onPage : ids,
    );
    return svg || null;
  } catch {
    // No SVG of the selection (the engine could not draw it): the copy
    // carries its other forms.
    return null;
  }
}

/** Cut: copy, then delete what was copied (one undo step: the delete). The
 *  copy takes several round trips; what is selected by then may be another
 *  object. */
export async function cutSelection(
  paged: PagedEditor,
  deps: ClipboardDeps,
): Promise<void> {
  const ids = selectedItems(paged);
  if (await copySelection(paged, deps, "Cut", ids)) await deps.deleteItems(ids);
}

/** The page in view and the view's centre on it, in page space. */
function viewCentre(
  paged: PagedEditor,
): { pageId: string; center: [number, number] } | null {
  const target = currentPageTarget(paged);
  if (!target) return null;
  const cam = paged.camera.camera;
  const [vw, vh] = paged.camera.viewportSize;
  if (!(cam.scale > 0) || vw <= 0 || vh <= 0)
    return {
      pageId: target.pageId,
      center: [target.rect.w / 2, target.rect.h / 2],
    };
  const [x, y] = viewportToDoc(cam, vw / 2, vh / 2);
  // The centre of the view, kept on the page in view (a view centred on
  // the pasteboard pastes onto the nearest page's edge).
  const cx = Math.min(Math.max(x - target.rect.x, 0), target.rect.w);
  const cy = Math.min(Math.max(y - target.rect.y, 0), target.rect.h);
  return { pageId: target.pageId, center: [cx, cy] };
}

async function selectMinted(
  paged: PagedEditor,
  reply: WorkerToMain,
  topOnly = false,
): Promise<void> {
  if (reply.kind !== "mutationApplied") return;
  const minted = (reply.payload.minted ?? []).map((m) => m.element);
  // An SVG import mints its top item (its group) last.
  const all = topOnly ? minted.slice(-1) : minted;
  const ids =
    all.length > 0
      ? all
      : reply.payload.createdId
        ? [reply.payload.createdId]
        : [];
  if (ids.length === 0) return;
  try {
    const selected = await paged.client.setElementSelection(ids, "replace");
    paged.selection.setElementSelection(selected);
    paged.selection.setElementGeometry(
      await paged.client.elementGeometry(selected),
    );
  } catch {
    /* the paste stands; the selection is a courtesy */
  }
}

/** Does this editor offer Place (a host may not)? */
const placesImages = (paged: PagedEditor): boolean =>
  paged.registries.commands.offered?.(PLACE_DROPPED_COMMAND) ?? true;

/** Paste: our copy centred on the view (or in place), or from elsewhere
 *  text as a new text frame and a picture placed at the view's centre. */
export async function pasteClipboard(
  paged: PagedEditor,
  deps: ClipboardDeps,
  inPlace: boolean,
): Promise<void> {
  const verb = inPlace ? "Paste in place" : "Paste";
  const handle = paged.document.handle;
  if (!handle || handle.pageCount === 0) {
    deps.report("info", t(M.needsDocument, { verb: verbText(verb) }));
    return;
  }
  const at = viewCentre(paged);
  if (!at) return;
  const clip = pageItemClipboard.current();
  const newest = clip !== null && clip.refusedAt === clipboardChanges();
  const content = resolvePaste(newest ? null : await deps.system.read(), clip);
  if (content.kind === "empty") {
    deps.report("info", t(M.clipboardEmpty, { verb: verbText(verb) }));
    return;
  }
  if (content.kind === "image" && placesImages(paged) && deps.placeImage) {
    await deps.placeImage(paged, {
      file: { name: t(M.pastedImage), ...content.image },
      centered: at,
    });
    return;
  }
  if (content.kind === "foreign" || content.kind === "image") {
    deps.report("info", t(M.clipboardForeign, { verb: verbText(verb) }));
    return;
  }
  if (content.kind === "svg") {
    await pasteSvg(paged, deps, verb, content.svg, at, inPlace);
    return;
  }
  let mutation: Mutation;
  if (content.kind === "items") {
    mutation = {
      op: "pasteElements",
      args: {
        snippet: content.snippet,
        pageId: at.pageId,
        center: inPlace ? null : at.center,
      },
    };
  } else {
    const [w, h] = TEXT_FRAME_SIZE_PT;
    const [cx, cy] = at.center;
    mutation = {
      op: "batch",
      args: {
        ops: [
          {
            op: "insertTextFrame",
            args: {
              pageId: at.pageId,
              bounds: [cy - h / 2, cx - w / 2, cy + h / 2, cx + w / 2],
            },
          },
          { op: "bindCreated", args: { handle: "pasted" } },
          {
            op: "insertText",
            args: {
              storyId: "$h:pasted",
              offset: 0,
              text: content.text,
              cell: null,
            },
          },
        ],
        label: verbText(verb),
      },
    };
  }
  const reply = await paged.client.mutate(mutation);
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refusedText(verb, refusal));
    return;
  }
  await selectMinted(paged, reply);
}

/** Paste an SVG document (ADR 289): `paged-svg` plans ONE batch of native
 *  page items, applied as one undo step. Paste centres the drawing on the
 *  view (a first plan measures it); Paste in place puts its user space on
 *  the page's (origin 0,0). What the import approximated or left out is
 *  reported, never dropped. */
export async function pasteSvg(
  paged: PagedEditor,
  deps: ClipboardDeps,
  verb: string,
  svg: string,
  at: { pageId: string; center: [number, number] },
  inPlace: boolean,
): Promise<WorkerToMain | null> {
  const bytes = new TextEncoder().encode(svg);
  let plan;
  try {
    plan = await paged.client.svgImportPlan(at.pageId, bytes, {
      origin: [0, 0],
    });
    if (!inPlace && plan.mutation) {
      const [cx, cy] = at.center;
      plan = await paged.client.svgImportPlan(at.pageId, bytes, {
        origin: [cx - plan.width / 2, cy - plan.height / 2],
      });
    }
  } catch (e) {
    deps.report(
      "error",
      t(M.svgUnreadable, { verb: verbText(verb), error: String(e) }),
    );
    return null;
  }
  if (plan.error) {
    deps.report(
      "error",
      t(M.svgUnreadable, { verb: verbText(verb), error: plan.error }),
    );
    return null;
  }
  if (!plan.mutation) {
    deps.report("info", t(M.svgNothing, { verb: verbText(verb) }));
    return null;
  }
  const reply = await paged.client.mutate(plan.mutation);
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refusedText(verb, refusal));
    return reply;
  }
  if (plan.report.losses.length > 0) deps.compat?.(plan.report.losses);
  for (const n of plan.report.losses) {
    deps.report(
      "warning",
      t(M.svgApproximated, {
        verb: verbText(verb),
        message: n.message ?? n.code,
        count: n.count,
      }),
    );
  }
  await selectMinted(paged, reply, true);
  return reply;
}

/** Duplicate: a copy of each selected item, InDesign's step right and
 *  down, directly above its source; one undo step. */
export async function duplicateSelection(
  paged: PagedEditor,
  deps: ClipboardDeps,
): Promise<void> {
  const ids = selectedItems(paged);
  if (ids.length === 0) {
    deps.report("info", t(M.needsItem, { verb: verbText("Duplicate") }));
    return;
  }
  const reply = await paged.client.mutate({
    op: "duplicateElements",
    args: { elementIds: ids, offset: [...DUPLICATE_OFFSET_PT] },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refusedText("Duplicate", refusal));
    return;
  }
  await selectMinted(paged, reply);
}

/** The editor state the predicates read (structurally; total on a partial
 *  handle). */
interface ClipboardState {
  selection?: { elementSelection?: readonly ElementId[] } | null;
  document?: { handle?: { pageCount?: number } | null } | null;
}

/** The verbs of the text the caret is in, or null: then a clipboard verb is
 *  about page items. */
function textVerbs(paged: unknown): TextClipboardVerbs | null {
  return textIsSelected(paged, false)
    ? scopeOf(paged).get(TEXT_CLIPBOARD).verbs
    : null;
}

const hasSelection = (state: unknown): boolean =>
  ((state as ClipboardState | null)?.selection?.elementSelection ?? []).some(
    isPageItem,
  );

const hasDocument = (state: unknown): boolean =>
  ((state as ClipboardState | null)?.document?.handle?.pageCount ?? 0) > 0;

/** Cut, Copy and Duplicate act on selected page items, outside an edit
 *  context and outside text (where the caret's own keys apply). */
export const clipboardSelectionApplies = (state: unknown): boolean =>
  objectVerbApplies(state) && hasSelection(state);

/** Paste needs a document, at the object level. */
export const pasteApplies = (state: unknown): boolean =>
  objectVerbApplies(state) && hasDocument(state);

/** Cut and Copy as a command or a menu row: page items, or a range of text.
 *  The keys stay the page items' (above): in text they are the text
 *  editor's own. */
export const cutOrCopyApplies = (state: unknown): boolean =>
  clipboardSelectionApplies(state) || textIsSelected(state, true);

/** Paste, likewise: at the object level, or into text. */
export const pasteAnywhereApplies = (state: unknown): boolean =>
  pasteApplies(state) || textIsSelected(state, false);

// The clipboard verbs of one editor run in the order they were given
// (editor ADR 231, amendment; UXI-CLP-001, UXI-CLP-002). A copy takes
// several round trips before its clip exists (the snippet, the items'
// geometry, the SVG form of ADR 289); Cmd+C then Cmd+V typed quickly used
// to start the paste while the copy was still in flight, so the paste
// found no clip and pasted nothing (SH-201 seeing 7 items, not 8). Each
// verb now waits for the one before it, and a failed one does not stop
// the next.
const CLIPBOARD_QUEUE = scoped("pageItemClipboardQueue", () => ({
  tail: Promise.resolve() as Promise<unknown>,
}));

/** Run `verb` after every clipboard verb given before it in this editor. */
export function inClipboardOrder<T>(
  paged: unknown,
  verb: () => Promise<T>,
): Promise<T> {
  const queue = scopeOf(paged).get(CLIPBOARD_QUEUE);
  const run = queue.tail.then(verb, verb);
  queue.tail = run.catch(() => undefined);
  return run;
}

/** Paste as a command with a caret in the text: the clipboard's words there. */
async function pasteIntoText(
  text: TextClipboardVerbs,
  deps: ClipboardDeps,
): Promise<void> {
  const forms = await deps.system.read();
  if (forms?.text) text.paste(textClipOf(forms));
  else deps.report("info", t(M.clipboardEmpty, { verb: verbText("Paste") }));
}

export function buildClipboardCommands(
  deps: ClipboardDeps,
): CommandContribution[] {
  return [
    {
      id: PAGED_EDIT_CUT,
      title: t(M.cut),
      category: "Edit",
      when: cutOrCopyApplies,
      handler: (paged) => {
        const text = textVerbs(paged);
        if (text) return text.copy(true);
        return inClipboardOrder(paged, () =>
          cutSelection(paged as PagedEditor, deps),
        );
      },
    },
    {
      id: PAGED_EDIT_COPY,
      title: t(M.copy),
      category: "Edit",
      when: cutOrCopyApplies,
      handler: async (paged) => {
        const text = textVerbs(paged);
        if (text) return text.copy(false);
        await inClipboardOrder(paged, () =>
          copySelection(paged as PagedEditor, deps),
        );
      },
    },
    {
      id: PAGED_EDIT_PASTE,
      title: t(M.paste),
      category: "Edit",
      when: pasteAnywhereApplies,
      handler: async (paged) => {
        const text = textVerbs(paged);
        if (text) return pasteIntoText(text, deps);
        await inClipboardOrder(paged, () =>
          pasteClipboard(paged as PagedEditor, deps, false),
        );
      },
    },
    {
      id: PAGED_EDIT_PASTE_IN_PLACE,
      title: t(M.pasteInPlace),
      category: "Edit",
      when: pasteApplies,
      handler: (paged) =>
        inClipboardOrder(paged, () =>
          pasteClipboard(paged as PagedEditor, deps, true),
        ),
    },
    {
      id: PAGED_EDIT_DUPLICATE,
      title: t(M.duplicate),
      category: "Edit",
      when: clipboardSelectionApplies,
      handler: (paged) =>
        inClipboardOrder(paged, () =>
          duplicateSelection(paged as PagedEditor, deps),
        ),
    },
  ];
}

/** Edit menu rows, after Undo / Redo and before Select all (InDesign's
 *  order: the clipboard group, then Duplicate). */
export const CLIPBOARD_MENU_ITEMS: RouteContribution[] = [
  placed(PAGED_EDIT_CUT, { when: cutOrCopyApplies }),
  placed(PAGED_EDIT_COPY, { when: cutOrCopyApplies }),
  placed(PAGED_EDIT_PASTE, { when: pasteAnywhereApplies }),
  placed(PAGED_EDIT_PASTE_IN_PLACE, { when: pasteApplies }),
  placed(PAGED_EDIT_DUPLICATE, { when: clipboardSelectionApplies }),
];

/** The platform keys (InDesign's defaults), cmd and ctrl twins. Guarded:
 *  with a caret the text's own copy, cut and paste take the keys. */
export const CLIPBOARD_KEYBINDINGS: KeybindingContribution[] = (
  [
    ["x", PAGED_EDIT_CUT, clipboardSelectionApplies],
    ["c", PAGED_EDIT_COPY, clipboardSelectionApplies],
    ["v", PAGED_EDIT_PASTE, pasteApplies],
    ["alt+shift+v", PAGED_EDIT_PASTE_IN_PLACE, pasteApplies],
    ["alt+shift+d", PAGED_EDIT_DUPLICATE, clipboardSelectionApplies],
  ] as const
).flatMap(([key, command, when]) =>
  (["cmd", "ctrl"] as const).map((mod) => ({
    key: `${mod}+${key}`,
    command,
    when,
  })),
);
