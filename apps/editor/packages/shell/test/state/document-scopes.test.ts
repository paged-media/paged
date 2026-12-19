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

// The stores of several open documents (editor ADR 1250, decision 4): a
// document key is one store per document, the editor's scope answers it
// from the document on screen, and an editor key is one for all of them.

import { describe, expect, test } from "bun:test";

import { distinctNames } from "../../src/state/documents/names";
import {
  createDocumentScope,
  createEditorScope,
  createValueStore,
  documentScoped,
  documentScopeOf,
  editorScopeOf,
  isActiveDocumentScope,
  scoped,
  setActiveDocumentScope,
} from "../../src/state/editor-scope";

const DOCUMENT = documentScoped("test.document", () => createValueStore(0));
const EDITOR = scoped("test.editor", () => createValueStore(0));

describe("document scopes", () => {
  test("each document has a store of its own; the editor answers with the one on screen", () => {
    const editor = createEditorScope();
    const a = documentScopeOf(editor);
    const b = createDocumentScope(editor);
    a.get(DOCUMENT).set(1);
    b.get(DOCUMENT).set(2);
    expect(editor.get(DOCUMENT).get()).toBe(1);
    setActiveDocumentScope(editor, b);
    expect(editor.get(DOCUMENT).get()).toBe(2);
    expect(a.get(DOCUMENT).get()).toBe(1);
    expect([isActiveDocumentScope(a), isActiveDocumentScope(b)]).toEqual([
      false,
      true,
    ]);
  });

  test("an editor key is the editor's from every document, and work that awaits keeps the document it began on", () => {
    const editor = createEditorScope();
    const a = documentScopeOf(editor);
    const b = createDocumentScope(editor);
    expect(a.get(EDITOR)).toBe(b.get(EDITOR));
    expect(editorScopeOf(b)).toBe(editor);
    // Taken before the switch: A's for good.
    const began = documentScopeOf(editor);
    setActiveDocumentScope(editor, b);
    began.get(DOCUMENT).set(9);
    expect(editor.get(DOCUMENT).get()).toBe(0);
    expect(a.get(DOCUMENT).get()).toBe(9);
  });
});

describe("the names of open documents", () => {
  const names = (list: [key: string, name: string][]) => {
    const own = new Map(list);
    return Object.fromEntries(
      distinctNames(
        list.map(([key]) => ({ key, opened: Number(key) })),
        (key) => own.get(key)!,
      ),
    );
  };

  test("the one opened first keeps the bare name, whatever the order of the tabs", () => {
    expect(
      names([
        ["3", "Cover"],
        ["1", "Cover"],
        ["2", "Back"],
      ]),
    ).toEqual({ 1: "Cover", 2: "Back", 3: "Cover (2)" });
  });

  test("a number that is another document's own name is passed over", () => {
    expect(
      names([
        ["1", "Cover"],
        ["2", "Cover (2)"],
        ["3", "Cover"],
        ["4", "Cover"],
      ]),
    ).toEqual({ 1: "Cover", 2: "Cover (2)", 3: "Cover (3)", 4: "Cover (4)" });
  });
});
