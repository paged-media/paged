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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Solo Slide: a presentation program for PowerPoint files (editor ADRs 1265
// to 1267, slide ADR 730). The slide's own verbs are the deck's; text and

// The words of the applications' own menus (editor ADR 1265) are shown
// through `menu.<word>`: one nobody defines stays English on screen. The
// words of the registered rows are the strings guard's to check.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import type { ApplicationMenuRow } from "@paged-media/shell";

import { SOLO_PROFILES } from "../../../src/solo/profiles";

const ROOT = new URL("../../../../../../../", import.meta.url);
/** The editor's catalogues and the one of each module's. */
const GERMAN: Record<string, string> = Object.assign(
  {},
  ...[
    "apps/editor/apps/canvas/src/locales/de.json",
    "apps/editor/packages/shell/locales/de.json",
    ...new Bun.Glob("modules/**/locales/de.json").scanSync({
      cwd: ROOT.pathname,
    }),
  ].map((path) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"))),
);

const words = (row: ApplicationMenuRow): string[] => {
  if (typeof row === "string") return [];
  if ("menu" in row) return [row.menu, ...row.rows.flatMap(words)];
  return "label" in row ? [row.label] : [];
};

for (const [name, { application }] of Object.entries(SOLO_PROFILES))
  test(`${name}: every name in its menus and its header has German`, () => {
    const named = [
      ...(application?.menus ?? []).flatMap(words),
      ...(application?.actions ?? []).map((a) => a.label),
    ];
    expect(named.filter((w) => !GERMAN[`menu.${w}`])).toEqual([]);
  });
