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

// Paged ▸ Install Command Line Tools: a symbolic link from /usr/local/bin/paged
// to the native `paged` inside the app (Contents/Helpers/paged). The link
// names the app's path, so it keeps working when an update replaces the app
// in place, and the next `paged` runs the new binary.
//
// The decision is planLink, a pure function the tests hold: it never touches
// a file it does not own (an npm-installed `paged`, a script, a directory),
// and it asks for an administrator only when /usr/local/bin is not writable.
// installLink carries a plan out.

import { execFile } from "node:child_process";
import {
  lstat,
  mkdir,
  readlink,
  rename,
  symlink,
  access,
  constants,
} from "node:fs/promises";
import { dirname, join } from "node:path";

export const LINK_DIR = "/usr/local/bin";
export const LINK_PATH = `${LINK_DIR}/paged`;

/** The native `paged` of the app whose main executable is `exePath`
 *  (`<App>.app/Contents/MacOS/<name>` → `<App>.app/Contents/Helpers/paged`). */
export function helperPath(exePath: string): string {
  return join(dirname(dirname(exePath)), "Helpers", "paged");
}

/** macOS runs an app opened straight from a download, still quarantined,
 *  from a randomized read-only copy (App Translocation). A link to that copy
 *  breaks as soon as the app quits. */
export function isTranslocated(exePath: string): boolean {
  return exePath.includes("/AppTranslocation/");
}

/** What is at the link's path now. */
export type Existing =
  { kind: "missing" } | { kind: "symlink"; target: string } | { kind: "other" };

export type LinkPlan =
  /** The app runs from a place a link should not point into. */
  | { action: "move-app"; reason: "translocated" | "not-in-applications" }
  /** The link exists and points at this app's binary. */
  | { action: "none"; link: string; target: string }
  /** Create the link, or re-point one that names another Paged app. */
  | {
      action: "create" | "replace";
      link: string;
      target: string;
      privileged: boolean;
    }
  /** Something that is not ours is there: leave it. */
  | { action: "conflict"; link: string; existing: Existing };

/** A link this menu made, to any Paged app's binary. */
function isPagedAppLink(target: string): boolean {
  return /\.app\/Contents\/Helpers\/paged$/.test(target);
}

export function planLink(input: {
  exePath: string;
  inApplications: boolean;
  existing: Existing;
  /** /usr/local/bin exists and this user may write it. */
  dirWritable: boolean;
}): LinkPlan {
  const { exePath, inApplications, existing, dirWritable } = input;
  if (isTranslocated(exePath))
    return { action: "move-app", reason: "translocated" };
  if (!inApplications)
    return { action: "move-app", reason: "not-in-applications" };
  const target = helperPath(exePath);
  switch (existing.kind) {
    case "missing":
      return {
        action: "create",
        link: LINK_PATH,
        target,
        privileged: !dirWritable,
      };
    case "symlink":
      if (existing.target === target)
        return { action: "none", link: LINK_PATH, target };
      if (isPagedAppLink(existing.target)) {
        return {
          action: "replace",
          link: LINK_PATH,
          target,
          privileged: !dirWritable,
        };
      }
      return { action: "conflict", link: LINK_PATH, existing };
    case "other":
      return { action: "conflict", link: LINK_PATH, existing };
  }
}

export async function inspectLink(path: string = LINK_PATH): Promise<Existing> {
  try {
    const st = await lstat(path);
    if (st.isSymbolicLink())
      return { kind: "symlink", target: await readlink(path) };
    return { kind: "other" };
  } catch {
    return { kind: "missing" };
  }
}

export async function dirWritable(dir: string = LINK_DIR): Promise<boolean> {
  try {
    await access(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The AppleScript that makes the link as an administrator. The paths reach
 *  the shell only through `quoted form of` the script's arguments, never
 *  spliced into the script text. It refuses to replace anything but a
 *  missing path or a symbolic link, checked again at the moment it runs. */
export const PRIVILEGED_SCRIPT = [
  "on run argv",
  "set d to quoted form of item 1 of argv",
  "set t to quoted form of item 2 of argv",
  "set l to quoted form of item 3 of argv",
  'do shell script "/bin/mkdir -p " & d & " && { /bin/test ! -e " & l & " || /bin/test -L " & l & "; } && /bin/ln -sfn " & t & " " & l with administrator privileges',
  "end run",
];

export function privilegedArgs(plan: {
  link: string;
  target: string;
}): string[] {
  return [
    ...PRIVILEGED_SCRIPT.flatMap((line) => ["-e", line]),
    dirname(plan.link),
    plan.target,
    plan.link,
  ];
}

export type InstallResult =
  { ok: true } | { ok: false; cancelled: boolean; message: string };

/** Carry out a create or replace plan. */
export async function installLink(plan: {
  link: string;
  target: string;
  privileged: boolean;
}): Promise<InstallResult> {
  if (plan.privileged) {
    return await new Promise((done) => {
      execFile(
        "/usr/bin/osascript",
        privilegedArgs(plan),
        (error, _stdout, stderr) => {
          if (!error) return done({ ok: true });
          // -128: the person cancelled the administrator prompt.
          const cancelled = /-128/.test(String(stderr));
          done({
            ok: false,
            cancelled,
            message: String(stderr).trim() || error.message,
          });
        },
      );
    });
  }
  try {
    await mkdir(dirname(plan.link), { recursive: true });
    // Beside the link, then renamed over it: the replace is atomic.
    const temporary = `${plan.link}.paged-${process.pid}`;
    await symlink(plan.target, temporary);
    await rename(temporary, plan.link);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      cancelled: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
