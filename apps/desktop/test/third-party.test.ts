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

// The npm notices writer the app's THIRD-PARTY-NOTICES.md and the
// `paged-node` bin share (tooling/js/npm-notices.mjs).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, test } from "bun:test";

// @ts-expect-error -- a plain .mjs build script, without declarations
import * as notices from "../../../tooling/js/npm-notices.mjs";

const { demote, fenced, npmNotices, npmPackageDir, npmPackages } = notices;

const scratch = mkdtempSync(join(tmpdir(), "paged-npm-notices-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const store = (
  key: string,
  name: string,
  manifest: object,
  licence?: string,
) => {
  const dir = join(scratch, "node_modules/.bun", key, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, ...manifest }),
  );
  if (licence) writeFileSync(join(dir, "LICENSE"), licence);
  return dir;
};

describe("npmPackageDir", () => {
  test("the package after the last node_modules/, scoped or not", () => {
    expect(
      npmPackageDir(
        "/r/node_modules/.bun/react@19.3.1/node_modules/react/cjs/react.js",
      ),
    ).toBe("/r/node_modules/.bun/react@19.3.1/node_modules/react");
    expect(
      npmPackageDir("/r/node_modules/.bun/@a+b@1/node_modules/@a/b/dist/x.js"),
    ).toBe("/r/node_modules/.bun/@a+b@1/node_modules/@a/b");
    expect(npmPackageDir("C:\\r\\node_modules\\ms\\index.js")).toBe(
      "C:/r/node_modules/ms",
    );
  });

  test("first-party code and the store itself are no package", () => {
    expect(npmPackageDir("/r/apps/editor/src/main.ts")).toBeUndefined();
    expect(npmPackageDir("/r/node_modules/.bun/x")).toBeUndefined();
  });
});

describe("npmPackages and npmNotices", () => {
  const react = store(
    "react@19.3.1",
    "react",
    { version: "19.3.1", license: "MIT" },
    "MIT License\n\nCopyright (c) Meta\n",
  );
  const scoped = store("@a+b@2.0.0", "@a/b", {
    version: "2.0.0",
    license: { type: "ISC" },
  });

  test("one entry per package directory, sorted, with the licence text", () => {
    const packages = npmPackages([
      join(react, "index.js"),
      join(react, "cjs/react.js"),
      join(scoped, "x.js"),
      "/r/src/own.ts",
    ]);
    expect(packages.map((p: { name: string }) => p.name)).toEqual([
      "@a/b",
      "react",
    ]);
    expect(packages[1]).toEqual({
      name: "react",
      version: "19.3.1",
      license: "MIT",
      text: "MIT License\n\nCopyright (c) Meta",
    });
    expect(packages[0].license).toBe('{"type":"ISC"}');
    expect(packages[0].text).toBeNull();
  });

  test("a package without any licence stops the notices", () => {
    const bare = store("bare@1.0.0", "bare", { version: "1.0.0" });
    expect(() => npmPackages([join(bare, "index.js")])).toThrow(
      "no licence found for bare",
    );
  });

  test("the file's format: heading, intro, one section per package", () => {
    const md = npmNotices(
      npmPackages([join(react, "index.js")]),
      "The bundle includes these.",
    );
    expect(md).toBe(
      [
        "# Third-party notices",
        "",
        "The bundle includes these.",
        "",
        "## react 19.3.1",
        "",
        "Licence: MIT",
        "",
        "```text",
        "MIT License\n\nCopyright (c) Meta",
        "```",
        "",
      ].join("\n"),
    );
    expect(npmNotices([], "x", "Other").startsWith("# Other\n")).toBe(true);
  });
});

describe("fenced and demote", () => {
  test("a fence is longer than any run of backticks in its text", () => {
    expect(fenced("MIT")).toBe("```text\nMIT\n```");
    expect(fenced("use `x`")).toBe("```text\nuse `x`\n```");
    expect(fenced("```js\nx\n```")).toBe("````text\n```js\nx\n```\n````");
  });

  test("headings move one level down, outside fences only", () => {
    expect(demote("# A\n\n## B\n###### F\n#tag")).toBe(
      "## A\n\n### B\n###### F\n#tag",
    );
    expect(
      demote(["# Licence", "```text", "# kept", "```", "## Next"].join("\n")),
    ).toBe(["## Licence", "```text", "# kept", "```", "### Next"].join("\n"));
  });

  test("a shorter fence inside a longer one does not close it", () => {
    const md = [
      "## Crate",
      "````text",
      "# Code",
      "```",
      "# Fonts",
      "```",
      "````",
      "## After",
    ].join("\n");
    expect(demote(md)).toBe(
      [
        "### Crate",
        "````text",
        "# Code",
        "```",
        "# Fonts",
        "```",
        "````",
        "### After",
      ].join("\n"),
    );
    // A tilde fence closes only on tildes; a backtick line with text is no close.
    expect(demote(["~~~", "```", "# in", "~~~", "# out"].join("\n"))).toBe(
      ["~~~", "```", "# in", "~~~", "## out"].join("\n"),
    );
    expect(
      demote(["```text", "``` not a close", "# in", "```", "# out"].join("\n")),
    ).toBe(["```text", "``` not a close", "# in", "```", "## out"].join("\n"));
  });

  test("the generated notices nest whole: a fenced licence quoting code stays inside", () => {
    const notices = npmNotices(
      [
        {
          name: "q",
          version: "1.0.0",
          license: "MIT",
          text: "# Q\n```\n# code\n```",
        },
      ],
      "Intro.",
      "Packages",
    );
    expect(demote(notices)).toBe(
      [
        "## Packages",
        "",
        "Intro.",
        "",
        "### q 1.0.0",
        "",
        "Licence: MIT",
        "",
        "````text",
        "# Q",
        "```",
        "# code",
        "```",
        "````",
        "",
      ].join("\n"),
    );
  });
});
