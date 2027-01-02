#!/usr/bin/env node
/**
 * Preset guard: a preset of the editor profile may not name a surface that
 * is not there (docs/archive/editor/composable-editor-plan.md, A6; it replaces the solo
 * profile guard of ADR 213).
 *
 * A preset is an ALLOW-LIST. It names the host panels, tools, menus, rail
 * launchers, commands and bundles an editor keeps. That direction is
 * deliberate (a deny-list would leak every new host panel into every
 * preset), but it buys the opposite failure, and this gate exists for it:
 * a panel or tool renamed host-side silently DROPS OUT of the preset.
 * Nothing breaks or throws; the editor boots one panel poorer, and the only
 * way to notice is to have known it was there.
 *
 * The presets are read as data (`apps/canvas/src/profiles/presets.ts`,
 * resolved through their `extends` chain), and every id is checked against
 * the surface inventory of ADR 227 (`scripts/surface/enumerate.mjs`), which
 * reads host surfaces from the code that registers them and plugin
 * surfaces from each bundle's own manifest. A glob must match at least one
 * id. Written after a first draft of the draw profile named a draw
 * "layers" panel that has never existed.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// By path: this script is not a workspace package of its own.
import { commandsOfTable } from "../packages/shell/src/profile/menu-table.ts";
import { CORE_MENUS } from "../packages/shell/src/chrome/menu/tree.ts";
import {
  BUNDLES_ENTRY,
  globMatches,
  resolveProfile,
} from "../packages/shell/src/profile/index.ts";

import {
  PAGED_FILE_PRESETS,
  PRESETS,
} from "../apps/canvas/src/profiles/presets.ts";
import { BUILT_IN_TOOLS } from "../packages/tools/src/built-in-tools.ts";
import { enumerateSurface } from "./surface/enumerate.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");

const surface = enumerateSurface(REPO);
const idsOf = (kind) =>
  surface.items.filter((i) => i.kind === kind).map((i) => i.id);
const known = {
  panel: idsOf("panel"),
  // Every host tool, planned ones included: a planned tool is registered
  // and drawn as an honest stub, so a preset may name it.
  tool: [...new Set([...idsOf("tool"), ...BUILT_IN_TOOLS.map((t) => t.id)])],
  command: idsOf("command"),
  menu: [
    ...new Set([
      ...CORE_MENUS,
      ...idsOf("menu").map((path) => path.split("/")[0]),
    ]),
  ],
  bundle: surface.bundles.map((b) => b.id),
  documentKind: surface.plumbing
    .filter((p) => p.kind === "documentKind")
    .map((p) => p.id),
};

const failures = [];
const check = (preset, where, kind, id) => {
  if (id === BUNDLES_ENTRY) return;
  // Either may stand for many: a profile's pattern, and a family of
  // commands the code registers by a prefix.
  if (!known[kind].some((k) => globMatches(id, k) || globMatches(k, id))) {
    failures.push(
      `${preset}: ${where} names ${kind} "${id}", which nothing registers`,
    );
  }
};
const named = (region) =>
  region && region.kind === "list"
    ? region.items.flatMap(function flat(item) {
        if (typeof item === "string") return [item];
        if (item.kind === "group") return item.items.flatMap(flat);
        return [];
      })
    : [];

/** The command of a panel, `paged.panel.show.<panel id>`. */
const SHOW_PANEL = "paged.panel.show.";
/** Is `id` a panel of `profile`: one it names, one its slots hold, or one
 *  of its bundles'? */
const hasPanel = (profile, id) =>
  profile.panels.includes(id) ||
  profile.modes.some?.((m) =>
    [m.slots?.left, m.slots?.inspector, ...(m.slots?.tabs ?? [])].includes(id),
  ) ||
  (profile.bundles !== "all" &&
    profile.bundles.some((b) => id.startsWith(`${b}.`)));

let presets = 0;
// A host that stores `.paged` files has other profiles behind some names.
const every = [
  ...Object.keys(PRESETS).map((name) => [name, name, PRESETS]),
  ...Object.keys(PAGED_FILE_PRESETS)
    .filter((name) => PAGED_FILE_PRESETS[name] !== PRESETS[name])
    .map((name) => [`${name} (.paged)`, name, PAGED_FILE_PRESETS]),
];
for (const [name, id, from] of every) {
  presets++;
  const { profile, problems } = resolveProfile({ extends: id }, from);
  for (const p of problems) failures.push(`${name}: ${p.path}: ${p.message}`);

  if (profile.bundles !== "all") {
    for (const id of profile.bundles) check(name, "bundles", "bundle", id);
  }
  if (profile.panels !== "all") {
    for (const id of profile.panels) check(name, "panels", "panel", id);
  }
  if (profile.modes !== "all") {
    profile.modes.forEach((mode, i) => {
      const at = `modes[${i}]`;
      const slots = mode.slots;
      if (slots?.left) check(name, `${at}.slots.left`, "panel", slots.left);
      for (const id of slots?.tabs ?? [])
        check(name, `${at}.slots.tabs`, "panel", id);
      if (slots?.inspector)
        check(name, `${at}.slots.inspector`, "panel", slots.inspector);
      if (slots?.canvas?.startsWith("panel:"))
        check(name, `${at}.slots.canvas`, "panel", slots.canvas.slice(6));
      for (const id of mode.paletteSuggestions ?? [])
        check(name, `${at}.paletteSuggestions`, "command", id);
    });
  }
  const r = profile.regions;
  for (const id of named(r["tool-rail"]))
    check(name, "regions.tool-rail", "tool", id);
  for (const id of named(r["panel-rail"]))
    check(name, "regions.panel-rail", "panel", id);
  for (const id of named(r.menubar)) check(name, "regions.menubar", "menu", id);
  for (const region of ["header", "actions-bar"]) {
    for (const id of named(r[region]))
      check(name, `regions.${region}`, "command", id);
  }
  // An application's menu table (ADR 1265): every row's command exists, and
  // a command of its own module that no row names is a choice, listed.
  const menus = profile.application?.menus;
  if (menus) {
    const rows = commandsOfTable(menus);
    for (const id of rows) {
      // A row that shows a panel: one this application has.
      const panel = id.startsWith(SHOW_PANEL) && id.slice(SHOW_PANEL.length);
      if (!panel) check(name, "application.menus", "command", id);
      else if (profile.panels !== "all" && !hasPanel(profile, panel))
        failures.push(
          `${name}: application.menus shows panel "${panel}", which this preset does not have`,
        );
      else check(name, "application.menus", "panel", panel);
    }
    const twice = rows.filter((id, i) => rows.indexOf(id) !== i);
    for (const id of twice)
      failures.push(`${name}: application.menus names "${id}" twice`);
    const own = profile.bundles === "all" ? [] : profile.bundles.slice(0, 1);
    const absent = known.command.filter(
      (id) => own.some((b) => id.startsWith(`${b}.`)) && !rows.includes(id),
    );
    if (absent.length > 0)
      console.log(
        `  · ${name}: on no menu: ${absent.map((id) => id.split(".").at(-1)).join(", ")}`,
      );
  }
  const kind = profile.application?.documentKind;
  if (kind) check(name, "application.documentKind", "documentKind", kind);
  for (const id of profile.application?.exports ?? [])
    check(name, "application.exports", "command", id);
  console.log(
    `  ✓ ${name.padEnd(12)} ${profile.chain.join(" → ") || "(base)"}`,
  );
}

if (failures.length > 0) {
  console.error(`\nprofile-presets-guard: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `\nprofile presets OK — ${presets} preset(s), every id resolves against the code that registers it.`,
);
