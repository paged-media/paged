/*
 * This file is part of paged (https://paged.media).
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

// What the stub-session panel specs share (`*.dom.test.tsx`, happy-dom): a
// session stub that records what a panel asks of it, a mount through
// @testing-library/react, and the DOM gestures (a change event on a field, a
// click on a button, a number committed in the host's NumericField).

import { act, fireEvent, render } from "@testing-library/react";
import { createElement, type ComponentType } from "react";

import type { DataSourceSession, SessionState } from "../src/session";

export function stubSession(
  over: Partial<DataSourceSession>,
  state?: Partial<SessionState>,
): DataSourceSession {
  const base: SessionState = {
    status: "ready",
    message: "",
    sources: ["people"],
    queries: [],
    bindings: [],
    remote: [],
    diagnostics: [],
    persistence: { status: "saved", hash: null },
    files: [],
    refresh: {},
    polling: [],
    ...state,
  };
  const defaults: Record<string, unknown> = {
    getState: () => base,
    onDidChange: () => ({ dispose() {} }),
    // What the panels ask on mount, in an effect.
    templateFieldTargets: async () => [],
    locales: async () => [],
  };
  return new Proxy(over as DataSourceSession, {
    get(target, key) {
      if (key in target)
        return (target as unknown as Record<string | symbol, unknown>)[key];
      if (typeof key === "string" && key in defaults) return defaults[key];
      return () => undefined;
    },
  });
}

/** Let the promises a handler or an effect started, and the re-render they
 *  cause, settle. */
export const settle = () =>
  act(() => new Promise<void>((r) => setTimeout(r, 5)));

/** Mount a panel and let what its effects started on mount finish. `find`
 *  is the first element carrying an attribute (with a value, when given);
 *  `need` throws when there is none. */
export async function mount(Panel: ComponentType) {
  const view = render(createElement(Panel));
  await settle();
  const c = view.container;
  const selector = (attr: string, value?: string) =>
    value === undefined ? `[${attr}]` : `[${attr}="${value}"]`;
  return {
    ...view,
    c,
    find: (attr: string, value?: string) =>
      c.querySelector<HTMLElement>(selector(attr, value)),
    need(attr: string, value?: string): HTMLElement {
      const el = c.querySelector<HTMLElement>(selector(attr, value));
      if (!el) throw new Error(`no ${selector(attr, value)} in the panel`);
      return el;
    },
    all: (css: string) => [...c.querySelectorAll<HTMLElement>(css)],
    /** The first button whose label is exactly `label`. */
    button(label: string): HTMLButtonElement {
      const b = [...c.querySelectorAll<HTMLButtonElement>("button")].find(
        (e) => e.textContent === label,
      );
      if (!b) throw new Error(`no button "${label}"`);
      return b;
    },
  };
}

export type Mounted = Awaited<ReturnType<typeof mount>>;

/** Type into a field or pick an option. */
export async function change(el: Element, value: string): Promise<void> {
  act(() => void fireEvent.change(el, { target: { value } }));
  await settle();
}

/** Click, and let the handler's promises and the re-render settle. */
export async function click(el: Element): Promise<void> {
  act(() => void fireEvent.click(el));
  await settle();
}

/** Commit a number into the host NumericField that `wrapper` holds: type it
 *  and leave the field. */
export async function commitNumber(
  wrapper: Element,
  value: number,
): Promise<void> {
  const input = wrapper.querySelector("input");
  if (!input) throw new Error("no numeric field in the wrapper");
  act(() => {
    input.value = String(value);
    fireEvent.blur(input);
  });
  await settle();
}
