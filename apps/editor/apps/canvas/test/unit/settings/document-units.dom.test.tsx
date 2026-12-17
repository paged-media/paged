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

// Setting `paged.units` (packages/ui inputs/document-unit.ts, editor ADR
// 245): the unit geometry lengths are shown and read in, points by
// default, persisted under `paged.units` in the editor's storage (the
// page's localStorage for the page entry; the host's for an embed, never
// the page's). Each editor keeps its own. One formatter and one parser: a
// bare number is in the unit, a typed unit converts.

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";
import {
  createEditorScope,
  documentUnitStore,
  EditorDocumentUnitProvider,
  EditorScopeProvider,
  memoryStorage,
  setEditorStorage,
  type EditorScope,
} from "@paged-media/shell";
import {
  formatLength,
  formatLengthPair,
  parseLengthText,
  useDocumentUnit,
  useDocumentUnitStore,
} from "@paged-media/ui";

const KEY = "paged.units";

/** A page entry's editor: its storage is the page's localStorage. */
let scope: EditorScope;
beforeEach(() => {
  localStorage.clear();
  scope = createEditorScope();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const within =
  (s: EditorScope) =>
  ({ children }: { children: ReactNode }) => (
    <EditorScopeProvider scope={s}>
      <EditorDocumentUnitProvider>{children}</EditorDocumentUnitProvider>
    </EditorScopeProvider>
  );

describe("setting paged.units", () => {
  test("defaults to points", () => {
    covers("setting:paged.units");
    expect(documentUnitStore(scope).get()).toBe("pt");
    expect(formatLength(36, documentUnitStore(scope).get())).toBe("36 pt");
  });

  test("a choice is persisted, survives a reload, and re-renders its readers", () => {
    covers("setting:paged.units");
    const { result } = renderHook(
      () => ({ unit: useDocumentUnit(), store: useDocumentUnitStore() }),
      { wrapper: within(scope) },
    );
    act(() => result.current.store.set("mm"));
    expect(result.current.unit).toBe("mm");
    expect(localStorage.getItem(KEY)).toBe("mm");
    // What a reload does: a new editor reads the stored unit.
    const reloaded = documentUnitStore(createEditorScope()).get();
    expect(reloaded).toBe("mm");
    expect(formatLength(72 / 2.54, reloaded)).toBe("10 mm");
  });

  test("a stored value that is not a unit reads as points, and is never written", () => {
    covers("setting:paged.units");
    localStorage.setItem(KEY, "furlongs");
    const store = documentUnitStore(scope);
    expect(store.get()).toBe("pt");
    store.set("furlongs");
    expect(store.get()).toBe("pt");
    expect(localStorage.getItem(KEY)).toBe("furlongs");
  });

  test("each editor keeps its own unit; an embedded editor never touches the page's storage", () => {
    covers("setting:paged.units");
    const embedded = createEditorScope();
    setEditorStorage(embedded, memoryStorage());
    const page = renderHook(() => useDocumentUnit(), {
      wrapper: within(scope),
    });
    const embed = renderHook(
      () => ({ unit: useDocumentUnit(), store: useDocumentUnitStore() }),
      { wrapper: within(embedded) },
    );
    act(() => embed.result.current.store.set("in"));
    expect(embed.result.current.unit).toBe("in");
    expect(page.result.current).toBe("pt");
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("a field outside any editor shows points, and a choice there is not kept", () => {
    covers("setting:paged.units");
    const { result } = renderHook(() => ({
      unit: useDocumentUnit(),
      store: useDocumentUnitStore(),
    }));
    act(() => result.current.store.set("mm"));
    expect(result.current.unit).toBe("pt");
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe("one length parser and formatter", () => {
  test("a bare number is in the unit, a typed unit converts", () => {
    covers("setting:paged.units");
    expect(parseLengthText("12", "pt")).toBe(12);
    expect(parseLengthText("10", "mm")).toBeCloseTo(28.3465, 3);
    expect(parseLengthText("10mm", "pt")).toBeCloseTo(28.3465, 3);
    expect(parseLengthText("0.5 in", "mm")).toBe(36);
    expect(parseLengthText("6p", "pt")).toBe(72);
    expect(parseLengthText("1 pc", "pt")).toBe(12);
    expect(parseLengthText("12,5pt", "mm")).toBe(12.5);
    expect(parseLengthText("abc", "pt")).toBeNull();
    expect(parseLengthText("10 furlongs", "pt")).toBeNull();
  });

  test("sizes read in the unit once", () => {
    covers("setting:paged.units");
    expect(formatLengthPair(612, 792, "pt")).toBe("612 × 792 pt");
    expect(formatLengthPair(595.276, 841.89, "mm")).toBe("210 × 297 mm");
    expect(formatLengthPair(612, 792, "in")).toBe("8.5 × 11 in");
  });
});
