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

// The parity FINDINGS: a door that disagrees with the reference, on record
// as an expected failure (`test.failing`) of `parity.test.ts`, keyed
// `<case> <door>`. Each says what happens and what should. When the
// product is fixed the test starts passing, `test.failing` fails, and the
// entry is deleted in the same commit as the fix. An entry whose
// `expected` names an ADR is a difference decided there, kept marked so a
// change that removed it comes back to the decision.

export interface Finding {
  id: string;
  /** What the door does. */
  actual: string;
  /** What it should do. */
  expected: string;
}

export const KNOWN_FINDINGS: Readonly<Record<string, Finding>> = {
  ...Object.fromEntries(
    [
      "insertFrame/command ui.command",
      "insertFrame/command automation.command",
      "insertOval/command ui.command",
      "insertOval/command automation.command",
    ].map((key) => [
      key,
      {
        id: "PAR-6",
        actual:
          "Insert ▸ Rectangle / Ellipse make the frame with a 1 pt Color/Black stroke (the drawing tools' graphic default); insertFrame / insertOval on every other surface make it unstroked",
        expected:
          "a documented difference, not a defect (editor ADR 261): the Insert menu draws what the drawing tools draw, as InDesign paints a tool-drawn shape in [Normal Graphics Frame], and the primitive Place, plugins and scripts mint through stays unpainted",
      },
    ]),
  ),
  ...Object.fromEntries(
    ["tagItem", "untagItem", "tagRange", "untagRange"]
      .flatMap((op) => [`${op} cli.invoke`, `${op} mcp.run_script`])
      .map((key) => [
        key,
        {
          id: "PAR-7",
          actual:
            "refused, notPermitted template.author: tagging is the template's author's (engine ADR 1002, 1358), and `paged invoke` and `paged mcp` open every document as an editor",
          expected:
            "a way to say the session's role, as `paged script --role author` has, or a decision that these two never author a template",
        },
      ]),
  ),
};
