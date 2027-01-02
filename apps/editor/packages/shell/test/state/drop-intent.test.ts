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

// What a drop will do (editor ADR 1205, UXI-DND-001 to UXI-DND-004): one
// pure decision from the files, the target under the pointer, the
// document's state and the role.

import { describe, expect, test } from "bun:test";

import {
  resolveDropIntent,
  revalidateDrop,
  type DropFile,
  type DropIntentInput,
  type DropTarget,
} from "../../src/state/drop-intent";

const PAGE: DropTarget = { kind: "page", pageId: "p1" };
const EMPTY_FRAME: DropTarget = {
  kind: "frame",
  element: { kind: "rectangle", id: "r1" },
  pageId: "p1",
  graphic: true,
  hasImage: false,
  locked: false,
};
const PICTURE_FRAME: DropTarget = { ...EMPTY_FRAME, hasImage: true };

const importers: Record<string, string> = {
  ".xlsx": "Spreadsheet",
  ".docx": "Word document",
  ".svg": "SVG",
  ".psd": "Photoshop",
};

function input(
  files: DropFile[],
  target: DropTarget = PAGE,
  extra: Partial<DropIntentInput> = {},
): DropIntentInput {
  return {
    files,
    target,
    needsSave: false,
    role: "editor",
    canPlace: true,
    importer: (f) => {
      const ext = /\.[^.]+$/.exec(f.name ?? "")?.[0]?.toLowerCase() ?? "";
      const title = importers[ext];
      return title ? { title } : null;
    },
    ...extra,
  };
}

const png: DropFile = { name: "photo.png", type: "image/png" };

describe("resolveDropIntent", () => {
  test("UXI-T62: a picture over an empty page is placed, nothing replaced", () => {
    const r = resolveDropIntent(input([png]));
    expect(r.intent).toBe("place");
    expect(r.label).toBe("Place photo.png");
    expect(r.provisional).toBe(false);
  });

  test("a picture over an empty graphic frame goes into THAT frame", () => {
    const r = resolveDropIntent(input([png], EMPTY_FRAME));
    expect(r.intent).toBe("place-in-frame");
    expect(r.frame).toEqual({ kind: "rectangle", id: "r1" });
    expect(r.label).toBe("Place photo.png in this frame");
  });

  test("a picture over a frame that holds one replaces its picture", () => {
    expect(resolveDropIntent(input([png], PICTURE_FRAME)).intent).toBe(
      "replace-frame-content",
    );
  });

  test("a locked frame is not filled: the picture is placed on top", () => {
    const drop = resolveDropIntent(
      input([png], { ...EMPTY_FRAME, locked: true }),
    );
    expect(drop.intent).toBe("place");
    // The ghost says why it does not go into the frame.
    expect(drop.reason).toContain("locked");
  });

  test("a picture on the pasteboard is placed there", () => {
    expect(resolveDropIntent(input([png], { kind: "pasteboard" })).label).toBe(
      "Place photo.png on the pasteboard",
    );
  });

  test("with nothing open, a picture opens as a document (ADR 262)", () => {
    expect(resolveDropIntent(input([png], { kind: "empty" })).intent).toBe(
      "open",
    );
  });

  test("UXI-T63: a document over a dirty document replaces it after the question", () => {
    const r = resolveDropIntent(
      input([{ name: "Annual.idml", type: "" }], PAGE, { needsSave: true }),
    );
    expect(r.intent).toBe("replace-document");
    expect(r.label).toBe("Open Annual.idml in place of this document");
    expect(r.reason).toBe("You will be asked to save your changes first.");
  });

  test("where a document opens beside, it replaces nothing and nothing is asked", () => {
    const r = resolveDropIntent(
      input([{ name: "Annual.idml", type: "" }], PAGE, { beside: true }),
    );
    expect(r.intent).toBe("open");
    expect(r.label).toBe("Open Annual.idml");
    expect(r.reason).toBeNull();
  });

  test("a document with nothing open opens", () => {
    const r = resolveDropIntent(
      input([{ name: "a.paged", type: "" }], { kind: "empty" }),
    );
    expect(r.intent).toBe("open");
  });

  test("a file an importer claims is imported (the importer decides what it adds)", () => {
    const r = resolveDropIntent(
      input([{ name: "budget.xlsx", type: "" }], PAGE),
    );
    expect(r.intent).toBe("import");
    expect(r.label).toBe("Import budget.xlsx (Spreadsheet)");
  });

  test("an SVG is drawn by its importer, never placed as a picture", () => {
    const r = resolveDropIntent(
      input([{ name: "logo.svg", type: "image/svg+xml" }], EMPTY_FRAME),
    );
    expect(r.intent).toBe("import");
  });

  test("UXI-T64: an unsupported file is refused with the reason", () => {
    const r = resolveDropIntent(
      input([{ name: "notes.txt", type: "text/plain" }], PAGE),
    );
    expect(r.intent).toBe("reject");
    expect(r.label).toBe("Paged cannot open .txt files");
    expect(r.reason).toContain("It opens Paged and InDesign (IDML) documents");
  });

  test("several files are refused rather than all but one dropped silently", () => {
    expect(
      resolveDropIntent(input([png, { name: "b.png", type: "image/png" }]))
        .intent,
    ).toBe("reject");
  });

  test("a viewer or a filler drops nothing", () => {
    expect(
      resolveDropIntent(input([png], PAGE, { role: "viewer" })).intent,
    ).toBe("reject");
    expect(
      resolveDropIntent(input([png], PAGE, { role: "filler" })).intent,
    ).toBe("reject");
  });

  test("while dragging, the type decides provisionally; an unknown type promises nothing", () => {
    const picture = resolveDropIntent(
      input([{ name: null, type: "image/jpeg" }], EMPTY_FRAME),
    );
    expect(picture.intent).toBe("place-in-frame");
    expect(picture.provisional).toBe(true);
    for (const type of ["", "application/zip", "text/plain"]) {
      const unknown = resolveDropIntent(input([{ name: null, type }]));
      expect(unknown.provisional).toBe(true);
      expect(unknown.label).toBe("Drop to open or import this file");
      expect(unknown.intent).not.toBe("replace-document");
      expect(unknown.intent).not.toBe("reject");
    }
  });
});

describe("the host's open permission (editor ADR 1253)", () => {
  test("without File ▸ Open, a document, an import and a picture on no page are refused; a picture onto a page still places", () => {
    const closed = { canOpen: false };
    const doc = { name: "other.paged", type: "" };
    for (const [files, target] of [
      [[doc], PAGE],
      [[doc], { kind: "empty" }],
      [[{ name: "sheet.xlsx", type: "" }], PAGE],
      [[png], { kind: "empty" }],
      [[{ name: null, type: "" }], PAGE],
    ] as const)
      expect(
        resolveDropIntent(input([...files], target as DropTarget, closed)),
      ).toMatchObject({
        intent: "reject",
        reason: "This editor does not open files.",
      });
    expect(resolveDropIntent(input([png], PAGE, closed)).intent).toBe("place");
    // Without Place either, a picture is not imported instead.
    expect(
      resolveDropIntent(
        input([{ name: "art.psd", type: "" }], PAGE, {
          canOpen: false,
          canPlace: false,
        }),
      ).intent,
    ).toBe("reject");
  });
});

describe("revalidateDrop (UXI-DND-004)", () => {
  test("a drop on the document the drag saw stands", () => {
    expect(
      revalidateDrop(
        { docId: "d1", context: null },
        { docId: "d1", context: null },
      ),
    ).toBeNull();
  });

  test("another document or context in between refuses the drop", () => {
    expect(
      revalidateDrop(
        { docId: "d1", context: null },
        { docId: "d2", context: null },
      )?.intent,
    ).toBe("reject");
    expect(
      revalidateDrop(
        { docId: "d1", context: null },
        { docId: "d1", context: "paged.sheet" },
      )?.intent,
    ).toBe("reject");
  });
});

describe("an application whose documents are its module's", () => {
  const kind = (open: boolean) => ({
    open,
    opens: (name: string) => name.endsWith(".xlsx"),
    formats: ".xlsx, .csv",
  });
  const drop = (name: string | null, type = "", open = true, extra = {}) =>
    resolveDropIntent({
      files: [{ name, type }],
      target: { kind: "empty" },
      needsSave: true,
      role: "author",
      importer: () => ({ title: "Workbook" }),
      canPlace: true,
      kind: kind(open),
      ...extra,
    });

  test("its own file opens in place of the open one, which is asked about", () => {
    expect(drop("plan.xlsx")).toMatchObject({
      intent: "replace-document",
      reason: "You will be asked to save your changes first.",
    });
    expect(drop("plan.xlsx", "", false)).toMatchObject({
      intent: "open",
      reason: null,
    });
  });

  test("a picture has no page to go on: it is refused, with what opens", () => {
    expect(drop("photo.png", "image/png")).toMatchObject({
      intent: "reject",
      label: "This editor cannot open photo.png",
      reason: "It opens .xlsx, .csv.",
    });
  });

  test("a file that goes into the open document is taken, as its module says", () => {
    const takes = {
      label: "Put the picture on the sheet",
      accepts: (f: { name: string | null; type: string }) =>
        f.type === "image/png",
    };
    const extra = (open: boolean) => ({ kind: { ...kind(open), takes } });
    expect(drop("photo.png", "image/png", true, extra(true))).toEqual({
      intent: "take",
      label: "Put the picture on the sheet",
      reason: null,
      provisional: false,
    });
    // While it is dragged, and where the host withholds Open: nothing opens.
    expect(drop(null, "image/png", true, extra(true))).toMatchObject({
      intent: "take",
      provisional: true,
    });
    expect(
      drop("photo.png", "image/png", true, { ...extra(true), canOpen: false })
        .intent,
    ).toBe("take");
    // Another file, no document to take it, and someone who only reads.
    expect(drop("plan.xlsx", "", true, extra(true)).intent).toBe(
      "replace-document",
    );
    expect(drop("photo.png", "image/png", false, extra(false)).intent).toBe(
      "reject",
    );
    expect(
      drop("photo.png", "image/png", true, { ...extra(true), role: "viewer" })
        .intent,
    ).toBe("reject");
  });

  test("before the name is known the drop decides; a host that withholds Open closes it", () => {
    expect(drop(null, "image/png").provisional).toBe(true);
    expect(drop("plan.xlsx", "", true, { canOpen: false }).intent).toBe(
      "reject",
    );
  });
});
