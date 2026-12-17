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

// Settings ▸ Interface language (Direct Layout ST, the brief's 12.08): the
// language the editor shows, where it came from, and the choice kept under
// `paged.locale`, which applies when the editor next opens, never by
// reloading the open document.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";
import {
  createEditorScope,
  EditorScopeProvider,
  pageStorage,
  setEditorStorage,
} from "@paged-media/shell";

// The app's German catalogue, as the editor registers it.
import "../../src/app/strings";
import { chooseLocale } from "../../src/app/locale";
import { LanguagePage } from "../../src/settings/language-page";

/** Point the page at `url` (happy-dom starts at about:blank). */
const openAt = (url: string) =>
  (
    window as unknown as { happyDOM: { setURL(u: string): void } }
  ).happyDOM.setURL(url);

const realLanguages = Object.getOwnPropertyDescriptor(
  Navigator.prototype,
  "languages",
);
const browserSpeaks = (languages: string[]) =>
  Object.defineProperty(navigator, "languages", {
    configurable: true,
    get: () => languages,
  });

beforeEach(() => {
  localStorage.clear();
  browserSpeaks(["de-DE", "de"]);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  openAt("http://localhost/");
  setActiveStrings(createStrings());
  delete (navigator as { languages?: unknown }).languages;
  if (realLanguages)
    Object.defineProperty(Navigator.prototype, "languages", realLanguages);
});

function mountPage() {
  const scope = createEditorScope();
  setEditorStorage(scope, pageStorage());
  const view = render(
    <EditorScopeProvider scope={scope}>
      <LanguagePage />
    </EditorScopeProvider>,
  );
  return { scope, view };
}

const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);

describe("Settings ▸ Interface language", () => {
  test("DL-12.08 — an English launch link in a German browser: Deutsch is kept for the next opening, the editor stays open, and a normal reopening is German @dl:DL-C-paged.locale", () => {
    openAt("http://localhost/?locale=en");
    const started = chooseLocale({
      search: location.search,
      storage: pageStorage(),
      languages: navigator.languages,
      shipped: Object.keys(BUILT_IN_LOCALES),
    });
    expect(started).toEqual({ locale: "en", from: "url" });
    const href = location.href;
    const { view } = mountPage();
    // The source is named: the launch link, not the browser.
    expect(q("[data-locale-source]")!.getAttribute("data-locale-source")).toBe(
      "url",
    );
    expect(q("[data-locale-source]")!.textContent).toContain(
      "From the launch link",
    );
    // The choices: the browser's languages, or one named.
    const choice = (tag: string) =>
      q(`[data-setting-row="paged.locale"] [data-choice="${tag}"]`)!;
    expect(choice("").getAttribute("aria-checked")).toBe("true");
    act(() => choice("de").click());
    expect(localStorage.getItem("paged.locale")).toBe("de");
    expect(choice("de").getAttribute("aria-checked")).toBe("true");
    // The choice is the interface's alone: nothing else is written.
    expect(Object.keys(localStorage)).toEqual(["paged.locale"]);
    // The editor stays as it is: no navigation, no reload; the launch
    // link still decides this session, and the page says so.
    expect(location.href).toBe(href);
    expect(view.container.textContent).toContain(
      "your choice applies when the editor opens without it",
    );
    // The text's own language is the typography's, not this.
    expect(view.container.textContent).toContain("set with its typography");
    cleanup();
    // Reopen normally: the stored choice, in German.
    openAt("http://localhost/");
    const reopened = chooseLocale({
      search: location.search,
      storage: pageStorage(),
      languages: navigator.languages,
      shipped: Object.keys(BUILT_IN_LOCALES),
    });
    expect(reopened).toEqual({ locale: "de", from: "choice" });
    setActiveStrings(createStrings("de", BUILT_IN_LOCALES["de"]));
    mountPage();
    expect(q("[data-locale-source]")!.getAttribute("data-locale-source")).toBe(
      "choice",
    );
    expect(q("[data-locale-source]")!.textContent).toBe(
      "Angezeigt: Deutsch · Ihre Auswahl",
    );
  });

  test("a choice that differs from the language shown applies at the next opening", () => {
    mountPage();
    // English is showing, the browser speaks German: choosing English
    // explicitly needs nothing; choosing the browser's German does.
    act(() =>
      q('[data-setting-row="paged.locale"] [data-choice="de"]')!.click(),
    );
    expect(q("[data-locale-next-launch]")!.textContent).toContain(
      "Deutsch applies the next time the editor opens",
    );
    act(() =>
      q('[data-setting-row="paged.locale"] [data-choice="en"]')!.click(),
    );
    expect(q("[data-locale-next-launch]")).toBeNull();
    expect(localStorage.getItem("paged.locale")).toBe("en");
  });
});
