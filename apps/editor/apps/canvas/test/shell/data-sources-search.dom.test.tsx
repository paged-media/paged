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

// Data sources in the standard editor (Direct Layout 23.01): the data suite
// preview is a development surface, so a standard profile's search for
// "Data sources" leads to the live data workspace's Connect source step,
// and nothing of the development seam (its sample records, its controls,
// its "Development only" label) is registered or shown. The whole shell in
// the standard profile, with the data module and its engine.

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import {
  mountStandardEditor,
  settle,
  until,
  type StandardEditor,
} from "./support/standard-editor";

const DATA = "media.paged.data";
const IMPORT_DATA = `${DATA}.command.importData`;
const WORKSPACE = `${DATA}.panel.workspace`;
/** The development surfaces of the data suite (the brief's 23.01). */
const DATA_SUITE = ["paged.data-source", "paged.data-grid"];

let mounted: StandardEditor | null = null;
afterEach(() => {
  mounted?.dispose();
  mounted = null;
});

describe("Data sources in the standard editor", () => {
  test("DL-23.01 — Search for Data sources in a standard profile and open the result: the connection step opens and no sample records or developer controls appear", async () => {
    covers("panel:paged.data-source");
    const editor = await mountStandardEditor({ bundles: [DATA] });
    mounted = editor;
    // The development seam is not registered in the standard editor.
    for (const id of DATA_SUITE) {
      expect(editor.registries.panels.get(id)).toBeUndefined();
      expect(
        editor.registries.commands.get(`paged.panel.show.${id}`),
      ).toBeUndefined();
    }

    // The search leads to the live workspace's first step, first.
    const results = await editor.search("Data sources");
    const values = results.map((r) => r.getAttribute("data-value"));
    expect(values[0]).toBe(IMPORT_DATA);
    for (const id of DATA_SUITE)
      expect(values).not.toContain(`paged.panel.show.${id}`);
    expect(results.map((r) => r.textContent).join(" ")).not.toContain(
      "Data suite",
    );

    await act(async () => {
      results[0]!.click();
    });
    await settle();
    await until(
      () =>
        editor.container.querySelector(
          `[data-panel-host="${WORKSPACE}"] [data-data-workspace]`,
        ) !== null,
    );
    const host = editor.container.querySelector<HTMLElement>(
      `[data-panel-host="${WORKSPACE}"]`,
    )!;
    // The connection step is the one shown.
    expect(
      host
        .querySelector("[data-data-workspace]")
        ?.getAttribute("data-data-workspace"),
    ).toBe("connect");
    // Nothing of the development seam: no suite panel, no sample records,
    // no "Development only" surface anywhere in the editor.
    for (const id of DATA_SUITE)
      expect(
        editor.container.querySelector(`[data-panel-host="${id}"]`),
      ).toBeNull();
    expect(
      editor.container.querySelector("[data-data-source-panel]"),
    ).toBeNull();
    expect(
      editor.container.querySelector("[data-developer-surface]"),
    ).toBeNull();
    const text = editor.container.textContent ?? "";
    expect(text).not.toContain("Data suite (preview)");
    expect(text).not.toContain("Sample data");
    expect(text).not.toContain("Development only");
  });
});
