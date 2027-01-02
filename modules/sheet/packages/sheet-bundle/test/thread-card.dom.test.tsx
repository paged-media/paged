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

// The card with a cell's comments (sheet ADR 546).

import { afterEach, describe, expect, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import type { CellComments } from "../src/cell-comments";
import type { CellThreadInfo } from "../src/engine";
import { ThreadCard } from "../src/surface/thread-card";

afterEach(cleanup);

const said = (id: string, text: string, by = "Ada") => ({
  id,
  personId: "p",
  displayName: by,
  timestamp: "2026-12-31T09:30:00.00",
  text,
  done: false,
});

/** The comments of a cell and the card over them. */
function open(
  comments: CellThreadInfo["comments"] = [],
  resolved = false,
  note: { author: string; text: string } | null = null,
) {
  let thread: CellThreadInfo | null = comments.length
    ? { sheet: 0, row: 0, col: 0, resolved, comments }
    : null;
  let author = "";
  let closed = 0;
  let refuse: string | null = null;
  const listeners = new Set<() => void>();
  const put = (next: CellThreadInfo | null) => {
    if (refuse !== null) return { ok: false as const, message: refuse };
    thread = next;
    for (const l of listeners) l();
    return { ok: true as const };
  };
  const all = () => thread?.comments ?? [];
  const as = (comments: CellThreadInfo["comments"], resolved = false) =>
    put(
      comments.length ? { sheet: 0, row: 0, col: 0, resolved, comments } : null,
    );
  const cell: CellComments = {
    thread: () => thread,
    note: () => note,
    author: () => author,
    setAuthor: (name) => {
      author = name;
    },
    say: (text) => as([...all(), said(`c${all().length}`, text, author)]),
    reword: (id, text) =>
      as(all().map((c) => (c.id === id ? { ...c, text } : c))),
    delete: (id) =>
      as(all()[0]?.id === id ? [] : all().filter((c) => c.id !== id)),
    resolve: (done) => as([...all()], done),
  };
  function Shown() {
    useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      () => thread,
    );
    return (
      <ThreadCard
        session={{ closeDataCard: () => void closed++ }}
        comments={cell}
        chrome={{
          style: {},
          button: {},
          done: () => {},
          NumericField: FALLBACK_WIDGETS.NumericField,
        }}
      />
    );
  }
  render(<Shown />);
  return {
    texts: () => all().map((c) => c.text),
    by: () => all().at(-1)?.displayName,
    resolved: () => thread?.resolved,
    closed: () => closed,
    refuse: (why: string) => {
      refuse = why;
    },
  };
}
const type = (testId: string, value: string) =>
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
const press = (name: string, at = 0) =>
  fireEvent.click(screen.getAllByRole("button", { name })[at]!);

describe("the comments card", () => {
  test("starts a thread under the person's name, and needs a text", () => {
    const c = open();
    press("Add comment");
    expect(screen.getByRole("alert").textContent).toBe(
      "Enter the comment's text.",
    );
    type("sheet-comment-author", "Ada");
    type("sheet-comment-text", "Is this net?");
    press("Add comment");
    expect(c.texts()).toEqual(["Is this net?"]);
    expect(c.by()).toBe("Ada");
    expect(c.closed()).toBe(1);
  });

  test("shows the cell's note, and a thread can be started beside it", () => {
    const c = open([], false, { author: "Bo", text: "Without VAT" });
    expect(screen.getByTestId("sheet-note").textContent).toBe("BoWithout VAT");
    type("sheet-comment-text", "Still so?");
    press("Add comment");
    expect(c.texts()).toEqual(["Still so?"]);
  });

  test("shows the thread and answers it from the keyboard", () => {
    const c = open([said("a", "Is this net?"), said("b", "Gross.", "Bo")]);
    const rows = screen.getAllByTestId("sheet-thread-comment");
    expect(
      rows.map((r) => within(r).getByRole("time").getAttribute("datetime")),
    ).toEqual(["2026-12-31T09:30:00.000Z", "2026-12-31T09:30:00.000Z"]);
    expect(rows[1]!.textContent).toContain("Bo");
    type("sheet-comment-text", "Thanks");
    fireEvent.keyDown(screen.getByTestId("sheet-comment-text"), {
      key: "Enter",
      metaKey: true,
    });
    expect(c.texts()).toEqual(["Is this net?", "Gross.", "Thanks"]);
  });

  test("rewords and deletes one comment; the first takes the thread", () => {
    const c = open([said("a", "Is this net?"), said("b", "Gross.")]);
    press("Edit", 1);
    type("sheet-thread-reword", "Net.");
    press("Save");
    expect(c.texts()).toEqual(["Is this net?", "Net."]);
    press("Delete");
    expect(c.texts()).toEqual(["Is this net?"]);
    press("Delete thread");
    expect(c.texts()).toEqual([]);
    expect(screen.getByRole("button", { name: "Add comment" })).toBeTruthy();
  });

  test("a resolved thread is read, and answered once it is open again", () => {
    const c = open([said("a", "Is this net?")]);
    press("Resolve");
    expect(c.resolved()).toBe(true);
    expect(screen.queryByTestId("sheet-comment-text")).toBeNull();
    press("Reopen");
    expect(c.resolved()).toBe(false);
    expect(screen.getByTestId("sheet-comment-text")).toBeTruthy();
  });

  test("what the workbook refuses stays in the card", () => {
    const c = open();
    c.refuse("The sheet is protected.");
    type("sheet-comment-text", "Is this net?");
    press("Add comment");
    expect(screen.getByRole("alert").textContent).toBe(
      "The sheet is protected.",
    );
    expect(
      screen.getByTestId<HTMLTextAreaElement>("sheet-comment-text").value,
    ).toBe("Is this net?");
    expect(c.closed()).toBe(0);
  });
});
