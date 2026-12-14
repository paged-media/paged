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

// The stored-data contract of docs/adr/PM-0024. A change here does not fail a
// build; it loses every user's library, recovery journal and settings at the
// next update. These values change only with a migration and a new record.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

import {
  APP_BUNDLE_ID,
  HOST,
  isEditorUrl,
  ORIGIN,
  PRODUCT_NAME,
  SCHEME,
} from "../src/identity.ts";
import { format, stringsFor } from "../src/strings.ts";

test("the origin, product name and bundle identifier never change", () => {
  expect(SCHEME).toBe("app");
  expect(HOST).toBe("paged");
  expect(ORIGIN).toBe("app://paged");
  expect(PRODUCT_NAME).toBe("Paged");
  expect(APP_BUNDLE_ID).toBe("media.paged.paged");
});

test("package.json's productName names the profile directory", () => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dir, "../package.json"), "utf8"),
  );
  expect(manifest.productName).toBe(PRODUCT_NAME);
});

test("the app speaks German where the system prefers it, English otherwise", () => {
  expect(stringsFor(["de-AT", "en-US"]).quit).toBe("Paged beenden");
  expect(stringsFor(["fr-FR", "de-DE"]).quit).toBe("Paged beenden");
  expect(stringsFor(["en-GB"]).quit).toBe("Quit Paged");
  expect(stringsFor(["ja-JP"]).quit).toBe("Quit Paged");
  expect(Object.keys(stringsFor(["de"])).sort()).toEqual(
    Object.keys(stringsFor(["en"])).sort(),
  );
  expect(format("{a} and {b} and {c}", { a: "1", b: "2" })).toBe(
    "1 and 2 and {c}",
  );
});

test("the editor's URLs are told apart by scheme and host (Node gives app: an opaque origin)", () => {
  expect(new URL("app://paged/").origin).toBe("null");
  expect(isEditorUrl("app://paged/")).toBe(true);
  expect(isEditorUrl("app://paged/assets/main.js?x=1")).toBe(true);
  for (const url of [
    undefined,
    "",
    "app://other/",
    "app://paged.evil/",
    "https://paged/",
    "app://u:p@paged/",
    "file:///x",
  ]) {
    expect(isEditorUrl(url)).toBe(false);
  }
});
