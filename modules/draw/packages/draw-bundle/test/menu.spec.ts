/**
 * paged.draw — the menu entries name real commands.
 *
 * WHY THIS TEST EXISTS. `contribute.menu()` REFUSES an entry whose
 * command the bundle has not registered — deliberately, on the principle
 * that a menu item which accepts a click and does nothing is worse than
 * an absent one. That refusal happens at activate time in the browser,
 * so a single mistyped suffix here would surface as one quietly missing
 * menu item in the running app and nowhere else. Comparing the table
 * against the manifest catches it in CI instead, in milliseconds.
 *
 * It also catches the reverse drift: a command RENAMED in the manifest
 * while the menu table keeps pointing at the old id.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "bun:test";

import {
  DRAW_MENU_ENTRIES,
  HOST_MENU_ENTRIES,
  MENU_COMMAND_PREFIX,
  MENU_ENTRIES,
} from "../src/menu";

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, "..", "manifest.json");

const declared: string[] = JSON.parse(readFileSync(MANIFEST, "utf8"))
  .contributes.commands;

describe("draw menu entries", () => {
  it("every entry points at a command the manifest declares", () => {
    const declaredSet = new Set(declared);
    const missing = MENU_ENTRIES.map(
      ([, suffix]) => `${MENU_COMMAND_PREFIX}.${suffix}`,
    ).filter((id) => !declaredSet.has(id));
    expect(
      missing,
      `menu entries naming unknown commands: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("no command appears in two menu places", () => {
    const seen = new Map<string, string>();
    const dupes: string[] = [];
    for (const [path, suffix] of MENU_ENTRIES) {
      const prior = seen.get(suffix);
      if (prior) dupes.push(`${suffix}: "${prior}" and "${path}"`);
      else seen.set(suffix, path);
    }
    expect(dupes).toEqual([]);
  });

  it("no two entries share a path", () => {
    const paths = MENU_ENTRIES.map(([p]) => p);
    expect(paths.length).toBe(new Set(paths).size);
  });

  it("entries merging into a HOST menu use a host top-level segment", () => {
    // `Insert/…` and `Edit/…` merge into menus the host already owns.
    // Anything else must be under `Draw/`, or it silently mints a new
    // top-level menu nobody designed.
    const HOST_MENUS = ["Insert", "Edit"];
    const stray = MENU_ENTRIES.map(([p]) => p).filter((p) => {
      const top = p.split("/")[0];
      return top !== "Draw" && !HOST_MENUS.includes(top);
    });
    expect(stray, `unexpected top-level menus: ${stray.join(", ")}`).toEqual(
      [],
    );
  });

  it("covers a real share of the bundle's commands", () => {
    // A floor, not a target. If someone deletes the table the earlier
    // assertions all pass vacuously — an empty list names no unknown
    // command and has no duplicates.
    expect(MENU_ENTRIES.length).toBeGreaterThan(50);
    expect(MENU_ENTRIES.length).toBeLessThanOrEqual(declared.length);
  });
});

/** The Draw menu's own level `depth` (1: its top rows and submenus), in
 *  the table's order: a row's order is its position. */
function levelOf(depth: number, under = "Draw"): string[] {
  const out: string[] = [];
  for (const [path] of DRAW_MENU_ENTRIES) {
    const segments = path.split("/");
    if (segments.slice(0, depth).join("/") !== under) continue;
    const name = segments[depth];
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

const formerOf = (path: string) => MENU_ENTRIES.find(([p]) => p === path)?.[3];

describe("the Direct Layout routes (editor ADR 1248)", () => {
  it("the Draw menu lists the brief's eighteen entries in its order", () => {
    expect(levelOf(1)).toEqual([
      "Path",
      "Compound path",
      "Stroke",
      "Type on a path",
      "Graphic style",
      "Blend",
      "Repeat",
      "Pattern",
      "Symbol",
      "Live paint",
      "Objects on path",
      "Distort and warp",
      "Perspective",
      "Expand appearance",
      "Trace image…",
      "Rasterize…",
      "Text to vector…",
      "Update linked recipes",
    ]);
  });

  it("Distort and warp holds Puppet warp and Envelope distort, each with its former Object path", () => {
    expect(levelOf(2, "Draw/Distort and warp")).toEqual([
      "Puppet warp",
      "Envelope distort",
    ]);
    expect(formerOf("Draw/Distort and warp/Puppet warp")).toEqual([
      "Object/Puppet warp",
    ]);
    expect(levelOf(3, "Draw/Distort and warp/Envelope distort")).toEqual([
      "Make with warp",
      "Make with mesh",
      "Make with top object",
      "Edit contents",
      "Envelope mesh tool",
      "Expand",
    ]);
    for (const leaf of levelOf(3, "Draw/Distort and warp/Envelope distort"))
      expect(
        formerOf(`Draw/Distort and warp/Envelope distort/${leaf}`),
      ).toEqual([`Object/Envelope distort/${leaf}`]);
  });

  it("Perspective holds its plane verbs and the drawing grid, from Object and View", () => {
    expect(levelOf(2, "Draw/Perspective")).toEqual([
      "Attach to active plane",
      "Release with perspective",
      "Perspective grid",
    ]);
    expect(formerOf("Draw/Perspective/Attach to active plane")).toEqual([
      "Object/Perspective/Attach to active plane",
    ]);
    expect(formerOf("Draw/Perspective/Perspective grid/Show grid")).toEqual([
      "View/Perspective grid/Show grid",
    ]);
    expect(levelOf(3, "Draw/Perspective/Perspective grid")).toHaveLength(7);
  });

  it("the moved single rows name where they were", () => {
    expect(formerOf("Draw/Expand appearance")).toEqual([
      "Object/Expand appearance",
    ]);
    expect(formerOf("Draw/Rasterize…")).toEqual(["Object/Rasterize…"]);
    // Re-trace image keeps its own command (the panel's Re-trace, the
    // palette, scripts); chapter 33 routes its row to Trace image….
    expect(formerOf("Draw/Trace image…")).toEqual([
      "Draw/Image trace…",
      "Draw/Re-trace image",
    ]);
    expect(formerOf("Draw/Path/Create outlines")).toEqual([
      "Draw/Type/Create outlines",
    ]);
    expect(MENU_ENTRIES.some(([p]) => p === "Draw/Re-trace image")).toBe(false);
  });

  it("Insert ▸ More shapes holds the five shape dialogs, in the host's shapes section", () => {
    const shapes = HOST_MENU_ENTRIES.filter(([p]) =>
      p.startsWith("Insert/More shapes/"),
    );
    expect(
      shapes.map(([p, , group, order, former]) => [p, group, order, former]),
    ).toEqual([
      ["Insert/More shapes/Arc…", "shapes", 14, ["Object/Insert arc…"]],
      ["Insert/More shapes/Spiral…", "shapes", 15, ["Object/Insert spiral…"]],
      [
        "Insert/More shapes/Rectangular grid…",
        "shapes",
        16,
        ["Object/Insert rectangular grid…"],
      ],
      [
        "Insert/More shapes/Polar grid…",
        "shapes",
        17,
        ["Object/Insert polar grid…"],
      ],
      ["Insert/More shapes/Flare…", "shapes", 18, ["Object/Insert flare…"]],
    ]);
  });

  it("Select same and Edit colors stay in Edit, in its select and colors sections", () => {
    const first = (prefix: string) =>
      HOST_MENU_ENTRIES.filter(([p]) => p.startsWith(prefix)).sort(
        (a, b) => a[3] - b[3],
      )[0];
    expect(first("Edit/Select same/")?.slice(2, 4)).toEqual(["select", 11]);
    expect(first("Edit/Edit colors/")?.slice(2, 4)).toEqual(["colors", 30]);
  });
});
