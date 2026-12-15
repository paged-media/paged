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

import {
  lstat,
  mkdtemp,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import {
  helperPath,
  inspectLink,
  installLink,
  LINK_PATH,
  planLink,
  PRIVILEGED_SCRIPT,
  privilegedArgs,
} from "../src/cli-link.ts";

const EXE = "/Applications/Paged.app/Contents/MacOS/Paged";
const HELPER = "/Applications/Paged.app/Contents/Helpers/paged";

describe("planLink", () => {
  const base = { exePath: EXE, inApplications: true, dirWritable: true };

  test("the helper sits beside the main executable's folder", () => {
    expect(helperPath(EXE)).toBe(HELPER);
  });

  test("creates a missing link, as an administrator only when the folder is not writable", () => {
    expect(planLink({ ...base, existing: { kind: "missing" } })).toEqual({
      action: "create",
      link: LINK_PATH,
      target: HELPER,
      privileged: false,
    });
    expect(
      planLink({ ...base, dirWritable: false, existing: { kind: "missing" } }),
    ).toMatchObject({
      action: "create",
      privileged: true,
    });
  });

  test("leaves a link to this app alone and re-points one to another Paged app", () => {
    expect(
      planLink({ ...base, existing: { kind: "symlink", target: HELPER } }),
    ).toMatchObject({ action: "none" });
    expect(
      planLink({
        ...base,
        existing: {
          kind: "symlink",
          target: "/Users/a/Downloads/Paged.app/Contents/Helpers/paged",
        },
      }),
    ).toMatchObject({ action: "replace", target: HELPER });
  });

  test("never touches what is not its own", () => {
    for (const existing of [
      {
        kind: "symlink" as const,
        target: "../lib/node_modules/@paged-media/paged/bin/paged.js",
      },
      { kind: "symlink" as const, target: "/opt/homebrew/bin/paged" },
      { kind: "other" as const },
    ]) {
      expect(planLink({ ...base, existing })).toMatchObject({
        action: "conflict",
        existing,
      });
    }
  });

  test("asks to move a translocated app or one outside Applications first", () => {
    const translocated =
      "/private/var/folders/xy/T/AppTranslocation/ABC/d/Paged.app/Contents/MacOS/Paged";
    expect(
      planLink({
        ...base,
        exePath: translocated,
        existing: { kind: "missing" },
      }),
    ).toEqual({
      action: "move-app",
      reason: "translocated",
    });
    expect(
      planLink({
        ...base,
        inApplications: false,
        existing: { kind: "missing" },
      }),
    ).toEqual({
      action: "move-app",
      reason: "not-in-applications",
    });
  });
});

describe("the administrator script", () => {
  test("takes every path as an argument, never as script text", () => {
    const plan = {
      link: "/usr/local/bin/paged",
      target: "/Applications/Pa\"ged's $(x).app/Contents/Helpers/paged",
    };
    const args = privilegedArgs(plan);
    expect(args.slice(-3)).toEqual(["/usr/local/bin", plan.target, plan.link]);
    const script = PRIVILEGED_SCRIPT.join("\n");
    expect(script).not.toContain(plan.target);
    expect(script).toContain("quoted form of item 2 of argv");
    // It refuses to replace anything but a missing path or a symbolic link.
    expect(script).toContain("/bin/test ! -e");
    expect(script).toContain("/bin/test -L");
  });
});

describe("installLink and inspectLink (unprivileged, in a temporary folder)", () => {
  test("create, then replace atomically", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paged-cli-link-"));
    try {
      const link = join(dir, "bin", "paged");
      expect(await inspectLink(link)).toEqual({ kind: "missing" });
      expect(
        await installLink({
          link,
          target: "/A.app/Contents/Helpers/paged",
          privileged: false,
        }),
      ).toEqual({ ok: true });
      expect(await readlink(link)).toBe("/A.app/Contents/Helpers/paged");
      expect(
        await installLink({
          link,
          target: "/B.app/Contents/Helpers/paged",
          privileged: false,
        }),
      ).toEqual({ ok: true });
      expect(await inspectLink(link)).toEqual({
        kind: "symlink",
        target: "/B.app/Contents/Helpers/paged",
      });
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      const other = join(dir, "other");
      await writeFile(other, "#!/bin/sh\n");
      expect(await inspectLink(other)).toEqual({ kind: "other" });
      await symlink("x", join(dir, "dangling"));
      expect(await inspectLink(join(dir, "dangling"))).toEqual({
        kind: "symlink",
        target: "x",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
