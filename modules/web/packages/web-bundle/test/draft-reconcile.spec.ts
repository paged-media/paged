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

// Direct Layout 27.02 — a stale source draft merged with what the frame
// holds now, from the source the draft was begun from: each side's own
// changes kept, CSS variables merged one by one, and a setting both changed
// differently reported as a conflict that a choice settles.

import { describe, expect, it } from "bun:test";

import { DEFAULT_SOURCE, type WebFrameSource } from "@paged-media/web-model";

import { mergeCss, reconcileDraft } from "../src/panels/draft-reconcile";

const CSS =
  ":root { --fold-gap: 8px; --ink: #222; }\nh1 { color: var(--ink); }";
const base: WebFrameSource = { ...DEFAULT_SOURCE, css: CSS };
const withCss = (s: WebFrameSource, css: string) => ({ ...s, css });
const withOverflow = (
  s: WebFrameSource,
  overflow: WebFrameSource["options"]["overflow"],
) => ({ ...s, options: { ...s.options, overflow } });

describe("reconcileDraft", () => {
  it("keeps the draft's edits and the frame's own since: a gap set in Properties survives a draft that restyled the heading", () => {
    const draft = withOverflow(
      withCss(base, CSS.replace("h1 { color", "h1 { font-weight: 600; color")),
      "shrink",
    );
    const frame = withCss(base, CSS.replace("8px", "12px"));
    const { merged, conflicts } = reconcileDraft(base, draft, frame);
    expect(conflicts).toEqual([]);
    expect(merged.options.overflow).toBe("shrink");
    expect(merged.css).toBe(
      ":root { --fold-gap: 12px; --ink: #222; }\nh1 { font-weight: 600; color: var(--ink); }",
    );
  });

  it("takes the frame's change where the draft left the setting alone", () => {
    const draft = { ...base, html: "<h1>Draft</h1>" };
    const frame = withOverflow(base, "grow");
    const { merged, conflicts } = reconcileDraft(base, draft, frame);
    expect(conflicts).toEqual([]);
    expect(merged).toEqual({ ...frame, html: "<h1>Draft</h1>" });
  });

  it("reports an overflow both changed, and the choice settles it", () => {
    const draft = withOverflow(base, "shrink");
    const frame = withOverflow(
      withCss(base, CSS.replace("8px", "12px")),
      "grow",
    );
    const asked = reconcileDraft(base, draft, frame);
    expect(asked.conflicts).toEqual([
      { field: "overflow", draft: "shrink", frame: "grow" },
    ]);
    expect(asked.merged.css).toContain("--fold-gap: 12px");
    expect(
      reconcileDraft(base, draft, frame, { overflow: "frame" }).merged.options
        .overflow,
    ).toBe("grow");
    expect(
      reconcileDraft(base, draft, frame, { overflow: "draft" }).merged.options
        .overflow,
    ).toBe("shrink");
  });

  it("merges template variables key by key", () => {
    const b = { ...base, vars: { issue: "7", season: "Spring" } };
    const d = { ...b, vars: { issue: "7", season: "Summer" } };
    const f = { ...b, vars: { issue: "8", season: "Spring" } };
    const { merged, conflicts } = reconcileDraft(b, d, f);
    expect(conflicts).toEqual([]);
    expect(merged.vars).toEqual({ issue: "8", season: "Summer" });
  });
});

describe("mergeCss", () => {
  it("is a conflict when both sides set the same variable differently", () => {
    expect(
      mergeCss(CSS, CSS.replace("8px", "10px"), CSS.replace("8px", "12px")),
    ).toBeNull();
  });
  it("is a conflict when both sides changed the rules", () => {
    expect(
      mergeCss(CSS, CSS + "\np { margin: 0; }", CSS + "\nh2 { margin: 0; }"),
    ).toBeNull();
  });
  it("is a conflict when the frame declared a variable in a new rule and the draft restyled another", () => {
    const frame = CSS + "\n:root { --rule: 1px; }\n";
    const draft = CSS.replace(
      "color: var(--ink)",
      "color: var(--ink); margin: 0",
    );
    expect(mergeCss(CSS, draft, frame)).toBeNull();
  });
});
