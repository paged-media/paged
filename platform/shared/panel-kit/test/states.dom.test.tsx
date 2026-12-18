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

// The kit's collection states (Direct Layout ch32): a failed read that
// names what is kept and retries one job at a time, an empty collection
// with one route (none for a session that may only browse), no results
// with Clear filters back to the search, and a filter that leaves Escape
// to an input method while it composes.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { useRef, useState } from "react";

import {
  CollectionFilter,
  EmptyCollection,
  isBrowseOnly,
  LoadFailed,
  NoResults,
  offersSearch,
} from "../src";

afterEach(cleanup);

describe("LoadFailed", () => {
  it("names the failed read, what is kept, and runs one retry at a time", async () => {
    let finish!: () => void;
    const retry = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const view = render(
      <LoadFailed
        message="The links could not be read."
        detail="the engine is not answering"
        onRetry={retry}
      />,
    );
    const box = view.container.querySelector("[data-panel-load-failed]")!;
    expect(box.textContent).toContain("The links could not be read.");
    expect(box.textContent).toContain("the engine is not answering");
    expect(box.querySelector("[data-panel-preserved]")?.textContent).toBe(
      "Nothing in the document changed.",
    );
    const button = () =>
      view.container.querySelector<HTMLButtonElement>("[data-panel-retry]")!;
    fireEvent.click(button());
    expect(button().getAttribute("aria-busy")).toBe("true");
    expect(button().textContent).toBe("Retrying…");
    fireEvent.click(button());
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(button().textContent).toBe("Retry");
    fireEvent.click(button());
    expect(retry).toHaveBeenCalledTimes(2);
  });
});

describe("EmptyCollection", () => {
  it("offers one route, and none to a session that may only browse", () => {
    const run = vi.fn();
    const view = render(
      <EmptyCollection
        message="Pictures placed here are listed with their files."
        route={{ label: "Place image…", run }}
      />,
    );
    const buttons = view.container.querySelectorAll("button");
    expect([...buttons].map((b) => b.textContent)).toEqual(["Place image…"]);
    fireEvent.click(buttons[0]!);
    expect(run).toHaveBeenCalledTimes(1);
    view.rerender(
      <EmptyCollection
        message="Pictures placed here are listed with their files."
        route={{ label: "Place image…", run }}
        browseOnly
      />,
    );
    expect(view.container.querySelectorAll("button")).toHaveLength(0);
    expect(
      view.container.querySelector("[data-empty-browse-only]")?.textContent,
    ).toBe("This session can browse this list but not add to it.");
    expect(isBrowseOnly("viewer")).toBe(true);
    expect(isBrowseOnly("filler")).toBe(true);
    expect(isBrowseOnly("editor")).toBe(false);
    expect(offersSearch(0, "")).toBe(false);
    expect(offersSearch(0, "fold")).toBe(true);
    expect(offersSearch(3, "")).toBe(true);
  });
});

describe("NoResults and the filter", () => {
  function Browser() {
    const [query, setQuery] = useState("zzz");
    const [filter, setFilter] = useState<string | null>("Missing");
    const search = useRef<HTMLInputElement>(null);
    return (
      <div>
        <input
          ref={search}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span data-filter={filter ?? ""} />
        {query !== "" || filter ? (
          <NoResults
            message={`No link matches “${query}”.`}
            filters={filter ? [filter] : []}
            search={search}
            onClear={() => {
              setQuery("");
              setFilter(null);
            }}
          />
        ) : null}
      </div>
    );
  }

  it("keeps the query, names the filter, and Clear filters goes back to the search", () => {
    const view = render(<Browser />);
    const status = view.container.querySelector("[data-no-results]")!;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.textContent).toContain("No link matches “zzz”.");
    expect(status.querySelector("[data-no-results-filters]")?.textContent).toBe(
      "Filters: Missing",
    );
    fireEvent.click(status.querySelector("[data-clear-filters]")!);
    const input = view.container.querySelector("input")!;
    expect(input.value).toBe("");
    expect(
      view.container
        .querySelector("[data-filter]")
        ?.getAttribute("data-filter"),
    ).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("the collection filter leaves Escape to an input method while it composes", () => {
    const onChange = vi.fn();
    const view = render(<CollectionFilter value="Feat" onChange={onChange} />);
    const input = view.container.querySelector("input")!;
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).toHaveBeenCalledWith("");
  });
});
