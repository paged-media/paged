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

// Editor ADR 1257 — a browser that cannot run the editor gets a page that
// says so, and a server without the isolation headers is named as the cause.

import { createStrings } from "@paged-media/strings";
import { expect, test } from "bun:test";
import {
  showUnsupported,
  unsupportedReason,
} from "../../src/boot/unsupported-page";

const able = { isolated: true, offscreenCanvas: true, webkit: false };

test("a browser that can run the editor has no reason against it", () => {
  expect(unsupportedReason(able)).toBeNull();
  // An isolated WebKit page runs: only what is missing counts.
  expect(unsupportedReason({ ...able, webkit: true })).toBeNull();
});

test("WebKit without isolation, or no OffscreenCanvas, is the browser's", () => {
  expect(unsupportedReason({ ...able, isolated: false, webkit: true })).toBe(
    "browser",
  );
  expect(unsupportedReason({ ...able, offscreenCanvas: false })).toBe(
    "browser",
  );
});

test("another browser without isolation is the server's", () => {
  expect(unsupportedReason({ ...able, isolated: false })).toBe("server");
});

test("the page replaces what was starting and names the way out", () => {
  const root = document.createElement("div");
  root.innerHTML = "<div id='starting'>Paged.</div>";
  showUnsupported(root, "browser", createStrings());
  expect(root.querySelector("#starting")).toBeNull();
  expect(root.querySelector("h1")!.textContent).toBe(
    "Paged does not run in this browser",
  );
  expect(root.textContent).toContain("Chrome, Edge or Firefox");
  expect(root.querySelector("pre")).toBeNull();

  showUnsupported(root, "server", createStrings());
  expect(root.querySelector("pre")!.textContent).toContain(
    "Cross-Origin-Embedder-Policy: credentialless",
  );
});
