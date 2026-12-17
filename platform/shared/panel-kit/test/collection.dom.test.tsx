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

// A linked collection's choices (`collectionChoices`): by identity, the
// group path only where names collide, use counts, the current entry
// pinned while a filter hides it; and the filter box.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { createStrings } from "@paged-media/strings";

import {
  CollectionFilter,
  collectionChoices,
  groupPathOfSelf,
  type CollectionEntry,
} from "../src";

afterEach(cleanup);

const strings = createStrings("en");

const entries: CollectionEntry[] = [
  { id: "ParagraphStyle/Body", name: "Body", uses: 40 },
  {
    id: "ParagraphStyle/Headings%3aFeature title",
    name: "Feature title",
    group: ["Headings"],
    uses: 12,
  },
  {
    id: "ParagraphStyle/Archive%3aFeature title",
    name: "Feature title",
    group: ["Archive"],
    uses: 1,
  },
];

describe("collectionChoices", () => {
  it("reads a group path out of a Self, outermost first", () => {
    expect(groupPathOfSelf("ParagraphStyle/Body")).toBe(undefined);
    expect(
      groupPathOfSelf("ParagraphStyle/Archive%3a2024%3aFeature title"),
    ).toEqual(["Archive", "2024"]);
  });

  it("names a colliding entry with its group path, and counts uses", () => {
    const { pinned, choices } = collectionChoices(strings, entries, null);
    expect(pinned).toBe(null);
    expect(choices.map((c) => c.label)).toEqual([
      "Body · 40 uses",
      "Feature title · Headings · 12 uses",
      "Feature title · Archive · 1 use",
    ]);
    expect(choices[2]!.title).toBe("Archive › Feature title");
  });

  it("keeps the current entry pinned while the filter hides it", () => {
    const current = "ParagraphStyle/Archive%3aFeature title";
    const { pinned, choices } = collectionChoices(
      strings,
      entries,
      current,
      "headings",
    );
    expect(choices.map((c) => c.id)).toEqual([
      "ParagraphStyle/Headings%3aFeature title",
    ]);
    expect(pinned?.id).toBe(current);
    // Shown by the filter: not pinned twice.
    expect(collectionChoices(strings, entries, current, "archive").pinned).toBe(
      null,
    );
  });
});

describe("CollectionFilter", () => {
  it("is a named search box; Escape clears it and stays inside", () => {
    const onChange = vi.fn();
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <CollectionFilter value="arch" onChange={onChange} controls="s1" />
      </div>,
    );
    const box = document.querySelector<HTMLInputElement>(
      "[data-collection-filter]",
    )!;
    expect(box.getAttribute("aria-label")).toBe("Find by name or group");
    expect(box.getAttribute("aria-controls")).toBe("s1");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(outer).not.toHaveBeenCalled();
  });
});
