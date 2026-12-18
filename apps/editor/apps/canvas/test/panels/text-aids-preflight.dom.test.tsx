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

// Settings ▸ Text and production aids (Direct Layout ST, the brief's
// 12.22) over the real engine: Overset markers is an editing aid, a
// display choice. Turned off on a spread with an overset story, the
// Preflight finding still stands, and opening it still finds the frame.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getViewToggle, settingBinding } from "@paged-media/shell";

import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { mountPanel, unmountAll } from "./harness";
import { action } from "./support/cockpit";
import { CHECKS, OVERSET, checksDocument, withInter } from "./support/checks";

beforeEach(() => localStorage.clear());
afterEach(unmountAll);

describe("Settings ▸ Text and production aids", () => {
  test("DL-12.22 — with Overset markers off, the overset finding stays in Preflight and opening it still selects the original frame", async () => {
    const h = await mountPanel(PreflightPanel, {
      id: "paged.preflight",
      document: checksDocument(),
    });
    await withInter(h);
    await h.mutate(OVERSET);
    await h.click(action(h.root, "run-validation"));
    await h.settle();
    const overset = () =>
      [
        ...h.root.querySelectorAll<HTMLElement>("[data-preflight-finding]"),
      ].filter((f) =>
        f.getAttribute("data-finding-code")?.startsWith("overset"),
      );
    expect(overset()).toHaveLength(1);

    // Settings ▸ Text and production aids: Overset markers off.
    const markers = settingBinding("view.oversetMarkers")!;
    expect(markers.get(h.scope)).toBe(true);
    markers.set(h.scope, false);
    await h.settle();
    expect(getViewToggle(h.scope, "oversetMarkers")).toBe(false);
    // The finding is not a marker: it still stands.
    expect(overset()).toHaveLength(1);

    // Open it from Preflight: the original frame is selected, the finding
    // stays, and the aid stays off.
    await h.click(action(h.root, "next-issue"));
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([CHECKS.frame]);
    expect(overset()).toHaveLength(1);
    expect(overset()[0]!.getAttribute("data-finding-page")).toBe("1");
    expect(getViewToggle(h.scope, "oversetMarkers")).toBe(false);
  });
});
