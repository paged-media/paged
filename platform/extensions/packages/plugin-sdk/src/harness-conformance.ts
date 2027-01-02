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

// The two-way check of a manifest: what a bundle declares against what its
// activation on the headless host registers.

import type {
  BundleHost,
  PluginLogger,
  Disposable,
  KeybindingContribution,
  PagedBundle,
  PluginManifest,
} from "@paged-media/plugin-api";

import {
  createHeadlessHost,
  type HarnessOptions,
  type HeadlessHost,
} from "./harness.js";
import type { RecordedContribution } from "./harness-registries.js";

/** The manifest categories the two-way check compares. Each is a
 *  `contributes.*` list (or, for `keybindings`, the
 *  `capabilities.keybindings` flag) against what activation registered
 *  through the matching `host.contribute.*` door. `partTypes` is not one:
 *  it declares what the bundle persists, and no door registers it. */
export type ContributionCategory =
  | "tools"
  | "panels"
  | "commands"
  | "keybindings"
  | "editContexts"
  | "objectTypes"
  | "importers"
  | "exporters"
  | "documentKinds"
  | "presentations"
  | "views"
  | "objectModelKinds"
  | "objectModelCommands";

export const CONTRIBUTION_CATEGORIES: readonly ContributionCategory[] = [
  "tools",
  "panels",
  "commands",
  "keybindings",
  "editContexts",
  "objectTypes",
  "importers",
  "exporters",
  "documentKinds",
  "presentations",
  "views",
  "objectModelKinds",
  "objectModelCommands",
];

/** One category's drift, ids sorted. */
export interface CategoryDrift {
  /** The manifest declares it; the bundle never registered it. */
  declaredNotRegistered: string[];
  /** The bundle registered it; the manifest does not declare it. Under
   *  the default `'enforce'` mode the host adapter refuses these at
   *  registration, so the check activates in `'warn'` to see them all. */
  registeredNotDeclared: string[];
}

/** A declared id the check excuses, and why. For a registration the check
 *  cannot drive (it waits on something no headless host can produce).
 *  `reason` is required: an allowance that cannot say why is a blanket
 *  ignore. */
export interface ManifestAllowance {
  category: ContributionCategory;
  id: string;
  /** Which direction it excuses. Default `"declaredNotRegistered"`. */
  direction?: keyof CategoryDrift;
  reason: string;
}

export interface ManifestConformanceOptions extends HarnessOptions {
  /** Runs after activation and before the comparison: drive the trigger a
   *  lazy registration waits on (load a document, enter an edit context
   *  through `h.enterEditContext`, invoke a command, …). A trigger that
   *  is a host capability is driven through the harness options instead
   *  (e.g. `pages` makes `supports("viewport.pages@1")` true). */
  drive?: (h: HeadlessHost, host: BundleHost) => void | Promise<void>;
  /** Declared ids excused from the comparison, each with its reason.
   *  Allowances that match no drift come back in `unusedAllowances`. */
  allow?: readonly ManifestAllowance[];
  /** Activate on this headless host instead of booting one (the check
   *  then leaves it running). Its contribution log may already hold other
   *  bundles' entries; only the ones this activation adds are compared. */
  host?: HeadlessHost;
}

export interface ManifestConformanceReport {
  /** The bundle's manifest id. */
  bundle: string;
  categories: Record<ContributionCategory, CategoryDrift>;
  /** The allowances that excused a drift entry. */
  excused: ManifestAllowance[];
  /** Allowances that matched nothing — a gap that closed, or a typo. */
  unusedAllowances: ManifestAllowance[];
  /** What the host adapter logged while the bundle activated in `'warn'`
   *  mode (each one is a refusal under `'enforce'`). Empty when the caller
   *  passed its own `console`, which then receives them. */
  warnings: string[];
  /** Every category empty after the allowances, and no unused allowance. */
  ok: boolean;
}

/** What a bundle registered, per category, as the check reads it back. */
export type RegisteredContributions = Record<
  ContributionCategory,
  readonly string[]
>;

/** A `panels[]` entry that is a `*.panel.json` path is a design prototype
 *  the host does not interpret (see `PluginContributions.panels`), not an
 *  id the bundle promises to register. */
const isPanelPrototype = (entry: string): boolean =>
  entry.endsWith(".panel.json");

/**
 * The comparison itself, pure: the manifest's declarations against what
 * was registered. `checkManifestConformance` feeds it from a real
 * activation; it is exported so a host with its own recording can reuse
 * it.
 */
export function diffManifestContributions(
  manifest: PluginManifest,
  registered: RegisteredContributions,
  allow: readonly ManifestAllowance[] = [],
): Omit<ManifestConformanceReport, "bundle" | "warnings"> {
  const c = manifest.contributes ?? {};
  const declared: Record<ContributionCategory, readonly string[]> = {
    tools: c.tools ?? [],
    panels: (c.panels ?? []).filter((p) => !isPanelPrototype(p)),
    commands: c.commands ?? [],
    // A flag, not a list: declared means "this bundle registers keybindings".
    keybindings:
      manifest.capabilities?.keybindings === true
        ? ["capabilities.keybindings"]
        : [],
    editContexts: (c.editContexts ?? []).map((e) => e.type),
    objectTypes: (c.objectTypes ?? []).map((e) => e.type),
    importers: c.importers ?? [],
    exporters: c.exporters ?? [],
    documentKinds: c.documentKinds ?? [],
    presentations: c.presentations ?? [],
    views: c.views ?? [],
    objectModelKinds: (c.objectModel?.kinds ?? []).map((k) => k.kind),
    objectModelCommands: (c.objectModel?.commands ?? []).map((k) => k.id),
  };
  for (const a of allow) {
    if (!a.reason || a.reason.trim() === "") {
      throw new Error(
        `checkManifestConformance: the allowance for ${a.category} "${a.id}" has no reason`,
      );
    }
  }
  const used = new Set<ManifestAllowance>();
  const excused: ManifestAllowance[] = [];
  const excuse = (
    category: ContributionCategory,
    direction: keyof CategoryDrift,
    id: string,
  ): boolean => {
    const a = allow.find(
      (x) =>
        x.category === category &&
        x.id === id &&
        (x.direction ?? "declaredNotRegistered") === direction,
    );
    if (!a) return false;
    if (!used.has(a)) excused.push(a);
    used.add(a);
    return true;
  };
  const categories = {} as Record<ContributionCategory, CategoryDrift>;
  for (const cat of CONTRIBUTION_CATEGORIES) {
    const d = new Set(declared[cat]);
    let r = new Set(registered[cat]);
    // Keybindings carry no id to list: one registration satisfies the
    // flag; without the flag, each registration is reported by itself.
    if (cat === "keybindings" && d.size > 0 && r.size > 0) {
      r = new Set(d);
    }
    categories[cat] = {
      declaredNotRegistered: [...d]
        .filter((id) => !r.has(id) && !excuse(cat, "declaredNotRegistered", id))
        .sort(),
      registeredNotDeclared: [...r]
        .filter((id) => !d.has(id) && !excuse(cat, "registeredNotDeclared", id))
        .sort(),
    };
  }
  const unusedAllowances = allow.filter((a) => !used.has(a));
  const ok =
    unusedAllowances.length === 0 &&
    CONTRIBUTION_CATEGORIES.every(
      (cat) =>
        categories[cat].declaredNotRegistered.length === 0 &&
        categories[cat].registeredNotDeclared.length === 0,
    );
  return { categories, excused, unusedAllowances, ok };
}

/**
 * The TWO-WAY manifest ↔ registration check. The host adapter already
 * refuses a registration the manifest does not declare; nothing caught a
 * manifest promising a tool (or panel, command, importer, object kind, …)
 * that the bundle never registers. This activates `bundle` against a
 * recording headless host, plays `options.drive`, lets one macrotask run
 * (a registration queued behind a resolved promise or a zero timeout is
 * seen), and compares what was registered with what the manifest
 * declares, per category.
 *
 * A bundle with document kinds is activated once more per kind, on a host
 * that is the application of it (`HarnessOptions.application`), and what
 * either activation registered counts; with `options.application` or
 * `options.host` given it is activated there only.
 *
 * The bundle activates in `'warn'` mode unless `capabilityMode` says
 * otherwise, so an undeclared registration is reported instead of
 * aborting activation at the first one.
 *
 * Runner-agnostic: it returns the report; asserting on it (`ok`, or the
 * per-category lists) is the caller's.
 */
export async function checkManifestConformance(
  bundle: PagedBundle,
  options: ManifestConformanceOptions = {},
): Promise<ManifestConformanceReport> {
  const { drive, allow = [], host: given, ...harnessOptions } = options;
  const warnings = new Set<string>();
  const quiet: PluginLogger = {
    debug() {},
    info() {},
    warn(message: string) {
      warnings.add(message);
    },
    error(message: string, ...args: unknown[]) {
      console.error(message, ...args);
    },
  };
  // A bundle that declares a document kind registers more where it is the
  // application of that kind: it is activated as both, and what it
  // registered in either counts.
  const applications =
    given || harnessOptions.application !== undefined
      ? [harnessOptions.application]
      : [undefined, ...(bundle.manifest.contributes?.documentKinds ?? [])];
  const registered = {} as Record<ContributionCategory, string[]>;
  for (const cat of CONTRIBUTION_CATEGORIES) registered[cat] = [];
  for (const application of applications) {
    const h =
      given ??
      (await createHeadlessHost({
        ...harnessOptions,
        application,
        console: harnessOptions.console ?? quiet,
        capabilityMode: harnessOptions.capabilityMode ?? "warn",
      }));
    try {
      const one = await registeredBy(bundle, h, drive);
      for (const cat of CONTRIBUTION_CATEGORIES)
        registered[cat] = [...new Set([...registered[cat], ...one[cat]])];
    } finally {
      if (!given) h.dispose();
    }
  }
  return {
    bundle: bundle.manifest.id,
    ...diffManifestContributions(bundle.manifest, registered, allow),
    warnings: [...warnings],
  };
}

/** What one activation of `bundle` on `h` registers; it is unloaded after. */
async function registeredBy(
  bundle: PagedBundle,
  h: HeadlessHost,
  drive: ManifestConformanceOptions["drive"],
): Promise<RegisteredContributions> {
  const before = new Set(h.contributions);
  let loaded: Disposable | null = null;
  try {
    loaded = h.loadBundle(bundle);
    if (drive) await drive(h, h.host);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const mine = h.contributions.filter((e) => !before.has(e));
    const ids = (...kinds: RecordedContribution["kind"][]): string[] => [
      ...new Set(mine.filter((e) => kinds.includes(e.kind)).map((e) => e.id)),
    ];
    const id = bundle.manifest.id;
    const prefix = `plugin:${id}/`;
    const kinds = (await h.objects.kinds())
      .filter((k) => k.owner === id)
      .map((k) =>
        k.kind.startsWith(prefix) ? k.kind.slice(prefix.length) : k.kind,
      );
    const commands = (await h.objects.commands())
      .filter((k) => k.owner === id)
      .map((k) => k.id);
    return {
      tools: ids("tool"),
      // A schema panel registers both a synthesized React panel and its
      // schema; one id either way.
      panels: ids("panel", "schemaPanel"),
      commands: ids("command"),
      keybindings: mine
        .filter((e) => e.kind === "keybinding")
        .map(
          (e) =>
            `${(e.value as KeybindingContribution).key} → ${(e.value as KeybindingContribution).command}`,
        ),
      editContexts: ids("editContext"),
      objectTypes: ids("objectType"),
      importers: ids("importer"),
      exporters: ids("exporter"),
      documentKinds: ids("documentKind"),
      presentations: ids("presentation"),
      views: ids("view"),
      objectModelKinds: [...new Set(kinds)],
      objectModelCommands: [...new Set(commands)],
    };
  } finally {
    loaded?.dispose();
  }
}
