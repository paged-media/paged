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

// The findings of the source check in the person's language: the English of
// the strings table is the sentence web-render says, and every finding has a
// code the table knows.

import { afterEach, describe, expect, it } from "bun:test";

import {
  activeStrings,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";
import { diagnoseHtml, namedFlowDiagnostics } from "@paged-media/web-model";

import german from "../locales/de.json" with { type: "json" };
import { inWords } from "../src/finding-words";

const english = activeStrings();
afterEach(() => setActiveStrings(english));

const ALL = [
  ...diagnoseHtml(""),
  ...diagnoseHtml("<script></script><b onclick='x()'>a</i>"),
  ...namedFlowDiagnostics(
    "a { flow-into: one } b { flow-into: two } c { flow-from: one }",
  ),
];

describe("the findings of a source in words", () => {
  it("are, in English, the sentences of the command line", () => {
    expect(ALL.map(({ code }) => code)).toEqual([
      "empty",
      "script",
      "eventHandler",
      "noOpenTag",
      "neverClosed",
      "flowInto",
      "namedFlows",
      "flowFrom",
    ]);
    // `message` is taken away, so that only the table can bring it back.
    for (const found of ALL)
      expect(inWords({ ...found, message: "" })).toEqual(found);
  });

  it("are told in the person's language, with the same tag", () => {
    setActiveStrings(createStrings("de", german));
    const [found] = diagnoseHtml("<div>");
    expect(inWords(found!)).toEqual({
      ...found!,
      message: "<div> wird nie geschlossen",
    });
    const said = ALL.map((d) => inWords(d).message);
    expect(said.filter((m) => ALL.some((d) => d.message === m))).toEqual([]);
  });

  it("leave a finding without a code as it is", () => {
    const said = { severity: "warning", message: "as said" } as const;
    expect(inWords(said)).toBe(said);
  });
});
