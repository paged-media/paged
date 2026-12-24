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

// File ▸ Save names the working destination (the Direct Layout brief's
// 08.01), and a copy, of either kind, leaves it where it was.

import { describe, expect, test } from "bun:test";

import {
  commitOpenedFile,
  createEditorScope,
  saveTargetOf,
  setDownloadDestination,
  setLibraryDestination,
  setOpenFileHandle,
  setSaveDoors,
  type WritableFileHandle,
} from "@paged-media/shell";

import { saveLabel } from "../../../src/commands/app/file";

const handle = (name: string): WritableFileHandle => ({
  name,
  createWritable: async () => ({
    write: async () => undefined,
    close: async () => undefined,
  }),
});

describe("File ▸ Save names where it saves (08.01)", () => {
  test("the file, the library, the first save's question, or plain Save", () => {
    const scope = createEditorScope();
    const editor = { scope, document: { handle: { pageCount: 1 } } };
    // A new document: its first save asks where it goes.
    expect(saveLabel(editor)).toBe("Save as .paged…");
    expect(saveTargetOf(scope)).toEqual({ kind: "ask", source: null });
    // So does an imported source's.
    commitOpenedFile(scope, { file: new File([], "brochure.idml") });
    expect(saveLabel(editor)).toBe("Save as .paged…");
    // A file it writes back to.
    setOpenFileHandle(scope, handle("brochure.paged"));
    expect(saveLabel(editor)).toBe("Save to brochure.paged");
    // The library, chosen as the only destination.
    setLibraryDestination(scope);
    expect(saveLabel(editor)).toBe("Save to this browser's library");
    // A document opened from the library saves there.
    commitOpenedFile(scope, { file: new File([], "a.paged"), library: true });
    expect(saveLabel(editor)).toBe("Save to this browser's library");
    // Where the browser can only download, once answered: plain Save.
    commitOpenedFile(scope, { file: null });
    setDownloadDestination(scope);
    expect(saveLabel(editor)).toBeNull();
    expect(saveTargetOf(scope)).toEqual({ kind: "download" });
    // An embedding host stores the document, whatever it was opened from.
    commitOpenedFile(scope, { file: new File([], "brochure.idml") });
    setSaveDoors(scope, {
      hostStores: true,
      retry: async () => undefined,
      overwrite: async () => undefined,
      saveCopy: async () => undefined,
      toLibrary: async () => undefined,
    });
    expect(saveTargetOf(scope)).toEqual({ kind: "host" });
    expect(saveLabel(editor)).toBeNull();
    // No document: plain Save.
    expect(saveLabel({ scope, document: { handle: null } })).toBeNull();
  });
});
