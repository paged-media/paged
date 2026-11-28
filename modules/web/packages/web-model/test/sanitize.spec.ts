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

import { describe, expect, it } from "bun:test";

import { refusedAttribute, sanitizeHtml } from "../src/sanitize";
import { renderWebFrameSource } from "../src/transform";
import { diagnoseHtml } from "../src/diagnose";
import { DEFAULT_SOURCE } from "../src/source";

describe("sanitizeHtml — script removal", () => {
  it("strips a <script>…</script> block, body and all", () => {
    const r = sanitizeHtml("<p>ok</p><script>alert(1)</script><p>after</p>");
    expect(r.html).toBe("<p>ok</p><p>after</p>");
    expect(r.removed).toContain("<script> element");
  });

  it("strips multiple script blocks", () => {
    const r = sanitizeHtml(
      "<script>a()</script><div>x</div><script>b()</script>",
    );
    expect(r.html).toBe("<div>x</div>");
    // One removal class, even across several blocks.
    expect(r.removed).toEqual(["<script> element"]);
  });

  it("strips a script with attributes and whitespace in the tag", () => {
    const r = sanitizeHtml(
      '<p>x</p>< script type="text/javascript" >evil()</ script >',
    );
    expect(r.html).toBe("<p>x</p>");
    expect(r.removed).toContain("<script> element");
  });

  it("strips an orphan/unterminated <script>", () => {
    const r = sanitizeHtml("<p>x</p><script>oops");
    expect(r.html).toBe("<p>x</p>oops");
    expect(r.removed).toContain("<script> element");
  });

  it("is idempotent — sanitizing the output again is a no-op", () => {
    const once = sanitizeHtml('<script>a()</script><b onclick="x()">y</b>');
    const twice = sanitizeHtml(once.html);
    expect(twice.html).toBe(once.html);
    expect(twice.removed).toEqual([]);
  });
});

describe("sanitizeHtml — event-handler attributes", () => {
  it("strips an onclick handler, keeping the rest of the tag", () => {
    const r = sanitizeHtml('<button onclick="doEvil()" class="b">Go</button>');
    expect(r.html).toBe('<button class="b">Go</button>');
    expect(r.removed).toContain("event-handler attribute");
  });

  it("strips handlers with single-quoted and bare values", () => {
    const r = sanitizeHtml("<img src=\"a.png\" onerror='boom()' onload=run>");
    expect(r.html).toBe('<img src="a.png">');
    expect(r.removed).toContain("event-handler attribute");
  });

  it("keeps a prefixed attribute (data-online) where 'on' is not the name start", () => {
    // The handler grammar is `on<name>=` at an attribute boundary, so a
    // `data-online` attribute (the `on` is mid-name) is untouched.
    const r = sanitizeHtml('<div data-online="yes" class="c">x</div>');
    expect(r.html).toBe('<div data-online="yes" class="c">x</div>');
    expect(r.removed).toEqual([]);
  });

  it("conservatively strips ANY on*= attribute (matches the linter's scan)", () => {
    // Like `diagnoseHtml`'s `\son[a-z]+=` scan, a bare `on<word>=` at an
    // attribute boundary is treated as a handler and removed — the safe
    // security posture (the browser would run it if it WERE a handler).
    const r = sanitizeHtml('<div onmouseover="evil()">x</div>');
    expect(r.html).toBe("<div>x</div>");
    expect(r.removed).toContain("event-handler attribute");
  });
});

describe("sanitizeHtml — handlers behind any attribute separator", () => {
  const cases: Array<[string, string, string]> = [
    ["a slash", "<svg/onload=alert(1)>", "<svg/>"],
    ["a slash, quoted", '<svg/onload="alert(1)"/>', "<svg//>"],
    ["a tab", "<img\tonerror=x src=a>", "<img src=a>"],
    ["a newline", "<img\nonerror=x\nsrc=a>", "<img\nsrc=a>"],
    ["a form feed", "<img\fonerror=x>", "<img>"],
    [
      "a closing quote",
      '<img src="a"onerror="x()" alt="b">',
      '<img src="a" alt="b">',
    ],
    [
      "an apostrophe",
      "<img src='a'onerror='x()'alt='b'>",
      "<img src='a'alt='b'>",
    ],
    ["slashes and spaces", "<svg / onload = 'x()' />", "<svg / />"],
    ["upper case", "<SVG/ONLOAD=alert(1)>", "<SVG/>"],
  ];
  for (const [what, input, expected] of cases) {
    it(`strips a handler after ${what}`, () => {
      const r = sanitizeHtml(input);
      expect(r.html).toBe(expected);
      expect(r.removed).toEqual(["event-handler attribute"]);
      expect(sanitizeHtml(r.html)).toEqual({ html: r.html, removed: [] });
    });
  }

  it("finds the tag a comment or a quoted value hides", () => {
    for (const input of [
      '<!-- <a title="--><svg/onload=alert(1)>">',
      '<a title="<svg/onload=alert(1)>">',
    ]) {
      const r = sanitizeHtml(input);
      expect(r.html).not.toContain("onload");
      expect(r.removed).toEqual(["event-handler attribute"]);
    }
  });

  it("keeps on… inside a bare or quoted value, where it is no attribute", () => {
    for (const html of [
      "<img src=a/onload=x>",
      '<a href="/turn/online=1">x</a>',
      '<p class="x"data-on="1"one-thing="2">y</p>',
    ]) {
      expect(sanitizeHtml(html)).toEqual({ html, removed: [] });
    }
  });

  it("empties a javascript: URL behind a slash or a quote", () => {
    const r = sanitizeHtml(
      '<a/href="javascript:x()">a</a><a title="t"href=javascript:y()>b</a>',
    );
    expect(r.html).toBe('<a/href="">a</a><a title="t"href=>b</a>');
    expect(r.removed).toEqual(["javascript: URL"]);
  });

  it("stays linear on tags nested in quoted values", () => {
    const hostile = '<a x="'.repeat(200_000);
    const t0 = performance.now();
    const r = sanitizeHtml(hostile + "<svg/onload=x>");
    expect(r.html).not.toContain("onload");
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it("the linter flags the same handlers", () => {
    for (const html of ["<svg/onload=x></svg>", '<img src="a"onerror=x>']) {
      expect(
        diagnoseHtml(html).some((d) => d.message.includes("event-handler")),
      ).toBe(true);
    }
  });
});

describe("sanitizeHtml — javascript: URLs", () => {
  it("neutralizes a javascript: href to an empty value", () => {
    const r = sanitizeHtml('<a href="javascript:alert(1)">click</a>');
    expect(r.html).toBe('<a href="">click</a>');
    expect(r.removed).toContain("javascript: URL");
  });

  it("neutralizes a javascript: src", () => {
    const r = sanitizeHtml("<iframe src='javascript:evil()'></iframe>");
    expect(r.html).toBe("<iframe src=''></iframe>");
    expect(r.removed).toContain("javascript: URL");
  });

  it("leaves a normal http/relative URL untouched", () => {
    const r = sanitizeHtml(
      '<a href="https://paged.media">p</a><img src="a.png">',
    );
    expect(r.html).toBe('<a href="https://paged.media">p</a><img src="a.png">');
    expect(r.removed).toEqual([]);
  });
});

describe("sanitizeHtml — the URL-scheme and attribute rules", () => {
  it("empties a vbscript: URL in a URL attribute", () => {
    const r = sanitizeHtml('<a href="vbscript:MsgBox(1)">x</a>');
    expect(r.html).toBe('<a href="">x</a>');
    expect(r.removed).toEqual(["vbscript: URL"]);
  });

  it("empties a data: document on a link, a frame, an object and a form", () => {
    const r = sanitizeHtml(
      '<a href="data:text/html,<b>x</b>">a</a>' +
        "<iframe src='data:text/html;base64,PGI+'></iframe>" +
        "<object data=data:text/html,x></object>" +
        '<form action="data:text/html,x"><button formaction="data:text/html,y">b</button></form>',
    );
    expect(r.html).toBe(
      "<a href=\"\">a</a><iframe src=''></iframe><object data=></object>" +
        '<form action=""><button formaction="">b</button></form>',
    );
    expect(r.removed).toEqual(["data: URL"]);
  });

  it("keeps a data: picture on a picture element, byte for byte", () => {
    const html =
      '<img src="data:image/png;base64,AAAA"><video poster="data:image/jpeg;base64,BBBB"></video>' +
      '<svg><image href="data:image/png;base64,CCCC"/></svg>';
    const r = sanitizeHtml(html);
    expect(r.html).toBe(html);
    expect(r.removed).toEqual([]);
  });

  it("empties a data: picture where it is not a picture", () => {
    const r = sanitizeHtml(
      '<a href="data:image/svg+xml,<svg/>">a</a><iframe src="data:image/svg+xml,<svg/>"></iframe>',
    );
    expect(r.html).toBe('<a href="">a</a><iframe src=""></iframe>');
    expect(r.removed).toEqual(["data: URL"]);
  });

  it("empties a srcset with an executable candidate", () => {
    const r = sanitizeHtml('<img srcset="a.png 1x, javascript:x() 2x">');
    expect(r.html).toBe('<img srcset="">');
    expect(r.removed).toEqual(["javascript: URL"]);
  });

  it("empties a srcdoc", () => {
    const r = sanitizeHtml('<iframe srcdoc="<p>inner</p>"></iframe>');
    expect(r.html).toBe('<iframe srcdoc=""></iframe>');
    expect(r.removed).toEqual(["nested document"]);
  });

  it("reads a scheme through padding and character references", () => {
    const r = sanitizeHtml(
      '<a href=" vb&#115;cript:x">a</a><a href="&#100;ata:text/html,x">b</a>',
    );
    expect(r.html).toBe('<a href="">a</a><a href="">b</a>');
    expect(r.removed).toEqual(["vbscript: URL", "data: URL"]);
  });

  it("leaves data: and vbscript: text outside URL attributes alone", () => {
    const html =
      '<p title="data:text/html,x" data-note="vbscript:x">data:text/html,x</p>';
    const r = sanitizeHtml(html);
    expect(r.html).toBe(html);
    expect(r.removed).toEqual([]);
  });

  it("empties a refused value in a fragment that begins inside a tag", () => {
    // The element is unknown, so a data: URL is never a picture here.
    const r = sanitizeHtml(
      ' href="vbscript:x" src="data:image/png;base64,AAAA" srcdoc="<p>">t',
    );
    expect(r.html).toBe(' href="" src="" srcdoc="">t');
    expect(r.removed).toEqual([
      "vbscript: URL",
      "data: URL",
      "nested document",
    ]);
  });

  it("is idempotent over the new classes", () => {
    const once = sanitizeHtml(
      '<a href="vbscript:x">a</a><iframe srcdoc="<a href=data:text/html,x>" src="data:text/html,y"></iframe>',
    );
    const twice = sanitizeHtml(once.html);
    expect(twice.html).toBe(once.html);
    expect(twice.removed).toEqual([]);
  });

  it("decides as the template pass decides a bound value", () => {
    // One implementation: what the sanitizer empties in pasted markup is
    // what the template pass refuses to substitute, attribute by attribute.
    const values = [
      "javascript:x()",
      "vbscript:x",
      "data:text/html,x",
      "data:image/png;base64,AAAA",
      "data:image/svg+xml,x",
      "https://paged.media/a.png",
      "a.png",
    ];
    const places: Array<[string, string]> = [
      ["a", "href"],
      ["a", "title"],
      ["img", "src"],
      ["img", "srcset"],
      ["img", "href"],
      ["image", "href"],
      ["image", "xlink:href"],
      ["image", "src"],
      ["video", "poster"],
      ["iframe", "src"],
      ["iframe", "srcdoc"],
      ["object", "data"],
      ["form", "action"],
      ["button", "formaction"],
      ["body", "background"],
      ["div", "onclick"],
    ];
    let refusals = 0;
    for (const [tag, name] of places) {
      for (const value of values) {
        const rule = refusedAttribute(tag, name, value);
        const pasted = `<${tag} ${name}="${value}">`;
        const sanitized = sanitizeHtml(pasted).html;
        const rendered = renderWebFrameSource(
          { ...DEFAULT_SOURCE, html: `<${tag} ${name}="{{data.u}}">`, css: "" },
          { "data.u": value },
        );
        const templateRefused = rendered.diagnostics.some((d) =>
          d.message.startsWith("bound value left out of"),
        );
        expect([pasted, templateRefused]).toEqual([pasted, rule !== null]);
        // A `javascript:` URL goes from any pasted attribute, not only a
        // URL one: the one place the sanitizer takes more than the rule.
        const more = rule === null && value.startsWith("javascript:");
        expect([pasted, sanitized !== pasted]).toEqual([
          pasted,
          rule !== null || more,
        ]);
        if (rule !== null) refusals++;
      }
    }
    expect(refusals).toBeGreaterThan(30);
  });
});

describe("sanitizeHtml — well-formed passthrough + totality", () => {
  it("returns clean HTML byte-for-byte with empty removed", () => {
    const html =
      '<div class="a"><h1>Title</h1><p>Body <b>copy</b>.</p><img src="i.png"></div>';
    const r = sanitizeHtml(html);
    expect(r.html).toBe(html);
    expect(r.removed).toEqual([]);
  });

  it("passes the default source through unchanged", () => {
    const r = sanitizeHtml(DEFAULT_SOURCE.html);
    expect(r.html).toBe(DEFAULT_SOURCE.html);
    expect(r.removed).toEqual([]);
  });

  it("empty / non-string input never throws", () => {
    expect(sanitizeHtml("")).toEqual({ html: "", removed: [] });
    expect(sanitizeHtml(undefined as unknown as string)).toEqual({
      html: "",
      removed: [],
    });
  });

  it("reports every distinct class when several are present", () => {
    const r = sanitizeHtml(
      '<script>a()</script><a href="javascript:x()" onclick="y()">go</a>',
    );
    expect(r.removed).toContain("<script> element");
    expect(r.removed).toContain("event-handler attribute");
    expect(r.removed).toContain("javascript: URL");
    // Deduplicated, first-seen order (script → handler → URL pass order).
    expect(r.removed).toEqual([
      "<script> element",
      "event-handler attribute",
      "javascript: URL",
    ]);
  });

  it("the sanitized output is clean per the policy linter", () => {
    const r = sanitizeHtml(
      '<div><script>a()</script><button onclick="x()">b</button></div>',
    );
    // No ERROR-severity diagnostic survives (the <script> policy error is
    // gone because the element is gone).
    expect(diagnoseHtml(r.html).filter((d) => d.severity === "error")).toEqual(
      [],
    );
  });
});
