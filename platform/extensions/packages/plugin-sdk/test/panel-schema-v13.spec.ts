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

// Schema v1.3 (Direct Layout's module panels): the new rows and fields are
// data a host renders or reports, checked against the kind's schema.

import { describe, expect, it } from "bun:test";

import type { PanelSchema, PropertySchema } from "@paged-media/plugin-api";

import {
  COMMAND_WIDGET,
  commandRow,
  propertyRow,
  textRow,
  validatePanelSchema,
} from "../src/index";

const SLIDE = "plugin:acme.deck/slide";
const ROWS: Record<string, PropertySchema[]> = {
  [SLIDE]: [
    { path: "duration", type: { kind: "number" } },
    { path: "advanceAfter", type: { kind: "number" }, nullable: true },
    { path: "layout", type: { kind: "text" } },
  ],
};
const opts = { schemaOf: (k: string) => ROWS[k], pluginId: "acme.deck" };
const panel = (
  rows: PanelSchema["sections"][number]["rows"],
  extra: Partial<PanelSchema> = {},
): PanelSchema => ({
  id: "acme.deck.panel.slide",
  title: "Slide",
  sections: [{ rows }],
  ...extra,
});
const messages = (s: PanelSchema) =>
  validatePanelSchema(s, opts).map((i) => i.message);

describe("panel schema v1.3", () => {
  it("builds command and text rows", () => {
    expect(
      commandRow({
        command: "acme.deck.moveTo",
        label: "Move",
        input: { label: "Position", min: 1, max: { bind: "count" } },
      }),
    ).toEqual({
      widget: COMMAND_WIDGET,
      command: {
        command: "acme.deck.moveTo",
        label: "Move",
        input: { label: "Position", min: 1, max: { bind: "count" } },
      },
    });
    expect(textRow({ bind: "deckSize" }, { label: "Size" })).toEqual({
      widget: "paged.readout",
      props: { label: "Size" },
      text: { bind: "deckSize" },
    });
    expect(textRow("Fonts are listed in the Fonts panel.")).toEqual({
      widget: "paged.label",
      text: "Fonts are listed in the Fonts panel.",
    });
  });

  it("accepts durations, a nullable never, thumbnails and read-only rows", () => {
    const at = { bind: "slide" };
    expect(
      messages(
        panel(
          [
            {
              ...propertyRow("duration", at, { kind: SLIDE }),
              time: { stored: "ms", shown: "s" } as const,
            },
            {
              ...propertyRow("advanceAfter", at, { kind: SLIDE }),
              time: { stored: "ms", shown: "s" } as const,
              never: { label: "Never", toggle: "Advance automatically" },
            },
            {
              ...propertyRow("layout", at, { kind: SLIDE }),
              style: "thumbnails" as const,
              choices: { bind: "layouts" },
            },
            { ...propertyRow("layout", at, { kind: SLIDE }), readOnly: true },
          ],
          {
            header: { title: { bind: "deckName" }, scope: "Entire deck" },
            arrange: {
              changedFirst: true,
              views: { changed: "Changed", all: "All" },
              search: { placeholder: "Find a setting" },
            },
          },
        ),
      ),
    ).toEqual([]);
  });

  it("reports what a v1.3 row gets wrong, as data", () => {
    const at = { bind: "slide" };
    const out = messages(
      panel([
        // never over a row that is not nullable
        {
          ...propertyRow("duration", at, { kind: SLIDE }),
          never: { label: "Never", toggle: "On" },
        },
        // a duration over a string
        {
          ...propertyRow("layout", at, { kind: SLIDE }),
          time: { stored: "ms", shown: "s" } as const,
        },
        // thumbnails without their choices
        {
          ...propertyRow("layout", at, { kind: SLIDE }),
          style: "thumbnails" as const,
        },
        // units that are not ms | s
        {
          ...propertyRow("duration", at, { kind: SLIDE }),
          time: { stored: "min", shown: "s" } as never,
        },
      ]),
    );
    expect(out).toContain(
      'never needs a nullable row; "duration" is not nullable',
    );
    expect(out).toContain(
      'time and never present a number; "layout" is not one',
    );
    expect(out).toContain("a thumbnails row needs choices: { bind }");
    expect(out).toContain("time must be { stored, shown }, each ms | s");
  });
});
