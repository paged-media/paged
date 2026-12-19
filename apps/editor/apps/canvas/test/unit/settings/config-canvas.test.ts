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

// The app's stored choices in the configuration inventory (Direct Layout
// ST, the brief's ch34), one test each: kept under its key in the editor's
// own storage (a recording adapter, never the page's storage), whose it is,
// the reset that restores it and the user data no reset touches, and the
// behaviour chapter 34 gives it.

import { describe, expect, test } from "bun:test";

import type { DocumentEntry } from "@paged-media/repository";
import {
  createEditorScope,
  directoryEntry,
  planReset,
  applyReset,
  setEditorStorage,
  setLibrary,
  settingBinding,
  type EditorScope,
  type StorageAdapter,
} from "@paged-media/shell";

import {
  INSPECTOR_DISCLOSURE_SETTING,
  isStoredDisclosure,
} from "../../../src/panels/inspector/inspector-disclosure";
import {
  GUIDE_PREFS_KEY,
  readGuidePrefs,
  writeGuidePrefs,
} from "../../../src/playground/guide-prefs";
import {
  LAST_DOCUMENT_KEY,
  readLastDocument,
  reopenLastDocument,
} from "../../../src/document/session-continuity";
import {
  EXPORT_IMAGE_SETTING,
  setImageSettings,
} from "../../../src/panels/output/export-targets";

/** A store that remembers every key written to it. */
function recordingStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const touched: string[] = [];
  const adapter: StorageAdapter = {
    persistent: true,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      touched.push(key);
      data.set(key, value);
    },
    removeItem: (key) => {
      touched.push(key);
      data.delete(key);
    },
  };
  return { adapter, data, touched };
}

function editorOn(adapter: StorageAdapter): EditorScope {
  const scope = createEditorScope();
  setEditorStorage(scope, adapter);
  return scope;
}

function expectEntry(
  id: string,
  contract: {
    scope: string;
    section: string | null;
    resetGroup: string | null;
    protected: boolean;
  },
): void {
  const e = directoryEntry(id)!;
  expect({
    id,
    storage: e.storage,
    key: e.key,
    scope: e.scope,
    section: e.section,
    resetGroup: e.resetGroup,
    protected: e.protected,
  }).toEqual({ id, storage: "localStorage", key: id, ...contract });
}

const GROUPS = ["appearance", "workspace", "keyboard", "units", "guides"];

/** `id`, changed in `scope`, is in its group's reset (with its key) and
 *  in no other; the reset leaves it unstored. */
function expectResetForgets(scope: EditorScope, id: string, group: string) {
  for (const other of [...GROUPS, "stored", "aids", "display", "history"])
    if (other !== group)
      expect(planReset(scope, other).rows.map((r) => r.entry.id)).not.toContain(
        id,
      );
  const plan = planReset(scope, group, [id]);
  expect(plan.rows.map((r) => r.entry.id)).toEqual([id]);
  expect(plan.keys).toEqual([id]);
  applyReset(scope, plan);
  expect(settingBinding(id)!.isSet!(scope)).toBe(false);
}

describe("the configuration inventory: stored choices of the app", () => {
  test("DL-C-paged.inspector.disclosure.v1 — sections are remembered per inspector kind in the editor's storage, a malformed record is refused, and the stored-choices reset opens them by level again", () => {
    expectEntry("paged.inspector.disclosure.v1", {
      scope: "app",
      section: "stored",
      resetGroup: "stored",
      protected: false,
    });
    const bad = recordingStorage({
      "paged.inspector.disclosure.v1": '{"text":{"stroke":"open"}}',
    });
    expect(INSPECTOR_DISCLOSURE_SETTING.stored(editorOn(bad.adapter))).toBe(
      false,
    );
    expect(isStoredDisclosure({ text: { stroke: true } })).toBe(true);
    const s = recordingStorage();
    const a = editorOn(s.adapter);
    INSPECTOR_DISCLOSURE_SETTING.write(a, {
      text: { stroke: true },
      image: { stroke: false },
    });
    expect(s.touched).toEqual(["paged.inspector.disclosure.v1"]);
    // Per kind: text and image keep their own state for one section id.
    const read = INSPECTOR_DISCLOSURE_SETTING.read(editorOn(s.adapter));
    expect(read.text!.stroke).toBe(true);
    expect(read.image!.stroke).toBe(false);
    expect(
      INSPECTOR_DISCLOSURE_SETTING.stored(editorOn(recordingStorage().adapter)),
    ).toBe(false);
    expectResetForgets(a, "paged.inspector.disclosure.v1", "stored");
    expect(s.data.has("paged.inspector.disclosure.v1")).toBe(false);
  });

  test("DL-C-paged.demoGuide.v1 — the guide's corner, pill and script are remembered apart from each other in the editor's storage, and the hints reset forgets them", () => {
    expectEntry("paged.demoGuide.v1", {
      scope: "app",
      section: "hints",
      resetGroup: "keyboard",
      protected: false,
    });
    const s = recordingStorage({
      [GUIDE_PREFS_KEY]: '{"side":"right","collapsed":"maybe"}',
    });
    const a = editorOn(s.adapter);
    // Field by field: the corner is kept though the pill's state is not.
    expect(readGuidePrefs(a)).toEqual({ side: "right" });
    writeGuidePrefs(a, { collapsed: true, side: "right", script: false });
    expect(s.touched).toEqual([GUIDE_PREFS_KEY]);
    expect(readGuidePrefs(editorOn(s.adapter))).toEqual({
      collapsed: true,
      side: "right",
      script: false,
    });
    expect(readGuidePrefs(editorOn(recordingStorage().adapter))).toEqual({});
    expectResetForgets(a, GUIDE_PREFS_KEY, "keyboard");
    expect(readGuidePrefs(a)).toEqual({});
  });

  test("DL-C-paged.session.lastDocument.v1 — the document open last is kept in the editor's storage, checked against the library before it is reopened, and forgotten by the stored-choices reset", async () => {
    expectEntry("paged.session.lastDocument.v1", {
      scope: "app",
      section: "stored",
      resetGroup: "stored",
      protected: false,
    });
    const s = recordingStorage({
      [LAST_DOCUMENT_KEY]: JSON.stringify({ id: "gone" }),
    });
    const a = editorOn(s.adapter);
    const kept: DocumentEntry = {
      id: "d1",
      name: "Annual",
      createdAt: 0,
      updatedAt: 1,
      head: "c",
    };
    setLibrary(a, { list: async () => [kept] } as never);
    // The destination is checked first: a document the library lost is
    // not opened, and the choice is forgotten.
    const paged = { scope: a, document: { handle: null } } as never;
    expect(await reopenLastDocument(paged)).toBe(false);
    expect(readLastDocument(a)).toBeNull();
    expect(s.touched).toEqual([LAST_DOCUMENT_KEY]);
    settingBinding(LAST_DOCUMENT_KEY)!.set(a, { id: "d1", open: ["d1"] });
    expect(JSON.parse(s.data.get(LAST_DOCUMENT_KEY)!)).toEqual({ id: "d1" });
    expect(readLastDocument(editorOn(recordingStorage().adapter))).toBeNull();
    expectResetForgets(a, LAST_DOCUMENT_KEY, "stored");
    expect(s.data.has(LAST_DOCUMENT_KEY)).toBe(false);
    // The library itself is user data: no reset lists it.
    expect(planReset(a, "all").keys).not.toContain("paged.library");
  });

  test("DL-C-paged.export.image.v1 — the image choices are kept in the editor's storage apart from the PDF's, and resetting them leaves the PDF's", () => {
    expectEntry("paged.export.image.v1", {
      scope: "app",
      section: "stored",
      resetGroup: "stored",
      protected: false,
    });
    const pdf = '{"standard":"pdf17","cropMarks":true}';
    const s = recordingStorage({ "paged.exportPdf.options.v1": pdf });
    const a = editorOn(s.adapter);
    setImageSettings(a, { dpi: 300, format: "jpeg" });
    expect(s.touched).toEqual(["paged.export.image.v1"]);
    expect(EXPORT_IMAGE_SETTING.read(editorOn(s.adapter)).dpi).toBe(300);
    expect(
      EXPORT_IMAGE_SETTING.read(editorOn(recordingStorage().adapter)).dpi,
    ).toBe(150);
    expectResetForgets(a, "paged.export.image.v1", "stored");
    expect(s.data.get("paged.exportPdf.options.v1")).toBe(pdf);
    // The panel's own value followed at once: what it writes next is the
    // default, not the choice the reset removed.
    setImageSettings(a, {});
    expect(EXPORT_IMAGE_SETTING.read(a).dpi).toBe(150);
  });
});
