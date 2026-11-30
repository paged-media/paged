#!/usr/bin/env node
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
// The reader of a test run's policy reports (scripts/csp-reports.mjs).
//
// Run: `bun test ./scripts/csp-reports.test.mjs` (`bun run test:csp-reports`).

import { test } from "node:test";
import assert from "node:assert/strict";

import { markdown, reportsOf, summarise } from "./csp-reports.mjs";

const reportUri = (over) =>
  JSON.stringify({
    "csp-report": {
      "document-uri": "http://127.0.0.1:5180/?doc=a",
      "violated-directive": "img-src",
      "effective-directive": "img-src",
      disposition: "report",
      "blocked-uri": "https://cdn.example/a.png",
      "source-file": "http://127.0.0.1:5180/assets/index-abc.js",
      "line-number": 12,
      ...over,
    },
  });

test("a report-uri body and a Reporting API list are both read", () => {
  assert.deepEqual(reportsOf(reportUri({})), [
    {
      disposition: "report",
      directive: "img-src",
      blocked: "https://cdn.example/a.png",
      source: "http://127.0.0.1:5180/assets/index-abc.js",
      line: 12,
      page: "http://127.0.0.1:5180/?doc=a",
    },
  ]);
  const listed = JSON.stringify([
    {
      type: "csp-violation",
      body: {
        disposition: "enforce",
        effectiveDirective: "connect-src",
        blockedURL: "https://far.example/x",
        sourceFile: "",
        lineNumber: 0,
        documentURL: "http://127.0.0.1:5180/",
      },
    },
    { type: "deprecation", body: {} },
  ]);
  assert.equal(reportsOf(listed).length, 1);
  assert.deepEqual(reportsOf("not json"), []);
  assert.deepEqual(reportsOf("{}"), []);
});

test("the summary counts per disposition and directive, and lists each violation once", () => {
  const s = summarise([
    ...reportsOf(reportUri({})),
    ...reportsOf(reportUri({ "document-uri": "http://127.0.0.1:5180/?doc=b" })),
    ...reportsOf(
      reportUri({
        "effective-directive": "require-trusted-types-for",
        disposition: "enforce",
        "blocked-uri": "trusted-types-sink",
      }),
    ),
  ]);
  assert.equal(s.total, 3);
  assert.deepEqual(s.byDirective, {
    "report img-src": 2,
    "enforce require-trusted-types-for": 1,
  });
  assert.equal(s.violations.length, 2);
  assert.deepEqual(s.violations[0], {
    disposition: "report",
    directive: "img-src",
    blocked: "https://cdn.example/a.png",
    where: "/assets/index-abc.js:12",
    count: 2,
    page: "/?doc=a",
  });
  assert.match(markdown(s), /\| report img-src \| 2 \|/);
  assert.match(markdown(summarise([])), /No report/);
});
