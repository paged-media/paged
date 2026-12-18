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

// Settings ▸ Models and processing (Direct Layout PN-2, the brief's 22.12):
// the page's body is the Models panel, fetched when the page is shown, so
// the models are set where every other preference is.

import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { openSettings } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import "../../src/app/strings";
import "../../src/settings/models-page";
import { mountShell, settle } from "../embed/shell-fixture";

afterEach(() => cleanup());

describe("Settings ▸ Models", () => {
  test("the Models page shows the Models panel, not a bare stored value", async () => {
    covers("panel:paged.models");
    const m = await mountShell([]);
    await act(async () => openSettings(m.scope, { page: "models" }));
    await settle();
    const dialog = document.querySelector<HTMLElement>(
      "[data-settings-dialog]",
    )!;
    expect(dialog).not.toBeNull();
    const panel = await waitFor(
      () => {
        const el = dialog.querySelector(
          "[data-settings-models] [data-models-panel]",
        );
        if (!el) throw new Error("the Models page has not loaded");
        return el;
      },
      { timeout: 10_000 },
    );
    expect(panel.getAttribute("data-models-panel")).toMatch(/^(ready|none)$/);
    m.unmount();
  });
});
