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

// Allow network access? (D-03, editor ADR 264; Direct Layout 13.24): two
// editors on one page, each with its own consent backend and prompt. The
// prompt names the requester, each origin and how long a grant lasts;
// every origin starts unchecked and Deny starts with focus. A grant made
// in one editor for the session reaches neither the other editor, the
// origin left unchecked, nor the next session.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  createEditorScope,
  EditorScopeProvider,
  setEditorStorage,
  type StorageAdapter,
} from "@paged-media/shell";
import type { ConsentResult } from "@paged-media/plugin-api";

import { ConsentDialog } from "../../src/plugins/ConsentDialog";
import { createEditorConsentBackend } from "../../src/plugins/plugin-consent";

afterEach(() => cleanup());

const PLUGIN = "media.paged.data";
const OPEN = "https://data.example.org";
const BLOCKED = "https://tracker.example.net";

/** This browser's storage, shared by the editors on the page. */
function memoryStorage(): StorageAdapter & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** An editor's scope over the page's storage. */
function scopeOver(storage: StorageAdapter) {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  return scope;
}

/** An editor on the page: its scope, its consent backend, its prompt in
 *  its own root. */
function editor(storage: StorageAdapter, name: string) {
  const scope = scopeOver(storage);
  const consent = createEditorConsentBackend({ scope });
  const root = document.createElement("div");
  root.dataset.editor = name;
  document.body.append(root);
  render(
    <EditorScopeProvider scope={scope}>
      <ConsentDialog controller={consent.controller} />
    </EditorScopeProvider>,
    { container: root },
  );
  return { consent, root };
}

const dialogs = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="consent-dialog"]'),
];

describe("Direct Layout 13.24: Allow network access?", () => {
  test("DL-13.24 — one origin allowed for the first editor's session reaches neither the second editor, the unchecked origin nor a reopened session", async () => {
    const storage = memoryStorage();
    const first = editor(storage, "first");
    const second = editor(storage, "second");

    // The first editor asks.
    let asked!: Promise<ConsentResult>;
    await act(async () => {
      asked = first.consent.backend.request(
        [OPEN, BLOCKED],
        "Read live prices",
        PLUGIN,
      );
    });
    const [dialog] = dialogs();
    expect(dialogs()).toHaveLength(1);
    expect(
      dialog!.querySelector('[data-testid="consent-requester"]')?.textContent,
    ).toBe(`Requested by ${PLUGIN}`);
    const boxes = [
      ...dialog!.querySelectorAll<HTMLInputElement>(
        '[data-testid="consent-origin"]',
      ),
    ];
    expect(boxes.map((b) => [b.dataset.origin, b.checked])).toEqual([
      [OPEN, false],
      [BLOCKED, false],
    ]);
    // Deny starts with focus; the grant lasts until the document closes.
    expect(document.activeElement?.getAttribute("data-testid")).toBe(
      "consent-deny",
    );
    const session = dialog!.querySelector<HTMLInputElement>(
      '[data-testid="consent-session"]',
    )!;
    expect(session.checked).toBe(true);
    expect(
      dialog!.querySelector<HTMLInputElement>(
        '[data-testid="consent-remember"]',
      )?.disabled,
    ).toBe(true);

    // One origin is allowed, for this session.
    await act(async () => {
      fireEvent.click(boxes[0]!);
    });
    const allow = dialog!.querySelector<HTMLElement>(
      '[data-testid="consent-allow"]',
    )!;
    expect(allow.textContent).toBe("Allow 1");
    await act(async () => {
      fireEvent.click(allow);
    });
    expect(await asked).toEqual({
      granted: [OPEN],
      denied: [BLOCKED],
      remembered: false,
    });
    expect(dialogs()).toHaveLength(0);
    expect(first.consent.backend.grants!(PLUGIN)).toEqual([OPEN]);

    // The second editor holds nothing: its request asks its own person.
    expect(second.consent.backend.grants!(PLUGIN)).toEqual([]);
    let secondAsked!: Promise<ConsentResult>;
    await act(async () => {
      secondAsked = second.consent.backend.request([OPEN], "Read", PLUGIN);
    });
    expect(dialogs()).toHaveLength(1);
    expect(second.root.ownerDocument).toBe(document);
    // Escape denies it; the first editor's grant stays.
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    });
    expect(await secondAsked).toEqual({
      granted: [],
      denied: [OPEN],
      remembered: false,
    });
    expect(first.consent.backend.grants!(PLUGIN)).toEqual([OPEN]);

    // A reopened session holds nothing, and nothing was stored.
    const reopened = createEditorConsentBackend({
      scope: scopeOver(storage),
    });
    expect(reopened.backend.grants!(PLUGIN)).toEqual([]);
    expect(storage.map.size).toBe(0);
  });
});
