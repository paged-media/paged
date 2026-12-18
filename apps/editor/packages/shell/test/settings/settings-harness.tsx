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

// The Settings directory's test harness: one editor (or several) with its
// registries, theme and root, an opener to return the focus to, and the
// window. `H` holds the last editor's command registry and the commands
// that ran.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach } from "bun:test";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";

import "../../src/translations";
// Every shell module, as the editor loads them: each setting's owner binds
// it for the directory as it loads.
import "../../src/index";
import type { CommandRegistry } from "../../src/registries/command";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../src/state/registries-context";
import { setEditorStorage, type StorageAdapter } from "../../src/state/storage";
import { ThemeProvider } from "../../src/state/theme-context";
import {
  SETTINGS_COMMAND,
  SettingsDirectory,
} from "../../src/settings/SettingsDialog";

export const german = () => createStrings("de", BUILT_IN_LOCALES["de"]);

export const H = {
  registries: null as ShellRegistries | null,
  commands: null as CommandRegistry | null,
  ran: [] as string[],
};
export function Grab() {
  const r = useRegistries();
  useEffect(() => {
    H.registries = r;
    H.commands = r.commands;
    const watch = r.commands.observe((e) => {
      if (e.phase === "started") H.ran.push(e.invocation.id);
    });
    return () => watch.dispose();
  });
  return null;
}

export const realMatchMedia = window.matchMedia;

/** Install the harness's fresh storage and media for each test. */
export function installSettingsHarness(): void {
  beforeEach(() => {
    localStorage.clear();
    H.ran = [];
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as never;
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    H.commands = null;
    window.matchMedia = realMatchMedia;
    setActiveStrings(createStrings());
  });
}

export function Editor({
  scope,
  children,
  around = (inner) => inner,
}: {
  scope: EditorScope;
  children?: ReactNode;
  /** Providers the window and the children share (a camera, say). */
  around?: (inner: ReactNode) => ReactNode;
}) {
  return (
    <EditorScopeProvider scope={scope}>
      <RegistriesProvider getEditor={() => ({ scope })}>
        <Grab />
        <ThemeProvider>
          <EditorRoot>
            {around(
              <>
                <button type="button" data-opener="">
                  Opener
                </button>
                {children}
                <SettingsDirectory />
              </>,
            )}
          </EditorRoot>
        </ThemeProvider>
      </RegistriesProvider>
    </EditorScopeProvider>
  );
}

export function mount(storage: StorageAdapter = localStorage) {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  render(<Editor scope={scope} />);
  return scope;
}

export const q = <T extends Element = HTMLElement>(sel: string) =>
  document.body.querySelector<T & Element>(sel);
export const need = <T extends Element = HTMLElement>(sel: string) => {
  const el = q<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el as T;
};
export const all = (sel: string) => [
  ...document.body.querySelectorAll<HTMLElement>(sel),
];
export const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(el, { key: k, ...init });
  });
export const isDark = () =>
  need("[data-paged-editor]").classList.contains("dark");
export const open = (_scope: EditorScope, target?: unknown) =>
  act(async () => {
    await H.commands!.invoke(SETTINGS_COMMAND, target);
  });
export const typeInto = (el: HTMLInputElement, value: string) =>
  act(() => {
    fireEvent.change(el, { target: { value } });
  });
