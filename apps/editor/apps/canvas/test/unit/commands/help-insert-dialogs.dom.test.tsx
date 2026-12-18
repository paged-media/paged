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

// Help ▸ About Paged…, Copy version details and Report an issue…, and
// Insert ▸ Table… (the brief's chapter 33; editor ADR 1218, amended
// 2026-12-17). About shows the version lines and copies them; the report
// is the user's to write and review, and nothing leaves the editor unless
// the user opens the issue form; Table… asks for the size and inserts that
// table through paged.insert.table. Rendered in a DOM: the dialogs portal,
// and each loads the first time it opens.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";

import {
  createCommandRegistry,
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  COPY_VERSION_COMMAND,
  HELP_SUPPORT_COMMANDS,
  HelpSupportDialogs,
  issueFormUrl,
  REPORT_ISSUE_COMMAND,
  ABOUT_COMMAND,
  versionDetails,
} from "../../../src/commands/app/help-support";
import {
  INSERT_TABLE_DIALOG_COMMANDS,
  InsertTableDialog,
  PAGED_INSERT_TABLE_DIALOG,
  countOf,
} from "../../../src/commands/insert/table-dialog";
import { tableSizeOf } from "../../../src/commands/insert";

afterEach(cleanup);

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

/** `sel` once its dialog has loaded. */
async function loaded<T extends Element = HTMLElement>(sel: string) {
  await waitFor(() => expect(q(sel)).not.toBeNull());
  return q<T>(sel)!;
}

function helpRegistry() {
  const registry = createCommandRegistry(() => null);
  for (const c of HELP_SUPPORT_COMMANDS) registry.register(c);
  return registry;
}

describe("Help ▸ About Paged… and Copy version details", () => {
  test("About opens the version lines; Copy version details copies the same lines", async () => {
    covers("command:paged.help.version", "command:paged.help.copyVersion");
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void written.push(t) },
    });
    const registry = helpRegistry();
    render(<HelpSupportDialogs />);
    expect(q("[data-help-about]")).toBeNull();
    await act(() => registry.invoke(ABOUT_COMMAND));
    const about = await loaded("[data-help-about]");
    expect(about.getAttribute("role")).toBe("dialog");
    const lines = [...about.querySelectorAll("[data-help-version-line]")].map(
      (l) => l.textContent,
    );
    expect(lines).toEqual(versionDetails().split("\n"));
    expect(versionDetails()).toMatch(
      /^Paged editor .+\nEngine \S+\nWire protocol \d+/,
    );
    await act(async () => q("[data-help-copy-version]")!.click());
    await act(() => registry.invoke(COPY_VERSION_COMMAND));
    expect(written).toEqual([versionDetails(), versionDetails()]);
    await act(async () => q("[data-help-close]")!.click());
    expect(q("[data-help-about]")).toBeNull();
  });
});

describe("Help ▸ Report an issue…", () => {
  test("the user writes and reviews the report; nothing is sent, the form opens only on the user's click", async () => {
    covers("command:paged.help.reportIssue");
    const opened: string[] = [];
    const open = mock((url: string) => {
      opened.push(url);
      return null;
    });
    const before = window.open;
    window.open = open as unknown as typeof window.open;
    const fetches = mock(async () => new Response(""));
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = fetches as unknown as typeof fetch;
    try {
      const registry = helpRegistry();
      render(<HelpSupportDialogs />);
      await act(() => registry.invoke(REPORT_ISSUE_COMMAND));
      await loaded("[data-help-report]");
      // Choosing the row opened a form to fill, nothing else.
      expect(open).not.toHaveBeenCalled();
      expect(fetches).not.toHaveBeenCalled();
      fireEvent.change(q<HTMLInputElement>("[data-help-report-summary]")!, {
        target: { value: "Menus clip in German" },
      });
      fireEvent.change(q<HTMLTextAreaElement>("[data-help-report-details]")!, {
        target: { value: "At 1280 px the Help menu is cut off." },
      });
      // The versions that would go into the form are shown before they
      // do, and the user may leave them out.
      const engine = versionDetails().split("\n")[1]!;
      expect(q("[data-help-report-preview]")!.textContent).toContain(engine);
      await act(async () =>
        q<HTMLInputElement>("[data-help-report-versions] input")!.click(),
      );
      expect(q("[data-help-report-preview]")).toBeNull();
      expect(open).not.toHaveBeenCalled();
      await act(async () => q("[data-help-report-open]")!.click());
      expect(opened).toHaveLength(1);
      const url = new URL(opened[0]!);
      expect(url.searchParams.get("title")).toBe("Menus clip in German");
      expect(url.searchParams.get("body")).toContain(
        "At 1280 px the Help menu is cut off.",
      );
      expect(url.searchParams.get("body")).not.toContain(engine);
      expect(fetches).not.toHaveBeenCalled();
    } finally {
      window.open = before;
      globalThis.fetch = fetchBefore;
    }
  });

  test("the issue form's address carries the summary, the details and the versions when asked", () => {
    const url = new URL(issueFormUrl("A", "B", "Engine 1"));
    expect(url.searchParams.get("title")).toBe("A");
    expect(url.searchParams.get("body")).toContain("B");
    expect(url.searchParams.get("body")).toContain("Engine 1");
    expect(
      new URL(issueFormUrl("A", "B", null)).searchParams.get("body"),
    ).not.toContain("Engine");
  });
});

describe("Insert ▸ Table…", () => {
  function Mounted({
    onRegistries,
    children,
  }: {
    onRegistries(r: ShellRegistries): void;
    children: ReactNode;
  }) {
    onRegistries(useRegistries());
    return <>{children}</>;
  }

  // A document with a page: where Insert applies.
  const EDITOR = { document: { handle: { pageCount: 1 } } };

  test("asks for the rows and columns and inserts that table", async () => {
    covers("command:paged.insert.tableDialog");
    let registries: ShellRegistries | null = null;
    render(
      <RegistriesProvider getEditor={() => EDITOR}>
        <Mounted onRegistries={(r) => (registries = r)}>
          <InsertTableDialog />
        </Mounted>
      </RegistriesProvider>,
    );
    const r = registries! as ShellRegistries;
    const inserted: unknown[] = [];
    r.commands.register({
      id: "paged.insert.table",
      title: "Insert table",
      handler: (_p, payload) => void inserted.push(payload),
    });
    for (const c of INSERT_TABLE_DIALOG_COMMANDS) r.commands.register(c);
    await act(() => r.commands.invoke(PAGED_INSERT_TABLE_DIALOG));
    const rows = await loaded<HTMLInputElement>("[data-insert-table-rows]");
    const cols = q<HTMLInputElement>("[data-insert-table-cols]")!;
    fireEvent.change(rows, { target: { value: "4" } });
    fireEvent.change(cols, { target: { value: "5" } });
    await act(async () => {
      fireEvent.submit(rows.closest("form")!);
    });
    expect(inserted).toEqual([{ rows: 4, cols: 5 }]);
    expect(q("[data-insert-table-dialog]")).toBeNull();
  });

  test("a size out of range is refused before anything is inserted", () => {
    expect(countOf("0", 200)).toBeNull();
    expect(countOf("201", 200)).toBeNull();
    expect(countOf("2.5", 200)).toBeNull();
    expect(countOf(" 12 ", 200)).toBe(12);
    // The command's payload is clamped the same way.
    expect(tableSizeOf({ rows: 4, cols: 5 })).toEqual({ rows: 4, cols: 5 });
    expect(tableSizeOf({ rows: 999, cols: 0 })).toEqual(tableSizeOf(undefined));
  });
});
