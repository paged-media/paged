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

// What a file dropped on the canvas will do (editor ADR 1205; interaction
// spec UXI-DND-001 to UXI-DND-004, UXI-FIL-001; the UX strategy's §6.3;
// UX audit F-40). A PURE function of the files, the target under the
// pointer, the document's state and the session's role; the drop zone asks
// it on every drag-over (to show the label before the drop) and again on
// the drop (to do exactly what the label said).
//
//   place                  a picture on a page or the pasteboard: a new frame
//                          where it lands (ADR 258)
//   place-in-frame         a picture over an empty graphic frame: into THAT
//                          frame, the one under the pointer
//   replace-frame-content  a picture over a frame that holds one: its picture
//                          is replaced
//   import                 a file an importer claims, with a document open:
//                          the importer decides what it adds (one that opens
//                          a document asks the replace question itself)
//   take                   the open document of an application takes the
//                          file in, as its module says (editor ADR 1266)
//   open                   nothing is open: the file becomes the document
//   replace-document       a document file with a document open: it opens
//                          in place of this one, after the replace question
//                          (ADR 230, UXI-DND-003)
//   reject                 nothing happens, and the reason says why
//
// While dragging, the browser shows a file's type but not its name; an
// intent decided without the name is `provisional` and the drop decides it
// again from the name.

import { pictureFormatOf } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { DROP } from "./messages";

export type DropIntentKind =
  | "place"
  | "place-in-frame"
  | "replace-frame-content"
  | "import"
  | "take"
  | "open"
  | "replace-document"
  | "reject";

/** A dragged file: its name once dropped (null while dragging), its type
 *  as the browser reports it ("" when it does not know). */
export interface DropFile {
  readonly name: string | null;
  readonly type: string;
}

/** What is under the pointer. */
export type DropTarget =
  /** No document is open: the empty canvas. */
  | { readonly kind: "empty" }
  | { readonly kind: "page"; readonly pageId: string }
  | { readonly kind: "pasteboard" }
  | {
      readonly kind: "frame";
      readonly element: { readonly kind: string; readonly id: string };
      readonly pageId: string;
      /** A graphic frame (rectangle, oval, polygon) a picture can fill. */
      readonly graphic: boolean;
      readonly hasImage: boolean;
      readonly locked: boolean;
    };

export interface DropIntentInput {
  readonly files: readonly DropFile[];
  readonly target: DropTarget;
  /** The open document must be saved before it is replaced. */
  readonly needsSave: boolean;
  /** A document opens beside the one on screen (editor ADR 1250), which
   *  stays open with its changes. Absent: it takes its place. */
  readonly beside?: boolean;
  readonly role: "author" | "editor" | "filler" | "viewer";
  /** The importer that claims a file, if any (by name, else by type). */
  readonly importer: (file: DropFile) => { readonly title: string } | null;
  /** A picture can be placed (the Place command is registered and
   *  offered). */
  readonly canPlace: boolean;
  /** The files are the Place command's own: artwork goes into a frame as
   *  a picture does. */
  readonly placing?: boolean;
  /** A file may be opened or imported: the editor offers File ▸ Open. A
   *  host that withholds it closes this door too (editor ADR 1253).
   *  Absent: it may. */
  readonly canOpen?: boolean;
  /** An application whose documents are its module's (editor ADR 1266):
   *  there is no page to place anything on, and it opens its own files. */
  readonly kind?: DropKind | null;
}

export interface DropKind {
  /** A document of it is open. */
  readonly open: boolean;
  readonly opens: (fileName: string) => boolean;
  /** What it opens, as a person reads it: ".xlsx, .csv". */
  readonly formats: string;
  /** What goes into its open document (`DocumentKindContribution.takes`). */
  readonly takes?: {
    readonly label: string;
    accepts(file: DropFile): boolean;
  };
}

/** What `kind` does with a dropped file: open it, or say what it opens.
 *  Without the file's name the drop decides. */
function resolveKindDrop(
  kind: DropKind,
  name: string | null,
  needsSave: boolean,
): DropIntent {
  const replaces = {
    intent: kind.open ? ("replace-document" as const) : ("open" as const),
    reason: kind.open && needsSave ? t(DROP.askFirst) : null,
  };
  if (name === null)
    return { ...replaces, label: t(DROP.openUnnamed), provisional: true };
  if (kind.opens(name))
    return {
      ...replaces,
      label: t(kind.open ? DROP.replace : DROP.open, { name }),
      provisional: false,
    };
  return reject(
    t(DROP.kindNotOpened, { name }),
    t(DROP.kindOpens, { formats: kind.formats }),
  );
}

export interface DropIntent {
  readonly intent: DropIntentKind;
  /** The frame that takes the picture (place-in-frame,
   *  replace-frame-content). */
  readonly frame?: { readonly kind: string; readonly id: string };
  /** What the drop will do, as the ghost label says it. */
  readonly label: string;
  /** Why a drop is refused, or what the user will be asked first. */
  readonly reason: string | null;
  /** Decided from the file's type alone; the drop decides from its name. */
  readonly provisional: boolean;
}

const DOCUMENT_EXTENSIONS = /\.(paged|idml)$/i;
const DOCUMENT_TYPES = new Set([
  "application/x-paged+zip",
  "application/vnd.adobe.indesign-idml-package",
]);

/** The file's extension, lowercased with its dot, or "". */
export function extensionOf(name: string | null): string {
  const m = name ? /\.[^./\\]+$/.exec(name) : null;
  return m ? m[0].toLowerCase() : "";
}

/** A picture a drop places (ADR 258), by the engine's list (engine ADR
 *  1537). Artwork (a PDF, an EPS, an SVG, a DXF) is not one: its importer
 *  opens it or draws it. The Place command places both (`placing`). */
export function isPicture(file: DropFile, placing = false): boolean {
  const format = pictureFormatOf(file.name ?? "", file.type);
  if (!format) return false;
  return placing ? format.inAFrame : !format.asItems;
}

/** A file the engine opens as a document itself (`.paged`, `.idml`). */
export function isDocumentFile(file: DropFile): boolean {
  if (file.name && DOCUMENT_EXTENSIONS.test(file.name)) return true;
  return DOCUMENT_TYPES.has(file.type);
}

const reject = (label: string, reason: string | null = null): DropIntent => ({
  intent: "reject",
  label,
  reason,
  provisional: false,
});

/** What dropping `input.files` on `input.target` will do. */
export function resolveDropIntent(input: DropIntentInput): DropIntent {
  const { files, target } = input;
  if (files.length === 0) return reject(t(DROP.nothing));
  if (files.length > 1)
    return reject(t(DROP.oneAtATime), t(DROP.oneAtATimeReason));
  if (input.role === "viewer")
    return reject(t(DROP.cannotDrop), t(DROP.readOnly));
  if (input.role === "filler")
    return reject(t(DROP.cannotDrop), t(DROP.fillerRole));
  const file = files[0]!;
  const opens = input.canOpen ?? true;
  const closed = () => reject(t(DROP.cannotDrop), t(DROP.notPermitted));
  const open = target.kind !== "empty";
  const named = file.name !== null;
  const name = file.name ?? "";

  if (input.kind?.open && input.kind.takes?.accepts(file))
    return {
      intent: "take",
      label: input.kind.takes.label,
      reason: null,
      provisional: !named,
    };
  if (input.kind)
    return opens
      ? resolveKindDrop(input.kind, file.name, input.needsSave)
      : closed();

  if (isPicture(file, input.placing)) {
    if (!open && !opens) return closed();
    if (!open)
      return {
        intent: "open",
        label: named
          ? t(DROP.openPicture, { name })
          : t(DROP.openPictureUnnamed),
        reason: null,
        provisional: !named,
      };
    if (!input.canPlace) {
      const importer = opens ? input.importer(file) : null;
      if (importer)
        return {
          intent: "import",
          label: named
            ? t(DROP.importWith, { name, importer: importer.title })
            : t(DROP.importUnnamed),
          reason: null,
          provisional: !named,
        };
      return reject(t(DROP.cannotPlace), t(DROP.noPlace));
    }
    if (target.kind === "frame" && target.graphic && !target.locked) {
      return target.hasImage
        ? {
            intent: "replace-frame-content",
            frame: target.element,
            label: t(DROP.replacePicture),
            reason: null,
            provisional: !named,
          }
        : {
            intent: "place-in-frame",
            frame: target.element,
            label: named
              ? t(DROP.placeInFrame, { name })
              : t(DROP.placeInFrameUnnamed),
            reason: null,
            provisional: !named,
          };
    }
    return {
      intent: "place",
      label:
        target.kind === "pasteboard"
          ? named
            ? t(DROP.placeOnPasteboard, { name })
            : t(DROP.placeUnnamed)
          : named
            ? t(DROP.place, { name })
            : t(DROP.placeUnnamed),
      reason:
        target.kind === "frame" && target.graphic && target.locked
          ? t(DROP.lockedFrame)
          : null,
      provisional: !named,
    };
  }

  if (isDocumentFile(file)) {
    if (!opens) return closed();
    if (!open || input.beside)
      return {
        intent: "open",
        label: named ? t(DROP.open, { name }) : t(DROP.openUnnamed),
        reason: null,
        provisional: !named,
      };
    return {
      intent: "replace-document",
      label: named ? t(DROP.replace, { name }) : t(DROP.replaceUnnamed),
      reason: input.needsSave ? t(DROP.askFirst) : null,
      provisional: !named,
    };
  }

  if (!opens) return closed();
  const importer = input.importer(file);
  if (importer) {
    if (!open)
      return {
        intent: "open",
        label: named ? t(DROP.open, { name }) : t(DROP.openUnnamed),
        reason: null,
        provisional: !named,
      };
    return {
      intent: "import",
      label: named
        ? t(DROP.importWith, { name, importer: importer.title })
        : t(DROP.importUnnamed),
      reason: input.needsSave ? t(DROP.importMayAsk) : null,
      provisional: !named,
    };
  }

  // While dragging, a file nothing claims by its type may still be claimed
  // by its name (a `.idml` the platform calls application/zip, a `.csv`
  // whose importer lists no type): the drop decides, and the label promises
  // nothing it cannot keep. Only a named file is refused.
  if (!named)
    return {
      intent: open ? "import" : "open",
      label: t(DROP.decideOnDrop),
      reason: open && input.needsSave ? t(DROP.importMayAsk) : null,
      provisional: true,
    };

  const ext = extensionOf(file.name);
  return reject(
    ext
      ? t(DROP.unsupported, { ext })
      : named
        ? t(DROP.unsupportedNamed, { name })
        : t(DROP.unsupportedType),
    t(DROP.unsupportedReason),
  );
}

/** What the drop zone knew when the drag began, to revalidate on the
 *  drop (UXI-DND-004). */
export interface DropEpoch {
  /** The open document (its engine id), or null. */
  readonly docId: string | null;
  /** The active edit context, or null. */
  readonly context: string | null;
}

/** A drop that lands on another document or context than the one the
 *  drag-over showed is refused: its label described a different state. */
export function revalidateDrop(
  dragged: DropEpoch,
  dropped: DropEpoch,
): DropIntent | null {
  if (dragged.docId !== dropped.docId || dragged.context !== dropped.context)
    return reject(t(DROP.changed), t(DROP.changedReason));
  return null;
}
