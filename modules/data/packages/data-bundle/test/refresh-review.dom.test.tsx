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

// Data ADR 570 — Review refresh, rendered (happy-dom): the rows say what each
// field shows and what the data says; an edited field starts as Keep mine;
// Apply commits the choices; nothing to change says so.

import { afterEach, describe, expect, it } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";

import { RefreshReview } from "../src/panels/refresh-review";
import type { RefreshDecision, RefreshProposal } from "../src/refresh-review";

afterEach(cleanup);

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

function session(rows: RefreshProposal[]) {
  const committed: Record<string, RefreshDecision>[] = [];
  return {
    committed,
    s: {
      reviewRefresh: async () => rows,
      commitRefresh: async (d: Readonly<Record<string, RefreshDecision>>) => {
        committed.push({ ...d });
        return 1;
      },
    },
  };
}

describe("Review refresh [data.bind.sync-review]", () => {
  it("lists each change with a choice and commits the choices", async () => {
    const { s, committed } = session([
      {
        binding: "title",
        current: "Floor lamp",
        incoming: "Brass floor lamp",
        status: "stale",
        kept: false,
      },
      {
        binding: "price",
        current: "€79.00",
        incoming: "€89.00",
        status: "overridden",
        kept: false,
      },
    ]);
    let done = 0;
    const r = render(<RefreshReview session={s} onDone={() => done++} />);
    fireEvent.click(r.container.querySelector("[data-data-refresh-review]")!);
    await settle();
    const select = (b: string) =>
      r.container.querySelector(
        `[data-data-refresh-row="${b}"] select`,
      ) as HTMLSelectElement;
    expect(select("title").value).toBe("accept");
    // Edited in the document: Keep mine unless the user says otherwise.
    expect(select("price").value).toBe("keep");
    expect(
      r.container.querySelector('[data-data-refresh-row="price"]')!.textContent,
    ).toContain("Edited in the document.");
    fireEvent.change(select("title"), { target: { value: "defer" } });
    fireEvent.click(r.container.querySelector("[data-data-refresh-apply]")!);
    await settle();
    expect(committed).toEqual([{ title: "defer", price: "keep" }]);
    expect(done).toBe(1);
    expect(
      r.container.querySelector("[data-data-refresh-review]"),
    ).not.toBeNull();
  });

  it("nothing to change says so", async () => {
    const { s } = session([]);
    const r = render(<RefreshReview session={s} onDone={() => {}} />);
    fireEvent.click(r.container.querySelector("[data-data-refresh-review]")!);
    await settle();
    expect(r.container.querySelector("[role=status]")!.textContent).toBe(
      "Every field shows its data: nothing to refresh.",
    );
    expect(r.container.querySelector("[data-data-refresh-apply]")).toBeNull();
  });
});
