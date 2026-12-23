/**
 * paged.image — the menu entries name real commands.
 *
 * `contribute.menu()` REFUSES an entry whose command the bundle has not
 * registered, and that refusal happens at activate time in a browser —
 * so a mistyped suffix would surface as one quietly missing menu item
 * and nowhere else. Comparing the table against the manifest catches it
 * in CI instead. It also catches the reverse drift: a command renamed in
 * the manifest while the menu table still points at the old id.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "bun:test";

import type { BundleHost, MenuContribution } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { contributeMenu, MENU_COMMAND_PREFIX, MENU_ENTRIES } from "../src/menu";

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, "..", "manifest.json");

const declared: string[] = JSON.parse(readFileSync(MANIFEST, "utf8"))
  .contributes.commands;

describe("image menu entries", () => {
  it("every entry points at a command the manifest declares", () => {
    const set = new Set(declared);
    const missing = MENU_ENTRIES.map(
      ([, s]) => `${MENU_COMMAND_PREFIX}.${s}`,
    ).filter((id) => !set.has(id));
    expect(missing, `unknown commands: ${missing.join(", ")}`).toEqual([]);
  });

  it("undo and redo are NOT in the menu", () => {
    // The host owns Edit ▸ Undo. A second undo in a second menu driving
    // a DIFFERENT stack looks like the thing you know and destroys
    // something else — the most dangerous kind of duplicate.
    const suffixes = MENU_ENTRIES.map(([, s]) => s);
    expect(suffixes).not.toContain("undo");
    expect(suffixes).not.toContain("redo");
    // …and `claimTiles` is plumbing the compositor calls, not a verb.
    expect(suffixes).not.toContain("claimTiles");
  });

  it("no command and no path appears twice", () => {
    const suffixes = MENU_ENTRIES.map(([, s]) => s);
    expect(suffixes.length).toBe(new Set(suffixes).size);
    const paths = MENU_ENTRIES.map(([p]) => p);
    expect(paths.length).toBe(new Set(paths).size);
  });

  it("only the Image menu is used: the image's verbs left the host's menus", () => {
    const stray = MENU_ENTRIES.map(([p]) => p.split("/")[0]).filter(
      (t) => t !== "Image",
    );
    expect(stray, `unexpected top-level menus: ${stray.join(", ")}`).toEqual(
      [],
    );
  });

  it("covers a real share of the bundle's commands", () => {
    // A floor: with an empty table every assertion above passes
    // vacuously.
    expect(MENU_ENTRIES.length).toBeGreaterThan(15);
    expect(MENU_ENTRIES.length).toBeLessThanOrEqual(declared.length);
  });
});

/** The section a top-level row belongs to: a submenu takes the group of
 *  its first leaf, a leaf its own. */
function topLevel(): { label: string; group: string }[] {
  const seen = new Map<string, string>();
  for (const [path, , group] of MENU_ENTRIES) {
    const label = path.split("/")[1];
    if (!seen.has(label)) seen.set(label, group);
  }
  return [...seen].map(([label, group]) => ({ label, group }));
}

/** The rows of `menu` that `contributeMenu` registers on a host that does or does not
 *  support leaving a context from a command. */
function registered(canLeave: boolean, menu = "Image/"): MenuContribution[] {
  const rows: MenuContribution[] = [];
  const host = {
    supports: (feature: string) =>
      canLeave && feature === "shell.exitEditContext@1",
    contribute: {
      menu: (c: MenuContribution) => {
        rows.push(c);
        return { dispose() {} };
      },
    },
    log: { info() {} },
  } as unknown as BundleHost;
  contributeMenu(host, () => ({ dispose() {} }));
  return rows.filter((r) => r.path.startsWith(menu));
}

describe("the Direct Layout routes (editor ADR 1248)", () => {
  it("the top level is the brief's eighteen rows, in its order, in seven sections", () => {
    covers("menu:Image/Back to frame", "menu:Image/Commit image edits");
    expect(topLevel().map((r) => r.label)).toEqual([
      "Back to frame",
      "Commit image edits",
      "Image history",
      "Adjust…",
      "Auto-enhance",
      "Layers",
      "Selection",
      "Transform pixels",
      "Size and crop",
      "Rotate and flip",
      "Filters",
      "Brushes and fill",
      "Paths and type",
      "Generate",
      "Color mode and proof",
      "Image guides and rulers",
      "Slices, notes and counts",
      "Export image",
    ]);
    // Each section is one group at the top level, so the menu separates
    // the sections and nothing inside one.
    expect(topLevel().map((r) => r.group)).toEqual([
      ...["session", "session", "session"],
      ...["adjust", "adjust"],
      ...["structure", "structure"],
      ...["geometry", "geometry", "geometry"],
      ...["paint", "paint", "paint", "paint"],
      ...["workspace", "workspace", "workspace"],
      "export",
    ]);
  });

  it("New image… is Insert ▸ Documents and embeds, after the other modules' inserts", () => {
    covers("menu:Insert/Documents and embeds/New image…");
    expect(registered(true, "Insert/")).toMatchObject([
      {
        path: "Insert/Documents and embeds/New image…",
        command: "media.paged.image.command.newImage",
        group: "content",
        order: 53,
      },
    ]);
  });

  it("rows are registered in table order, a group's rows never split by another's", () => {
    const rows = registered(true);
    const orders = rows.map((r) => r.order ?? 0);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    // Within one menu level a group is contiguous: groups never
    // interleave. A submenu's group is its first leaf's.
    const groupOf = new Map<string, string>();
    const children = new Map<string, string[]>();
    for (const r of rows) {
      const parts = r.path.split("/");
      for (let d = 2; d <= parts.length; d++) {
        const node = parts.slice(0, d).join("/");
        if (groupOf.has(node)) continue;
        groupOf.set(node, r.group ?? "");
        const level = parts.slice(0, d - 1).join("/");
        children.set(level, [...(children.get(level) ?? []), node]);
      }
    }
    for (const [level, nodes] of children) {
      const groups = nodes.map((n) => groupOf.get(n));
      const runs = groups.filter((g, i) => i === 0 || groups[i - 1] !== g);
      expect(runs, level).toEqual([...new Set(runs)]);
    }
  });

  it("Back to frame leaves the image, offered only where the host can leave from a command", () => {
    covers("menu:Image/Back to frame");
    const back = (rows: MenuContribution[]) =>
      rows.find((r) => r.path === "Image/Back to frame");
    expect(back(registered(true))).toMatchObject({
      command: `${MENU_COMMAND_PREFIX}.backToFrame`,
      group: "session",
      scope: { editContext: "rasterImage" },
    });
    expect(back(registered(false))).toBeUndefined();
    expect(registered(false)).toHaveLength(MENU_ENTRIES.length - 1);
  });

  it("the image's workspace rows show only while the image is edited; the rest everywhere", () => {
    const scoped = registered(true)
      .filter((r) => r.scope !== undefined)
      .map((r) => r.path.split("/")[1]);
    expect([...new Set(scoped)]).toEqual([
      "Back to frame",
      "Rotate and flip",
      "Image guides and rulers",
      "Slices, notes and counts",
      "Export image",
    ]);
  });

  it("the rows the host's Object, Edit and View menus held name their former paths", () => {
    const former = new Map(
      MENU_ENTRIES.flatMap(([path, , , formerPaths]) =>
        (formerPaths ?? []).map((f) => [f, path] as const),
      ),
    );
    expect(
      Object.fromEntries([...former].filter(([f]) => !f.startsWith("Image/"))),
    ).toEqual({
      "Edit/Free transform": "Image/Transform pixels/Free transform",
      "Edit/Transform/Free distort": "Image/Transform pixels/Free distort",
      "Edit/Transform/Perspective": "Image/Transform pixels/Perspective",
      "Edit/Transform/Warp…": "Image/Transform pixels/Warp…",
      "Edit/Puppet warp…": "Image/Transform pixels/Puppet warp…",
      "Edit/Content-aware scale…":
        "Image/Transform pixels/Content-aware scale…",
      "Edit/Selection to path": "Image/Selection/Selection to path",
      "Edit/Path to selection": "Image/Selection/Path to selection",
      "Edit/Content-aware fill…": "Image/Brushes and fill/Content-aware fill…",
      "View/Show guides": "Image/Image guides and rulers/Show image guides",
      "View/Lock guides": "Image/Image guides and rulers/Lock image guides",
      "View/Snap to guides":
        "Image/Image guides and rulers/Snap to image guides",
      "View/Clear guides": "Image/Image guides and rulers/Clear image guides",
      "View/New guide…": "Image/Image guides and rulers/New image guide…",
      "View/Clear ruler": "Image/Image guides and rulers/Clear image ruler",
      "View/Rulers/Pixels": "Image/Image guides and rulers/Ruler units/Pixels",
      "View/Rulers/Inches": "Image/Image guides and rulers/Ruler units/Inches",
      "View/Rulers/Centimetres":
        "Image/Image guides and rulers/Ruler units/Centimetres",
      "View/Rulers/Millimetres":
        "Image/Image guides and rulers/Ruler units/Millimetres",
      "View/Slices from guides":
        "Image/Slices, notes and counts/Slices from guides",
      "View/Delete all slices":
        "Image/Slices, notes and counts/Delete all slices",
      "View/Delete all notes":
        "Image/Slices, notes and counts/Delete all notes",
      "View/Clear count": "Image/Slices, notes and counts/Clear count",
      "View/New count group": "Image/Slices, notes and counts/New count group",
      // The page's generator (the brief's chapter 33): outside the image
      // the row opens the host's Generate image panel.
      "Object/Generate image…": "Image/Generate/Generate image…",
    });
    // Every row but the new Back to frame and those that kept their path
    // (Adjust…, Auto-enhance, Selection, Generate) names where it was.
    const kept = MENU_ENTRIES.filter(([, , , formerPaths]) => !formerPaths).map(
      ([path]) => path.split("/").slice(0, 2).join("/"),
    );
    expect([...new Set(kept)]).toEqual([
      "Image/Back to frame",
      "Image/Adjust…",
      "Image/Auto-enhance",
      "Image/Selection",
      "Image/Generate",
    ]);
  });

  it("Commit image edits, Image history and Export image hold what the brief lists", () => {
    const under = (section: string) =>
      MENU_ENTRIES.filter(([p]) => p.startsWith(`Image/${section}/`)).map(
        ([p]) => p.slice(`Image/${section}/`.length),
      );
    expect(
      MENU_ENTRIES.find(([p]) => p === "Image/Commit image edits")?.[3],
    ).toEqual(["Image/Commit edits to the document"]);
    expect(under("Image history")).toEqual([
      "New snapshot",
      "History options…",
    ]);
    expect(under("Export image")).toEqual([
      "Apply adjustments to the file",
      "Save the adjusted file",
      "Export as…",
      "Export slices…",
    ]);
    expect(under("Transform pixels")).toEqual([
      "Free transform",
      "Free distort",
      "Perspective",
      "Warp…",
      "Puppet warp…",
      "Content-aware scale…",
    ]);
    expect(under("Slices, notes and counts")).toEqual([
      "Slices from guides",
      "Delete all slices",
      "Delete all notes",
      "Clear count",
      "New count group",
    ]);
  });
});
