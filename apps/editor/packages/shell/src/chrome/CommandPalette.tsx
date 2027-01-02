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

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { t, useStrings, type Strings } from "@paged-media/strings";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "../components/ui/command";
import { AI_ASK_COMMAND } from "../ai/editor-ai";
import { aiUnavailableText, useAiAvailability } from "../ai/availability";
import { acceleratorLookup, prettyKey } from "./menu/accelerators";
import { useMenuReveal, useMenuRevealAvailable } from "./menu/reveal";
import {
  buildMenuTree,
  CORE_MENUS,
  indexMenuLeaves,
  type MenuLeafPlace,
} from "./menu/tree";
import { PoweredByClaude } from "../ai/powered-by-claude";
import { Icon } from "../icons";
import { paletteScore } from "./palette-score";
import { usePaletteRecents } from "./palette-recents";
import type { CommandContribution, CommandRegistry } from "../registries";
import {
  resultOffered,
  type SearchAction,
  type SearchContext,
  type SearchResult,
} from "../registries/search";
import { useRegistries } from "../state/registries-context";
import {
  createEmitter,
  scoped,
  useEditorScope,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";
import { useRegistryView } from "../state/live";
import { useChromeRegions } from "../state/chrome-regions";
import { filterByRegion } from "../profile/region-filter";
import { useEscapeHandler } from "../interaction/escape-arbiter";
import { useOptionalPaged } from "../state/paged-editor";
import type { PagedEditor } from "../state/paged-editor";
import { isEnabled } from "../registries/types";
import { useOptionalCanvasClient } from "../state/canvas-client-context";
import type { CommandApplicability } from "./applicability";
import { APPLICABILITY, MENU_BAR, menuLabel } from "./messages";
import { useOptionalWorkflowMode } from "../state/workflow-mode-context";
import { useDeclaredPageNoun } from "../state/page-noun";
import { categoryLabel, PALETTE } from "./messages";

/**
 * The palette's open/toggle event, one per editor (plan task E1).
 * The listener is the mounted palette; emitters are registered commands
 * (`paged.palette.toggle`, …) and the keybinding registry that routes
 * Cmd+K through them, which reach it through their editor's scope
 * without crossing the React context boundary.
 */
type PaletteAction = "toggle" | "open" | "close";
const PALETTE_EVENT = scoped("palette", () => createEmitter<PaletteAction>());

/** The command a "go to page" query runs (`paged.view.goToPage`, the
 *  canvas app's: `{ page }` is a page's id, name or position). */
export const GO_TO_PAGE_COMMAND = "paged.view.goToPage";

/** Emit a palette action in `scope`'s editor. Idempotent. */
export function notifyPalette(scope: EditorScope, action: PaletteAction): void {
  scope.get(PALETTE_EVENT).emit(action);
}

/** How long after an input method's composition ends an Enter still
 *  belongs to it (R10: a browser that sends the committing Enter after
 *  `compositionend`, unflagged, must not run a command with it). */
const IME_SETTLE_MS = 50;

/**
 * The kit's "looks like an AI prompt" heuristic: imperative
 * generate/fix verbs or a long natural-language query. It only tints the
 * footer's Ask action; asking is always that explicit action, never a
 * result (Direct Layout MN-2).
 */
function looksLikePrompt(query: string): boolean {
  if (query.trim().split(/\s+/).length > 3) return true;
  return /\b(make|generate|turn|prepare|create|shorten|fix|rewrite)\b/i.test(
    query,
  );
}

/**
 * Cmd+K-driven command bar. Reads from the active `CommandRegistry`
 * and invokes through the registry.
 *
 * CORRECTED 2026-08-07: this comment used to say that invoking through
 * the registry meant "visibility predicates apply uniformly". They did
 * not — `invoke` never read `when`, and this list was unfiltered, so
 * the palette offered every registered command in every context and ran
 * whatever was picked. The claim was plausible enough that nobody
 * checked, which is the more useful half of the lesson: a comment
 * asserting a guarantee is worth exactly as much as the test pinning
 * it. The gate now exists in `CommandRegistry.invoke`; the filtering
 * below is noise reduction on top of it, not the safety.
 *
 * Beside them: a Recent group (the editor's storage), a "Suggested
 * in <Mode>" group from the active ModeContribution, and the explicit
 * Ask action in the footer.
 *
 * Direct Layout MN-2 (editor ADR 1248): the search providers' results
 * (fields, styles, glyphs, help, settings: registries/search.ts), each
 * row's route in the menus, its live chord and why it cannot run, "Show
 * in menu" (the menu bar opens the way to the row, nothing is chosen),
 * old menu paths as aliases, and only what the host offers.
 */
/** The commands the palette offers: those whose `when` applies where the
 *  user is. Evaluated while the palette is open, so each opening reads the
 *  editor state of that moment; a closed palette offers nothing. */
function applicableCommands(
  commands: CommandRegistry,
  paged: PagedEditor | null,
  open: boolean,
): {
  here: CommandContribution[];
  why: Array<{ cmd: CommandContribution; reason: string }>;
} {
  if (!open) return { here: [], why: [] };
  const here: CommandContribution[] = [];
  const why: Array<{ cmd: CommandContribution; reason: string }> = [];
  for (const c of commands.list()) {
    const verdict: CommandApplicability = commands.applicability
      ? commands.applicability(c.id, paged)
      : commands.offered?.(c.id) === false
        ? { state: "absent" }
        : isEnabled(c.when, () => paged)
          ? { state: "here" }
          : { state: "disabled" };
    // A command the editor does not offer (a feature,
    // docs/composable-editor.md §6) is not in the palette at all; one that
    // does not apply HERE is listed with its reason (ADR 1218).
    if (verdict.state === "here") here.push(c);
    else if (verdict.state !== "absent")
      why.push({ cmd: c, reason: verdict.reason ?? t(APPLICABILITY.notHere) });
  }
  return { here, why };
}

/** One page as the palette's "Go to page" reads it. */
interface PaletteRow {
  selfId: string;
  index: number;
  name: string;
}

/** The page a "go to page …" query names: the text after one of the
 *  localized prefixes ("go to page 14", "page B-3", "p 4"), or null. */
export function goToPageQuery(query: string, words: string): string | null {
  const q = query.trim();
  const prefixes = words
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const prefix of prefixes) {
    if (q.toLowerCase().startsWith(prefix.toLowerCase())) {
      const rest = q.slice(prefix.length);
      // A one-letter prefix needs the number right after it ("p4"); a
      // word needs a space ("page 4", not "pages").
      if (prefix.length === 1 ? !/^\s*\d/.test(rest) : !/^\s/.test(rest))
        continue;
      const page = rest.trim();
      if (page !== "" && /^[+#]?[\p{L}\p{N}][\p{L}\p{N}.-]*$/u.test(page))
        return page.replace(/^#/, "");
    }
  }
  return null;
}

/** The page `token` names: a page whose name (folio) it is, else the page
 *  at that absolute position ("14", InDesign's "+14"). */
export function pageNamed(
  rows: readonly PaletteRow[],
  token: string,
): PaletteRow | null {
  const byName = rows.find((r) => r.name === token);
  if (byName) return byName;
  const n = Number(token.replace(/^\+/, ""));
  return Number.isInteger(n) ? (rows.find((r) => r.index === n) ?? null) : null;
}

/** The document's pages while the palette is open (null until read). */
function usePalettePages(open: boolean): PaletteRow[] | null {
  const client = useOptionalCanvasClient();
  const [rows, setRows] = useState<PaletteRow[] | null>(null);
  useEffect(() => {
    if (!open || !client) return;
    let live = true;
    client
      .collection<PaletteRow>("pages")
      .then((next) => {
        if (live) setRows([...next]);
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [open, client]);
  return rows;
}

/** What each provider found when the palette opened, by provider id. */
type ProviderResults = ReadonlyMap<string, readonly SearchResult[]>;
const NO_RESULTS: ProviderResults = new Map();

/** Asks every search provider for its results each time the palette
 *  opens (and when a provider comes or goes while it is open). */
function useProviderResults(
  open: boolean,
  context: () => SearchContext,
): ProviderResults {
  const registries = useRegistries();
  const providers = useRegistryView(registries.searchProviders);
  const [found, setFound] = useState<ProviderResults>(NO_RESULTS);
  const latest = useRef(context);
  useLayoutEffect(() => {
    latest.current = context;
  });
  useEffect(() => {
    if (!open) return;
    let live = true;
    // This opening's answers replace the last opening's.
    let fresh = true;
    const ctx = latest.current();
    for (const provider of providers.list()) {
      if (!provider.results) continue;
      const settle = (results: readonly SearchResult[]) => {
        if (!live) return;
        const base = fresh ? NO_RESULTS : null;
        fresh = false;
        setFound((prev) => new Map(base ?? prev).set(provider.id, results));
      };
      let answer: ReturnType<NonNullable<typeof provider.results>>;
      try {
        answer = provider.results(ctx);
      } catch {
        answer = [];
      }
      void Promise.resolve(answer)
        .then(settle)
        .catch(() => settle([]));
    }
    return () => {
      live = false;
    };
  }, [open, providers]);
  return open ? found : NO_RESULTS;
}

/** What the selection was when the palette opened. */
interface SelectionSnapshot {
  elements: readonly unknown[];
  content: unknown;
}

function snapshotSelection(
  paged: PagedEditor | null,
): SelectionSnapshot | null {
  if (!paged) return null;
  return {
    elements: [...(paged.selection?.elementSelection ?? [])],
    content: paged.contentSelection?.contentSelection ?? null,
  };
}

/** Puts back the selection the palette was opened over, where it moved
 *  (Escape returns to the selection: the brief's 02, task 2, and 11.37).
 *  Nothing is written when it did not move. */
function restoreSelection(
  paged: PagedEditor | null,
  snap: SelectionSnapshot | null,
): void {
  if (!paged || !snap) return;
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const selection = paged.selection;
  if (selection && !same(selection.elementSelection, snap.elements))
    selection.setElementSelection([
      ...(snap.elements as typeof selection.elementSelection),
    ]);
  const content = paged.contentSelection;
  if (content && !same(content.contentSelection, snap.content))
    content.setContentSelection(
      snap.content as typeof content.contentSelection,
    );
}

/** A row's secondary action: a control the pointer presses on the row
 *  (the keyboard's is Shift+Enter, the footer names it). It never chooses
 *  the row. Not a button: the row is a listbox option, which holds no
 *  interactive content (WCAG 4.1.2, axe nested-interactive), and an
 *  option's children are presentational to assistive technology anyway. */
function RowAction({
  label,
  onAct,
  attrs,
  inGreyed = false,
}: {
  label: string;
  onAct: () => void;
  attrs?: Record<string, string>;
  /** On a greyed row, which is muted already: no transparency of its own
   *  on top (see `greyed`). */
  inGreyed?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-auto cursor-pointer rounded-sm border px-1.5 text-note leading-5 ${inGreyed ? "" : "opacity-80 hover:opacity-100"}`}
      style={{ borderColor: "var(--pg-border)" }}
      // A press here must not move cmdk's highlight or choose the row.
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onAct();
      }}
      {...attrs}
    >
      {label}
    </span>
  );
}

/** A row's route in the menus, as the bar shows it ("View ▸ Editing aids
 *  ▸ Text threads"), and in English for search. */
function routeText(
  place: MenuLeafPlace,
  strings: Strings,
): { shown: string; english: string } {
  const leaf = place.leaf;
  const leafShown =
    leaf.panelOf !== undefined
      ? strings.t(MENU_BAR.namesakePanel, {
          name: menuLabel(strings, leaf.panelOf),
        })
      : menuLabel(strings, leaf.label);
  return {
    shown: [...place.path.map((s) => menuLabel(strings, s)), leafShown].join(
      " ▸ ",
    ),
    english: [
      ...place.path,
      leaf.panelOf !== undefined ? `${leaf.panelOf} panel` : leaf.label,
    ].join(" › "),
  };
}

export function CommandPalette() {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = useOptionalPaged();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The highlighted row (cmdk's value): Shift+Enter acts on it.
  const [active, setActive] = useState("");
  // The footer's Shift+Enter hint: a greyed row names it as its
  // description, so a screen reader hears how to reach Show in menu.
  const secondaryHintId = useId();
  const registries = useRegistries();
  // Read during render through views (state/live.ts, ADR 229): the
  // registries keep their identity while bundles register into them, so a
  // value computed from the registry itself would be kept for good.
  const commands = useRegistryView(registries.commands);
  const keybindings = useRegistryView(registries.keybindings);
  const modes = useRegistryView(registries.modes);
  const menus = useRegistryView(registries.menus);
  const features = useRegistryView(registries.features);
  const providers = useRegistryView(registries.searchProviders);
  const chrome = useChromeRegions();
  const menuReveal = useMenuReveal();
  const canReveal = useMenuRevealAvailable();

  // E3 — command id -> the key that runs it. `KeybindingRegistry.list()`
  // is the same source `Help > Keyboard shortcuts` renders, so the two
  // cannot drift into disagreeing about what a key does. First binding
  // wins: cmd+ and ctrl+ are registered as SEPARATE contributions for
  // one command, and showing both would double the width of every row.
  // Built from the keybinding VIEW. A value keyed on the registry object
  // is built once at first render, before any plugin has registered a
  // binding, and never recomputes: that is exactly what happened once,
  // 82 bindings live and 0 accelerators drawn. The view is a new object
  // after every registration.
  //
  // The chord for THIS platform, spelled as the menus spell it (one
  // formatter, MenuBar's `acceleratorLookup`). A binding the host does
  // not offer is no chord to show (`keybinding:` features, MN-2), and
  // neither is one another command answers here (`hints`).
  const keyFor = acceleratorLookup(
    keybindings
      .hints(paged)
      .filter((b) => features.allows("keybinding", `${b.key}→${b.command}`)),
  );
  const workflowMode = useOptionalWorkflowMode();
  const { ids: recentIds, recents } = usePaletteRecents();

  // Where the user was when the palette opened: focus (a surface an
  // action opens hands focus back there) and the selection (Escape puts
  // it back). Set by the open event.
  const [opener, setOpener] = useState<Element | null>(null);
  const [snapshot, setSnapshot] = useState<SelectionSnapshot | null>(null);
  // The open event reads the state of the moment through these.
  const openRef = useRef(open);
  const pagedRef = useRef(paged);
  useLayoutEffect(() => {
    openRef.current = open;
    pagedRef.current = paged;
  });
  // An action that runs once the palette has closed and focus is back.
  const [afterClose, setAfterClose] = useState<{ run(): void } | null>(null);
  // R10: an input method's composition on the search field (event times).
  const compositionRef = useRef({ active: false, endedAt: -Infinity });

  const palette = useScoped(PALETTE_EVENT);
  useEffect(
    () =>
      palette.subscribe((action) => {
        const opening =
          !openRef.current && (action === "open" || action === "toggle");
        if (opening) {
          setOpener(
            typeof document === "undefined" ? null : document.activeElement,
          );
          setSnapshot(snapshotSelection(pagedRef.current));
          // A fresh query each open, so the zero-state groups show.
          setQuery("");
        }
        if (action === "toggle") {
          setOpen((v) => !v);
        } else if (action === "open") {
          setOpen(true);
        } else {
          setOpen(false);
        }
      }),
    [palette],
  );

  // Escape closes the palette (issue #32, ADR 1207): the palette's tier of
  // the Escape arbiter, which hears every Escape typed in this editor
  // wherever focus is. Radix's own Escape belongs to whichever dismissable
  // layer is on top and listens on the document, after the window's
  // capture listeners: a press another layer took, or one that never
  // reached the palette's input, left the palette open. Focus then goes
  // back to the opener (ADR 1206, the dialog's close), and the selection
  // to what it was when the palette opened (MN-2).
  useEscapeHandler({
    id: "paged.palette",
    tier: "palette",
    isActive: () => open,
    resolve: () => {
      setOpen(false);
      restoreSelection(paged, snapshot);
    },
  });

  /** Close, then run `action` once focus is back where it was. */
  const closeThen = (action: () => void) => {
    let done = false;
    const job = {
      run() {
        if (done) return;
        done = true;
        action();
      },
    };
    setAfterClose(job);
    setOpen(false);
    // Should the dialog's close never report (it always does), the
    // action still runs once.
    setTimeout(() => job.run(), 400);
  };
  const onClosed = () => {
    const job = afterClose;
    if (!job) return;
    setAfterClose(null);
    // After the dialog's own focus return, which runs once this returns.
    queueMicrotask(() => job.run());
  };

  // ADR 024 — HIDDEN, not greyed, and that differs from the menu on
  // purpose. A menu has stable positions a user learns, so an
  // inapplicable item greys in place; a palette is a SEARCH surface
  // with no positions to preserve, and a dead hit is just a wrong
  // answer to a query. `paged` supplies both the predicate's state and
  // the re-render, since the handle is memoized on the active context.
  const { here: all, why } = applicableCommands(commands, paged, open);
  const byId = new Map(all.map((c) => [c.id, c] as const));
  const whyById = new Map(why.map(({ cmd }) => [cmd.id, cmd] as const));

  // Where each command sits in the menus the host offers (Direct Layout
  // MN-2): the bar's own model, its core menus (a plug-in's menu is under
  // Plugins there), as the profile's menu bar keeps them. A route through
  // a menu this editor does not show is not one a reader can follow.
  const placeOf = open
    ? indexMenuLeaves(
        filterByRegion(
          chrome.region("menubar"),
          buildMenuTree(
            menus
              .list()
              .filter(
                (m) =>
                  features.allows("menu", m.path) &&
                  commands.offered?.(m.command) !== false,
              ),
          ).filter(([top]) => CORE_MENUS.includes(top)),
          ([top]) => top,
          () => false,
        ),
      )
    : new Map<string, MenuLeafPlace>();
  // The words a command is also found by: its routes' own aliases and
  // former addresses, and what the providers add (old menu paths in
  // English and German, MN-2).
  const routeWords = new Map<string, string[]>();
  if (open)
    for (const route of menus.routes()) {
      const more = [
        ...(route.aliases ?? []),
        ...(route.formerPaths ?? []).map((p) => p.split("/").join(" › ")),
      ];
      if (more.length === 0) continue;
      routeWords.set(route.command, [
        ...(routeWords.get(route.command) ?? []),
        ...more,
      ]);
    }
  const wordsOf = (cmd: CommandContribution): string[] => {
    const place = placeOf.get(cmd.id);
    const route = place ? routeText(place, strings) : null;
    return [
      ...(cmd.keywords ? [cmd.keywords] : []),
      ...(route ? [route.shown, route.english] : []),
      ...(routeWords.get(cmd.id) ?? []),
      ...providers.aliasesOf(cmd.id),
    ];
  };

  /** The words a command row is ranked by: its title, its category in
   *  English and in the editor's language, then its aliases. */
  const commandKeywords = (cmd: CommandContribution): string[] => {
    const category = cmd.category ?? "Other";
    return [
      cmd.title,
      `${category} ${categoryLabel(strings, category)}`,
      ...wordsOf(cmd),
    ];
  };
  const resultKeywords = (result: SearchResult, heading: string): string[] => [
    result.title,
    heading,
    ...(result.keywords ?? []),
    ...(result.detail ? [result.detail] : []),
  ];

  // "Go to page 14", "page B-3" (the strategy's §5.7): navigation in the
  // palette, through the same command a script runs.
  const pages = usePalettePages(open);
  // A deck's pages are slides (extensions ADR 1111): "go to slide 3" and
  // "slide 3" find them too, and the row says "Go to slide 3".
  const noun = useDeclaredPageNoun();
  const pageToken = open
    ? goToPageQuery(
        query,
        noun
          ? `${strings.t(PALETTE.goToNamedWords, { noun: noun.one })}, ${strings.t(PALETTE.goToPageWords)}`
          : strings.t(PALETTE.goToPageWords),
      )
    : null;
  const pageTarget = pageToken && pages ? pageNamed(pages, pageToken) : null;
  // A token that names no page is only worth a "no such page" when it is
  // a number: "page setup" is a search, not a page.
  const showGoTo =
    pageToken !== null && (pageTarget !== null || /\d/.test(pageToken));
  const goToPageCommand = byId.get(GO_TO_PAGE_COMMAND);
  const grouped = groupByCategory(all);

  const run = (cmd: CommandContribution) => {
    setOpen(false);
    recents.push(cmd.id);
    void registries.commands.invoke(cmd.id);
  };

  /** "Show in menu" for a command, or null when the bar cannot show it. */
  const showInMenu = (command: string): (() => void) | null => {
    const place = placeOf.get(command);
    if (!canReveal || !place) return null;
    return () =>
      closeThen(() => {
        menuReveal.reveal({ command, within: place.path });
      });
  };

  const recentItems = recentIds
    .map((id) => byId.get(id))
    .filter((c): c is CommandContribution => Boolean(c));

  const mode = workflowMode?.mode;
  const suggested =
    (mode ? modes.get(mode)?.paletteSuggestions : undefined)
      ?.map((id) => byId.get(id))
      .filter((c): c is CommandContribution => Boolean(c)) ?? [];
  const modeTitle = mode ? modes.get(mode)?.title : undefined;

  // The search providers' results, as the host offers them (MN-2): a
  // result whose feature or command the host forbids is not found at all;
  // one whose command does not apply here says why.
  const searchContext = (): SearchContext => ({
    state: paged,
    scope,
    strings,
  });
  const found = useProviderResults(open, searchContext);
  const providerGroups = providers
    .list()
    .map((provider) => ({
      provider,
      results: (found.get(provider.id) ?? [])
        .filter((r) =>
          resultOffered(r, features, (c) => commands.offered?.(c) !== false),
        )
        // An action the host does not offer is not on the row.
        .map((r) =>
          r.secondary?.some((a) => !resultOffered(a, features))
            ? {
                ...r,
                secondary: r.secondary.filter((a) =>
                  resultOffered(a, features),
                ),
              }
            : r,
        )
        .map((r) => {
          const verdict = r.command
            ? commands.applicability?.(r.command)
            : undefined;
          const reason =
            r.reason ??
            (verdict && verdict.state !== "here"
              ? (verdict.reason ?? strings.t(APPLICABILITY.notHere))
              : null);
          return { result: r, reason };
        }),
    }))
    .filter((g) => g.results.length > 0);
  // A result that names its command stands for it: the command's own row
  // gives way to it while there is a query (a setting, a help topic).
  const standIns = new Set(
    providerGroups.flatMap(({ results }) =>
      results.flatMap(({ result }) => (result.command ? [result.command] : [])),
    ),
  );
  const runResult = (action: SearchAction) =>
    closeThen(() => {
      void action.run({ ...searchContext(), opener });
    });

  // The explicit Ask route (Direct Layout MN-2; the brief's 13.05: "the
  // assistant requires a separate explicit action"). Never a result, never
  // what "no results" falls back to, and gone where the host forbids it.
  const aiAvailability = useAiAvailability();
  const aiUnavailable = aiAvailability === "unavailable";
  const askOffered = commands.offered?.(AI_ASK_COMMAND) !== false;
  const canAsk = askOffered && !aiUnavailable && query.trim().length > 0;
  const ask = () => {
    if (!canAsk) return;
    setOpen(false);
    void registries.commands.invoke(AI_ASK_COMMAND, query);
  };

  // Zero state stays curated (kit): the per-panel Show/Hide pairs
  // (~100 ids) only surface once the user types.
  const visibleGroups =
    query.length > 0
      ? grouped
          .map(
            ([category, items]) =>
              [category, items.filter((c) => !standIns.has(c.id))] as [
                string,
                CommandContribution[],
              ],
          )
          .filter(([, items]) => items.length > 0)
      : grouped
          .map(
            ([category, items]) =>
              [
                category,
                items.filter(
                  (c) =>
                    !c.id.startsWith("paged.panel.show.") &&
                    !c.id.startsWith("paged.panel.hide."),
                ),
              ] as [string, CommandContribution[]],
          )
          .filter(([, items]) => items.length > 0);

  // Shift+Enter: the highlighted row's secondary action, by cmdk value
  // (a command row's "Show in menu", a result's first further action).
  const resultByValue = new Map<
    string,
    { result: SearchResult; reason: string | null }
  >(
    providerGroups.flatMap(({ provider, results }) =>
      results.map((r) => [`search:${provider.id}:${r.result.id}`, r] as const),
    ),
  );
  const secondaryFor = (
    value: string,
  ): { label: string; act: () => void } | null => {
    const found = resultByValue.get(value);
    if (found) {
      const first = found.reason ? undefined : found.result.secondary?.[0];
      if (first) return { label: first.label, act: () => runResult(first) };
      const command = found.result.command;
      const act = command ? showInMenu(command) : null;
      return act ? { label: strings.t(PALETTE.showInMenu), act } : null;
    }
    // A greyed row's value is "why <id>": its Show in menu is the same.
    const id = value.startsWith("why ") ? value.slice("why ".length) : value;
    const cmd = byId.get(id) ?? whyById.get(id);
    const act = cmd ? showInMenu(cmd.id) : null;
    return act ? { label: strings.t(PALETTE.showInMenu), act } : null;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter") return;
    const native = e.nativeEvent;
    // R10 — an Enter that belongs to an input method completes the
    // composition and runs nothing. cmdk already leaves a key flagged as
    // composing alone; this catches the browsers that send it unflagged
    // while composing or just after `compositionend`.
    if (native.isComposing || e.keyCode === 229) return;
    const composition = compositionRef.current;
    if (
      composition.active ||
      e.timeStamp - composition.endedAt < IME_SETTLE_MS
    ) {
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      ask();
      return;
    }
    if (e.shiftKey) {
      e.preventDefault();
      secondaryFor(active)?.act();
    }
  };

  const commandRow = (
    cmd: CommandContribution,
    value: string,
    attrs: Record<string, string>,
  ) => {
    const place = placeOf.get(cmd.id);
    const route = place ? routeText(place, strings) : null;
    const reveal = showInMenu(cmd.id);
    return (
      <CommandItem
        key={value}
        // Ranked by `paletteScore`: the id is the value (unique), the
        // title, the category (in English and in the editor's language)
        // and the aliases the words a person searches.
        value={value}
        keywords={commandKeywords(cmd)}
        onSelect={() => run(cmd)}
        {...attrs}
      >
        <span className="flex min-w-0 flex-col">
          <span>{cmd.title}</span>
          {route && (
            <span
              className="truncate text-ui opacity-60"
              data-palette-route={route.shown}
            >
              {route.shown}
            </span>
          )}
        </span>
        {/* The chord, not the id (UX audit F-16). */}
        <PaletteChord chord={keyFor(cmd.id)} />
        {reveal && (
          <RowAction
            label={strings.t(PALETTE.showInMenu)}
            onAct={reveal}
            attrs={{ "data-palette-show-in-menu": cmd.id }}
          />
        )}
      </CommandItem>
    );
  };

  const resultRow = (
    providerId: string,
    heading: string,
    result: SearchResult,
    reason: string | null,
  ) => {
    const value = `search:${providerId}:${result.id}`;
    const actions = reason ? [] : (result.secondary ?? []);
    const reveal = result.command ? showInMenu(result.command) : null;
    return (
      <CommandItem
        key={value}
        value={value}
        keywords={resultKeywords(result, heading)}
        onSelect={() => {
          if (reason === null) runResult(result.primary);
        }}
        data-palette-result={value}
        title={reason ?? result.primary.label}
        {...(reason === null ? {} : greyed(secondaryHintId))}
      >
        {result.icon && (
          <Icon
            name={result.icon}
            size={14}
            style={{ color: "var(--pg-muted-fg)", marginRight: 8 }}
          />
        )}
        <span className="flex min-w-0 flex-col">
          <span>{result.title}</span>
          {result.detail && (
            <span
              className={`truncate text-ui ${reason === null ? "opacity-60" : ""}`}
              data-palette-detail
            >
              {result.detail}
            </span>
          )}
        </span>
        {reason !== null ? (
          <span className="ml-auto pl-4 text-ui" data-palette-why>
            {reason}
          </span>
        ) : (
          <span className="ml-auto flex items-center gap-1 pl-4">
            <span className="text-ui opacity-70" data-palette-action>
              {result.primary.label}
            </span>
            {actions.map((a) => (
              <RowAction
                key={a.id}
                label={a.label}
                onAct={() => runResult(a)}
                attrs={{ "data-palette-secondary": a.id }}
              />
            ))}
          </span>
        )}
        {reveal && (
          <RowAction
            label={strings.t(PALETTE.showInMenu)}
            onAct={reveal}
            attrs={{ "data-palette-show-in-menu": result.command ?? "" }}
            inGreyed={reason !== null}
          />
        )}
      </CommandItem>
    );
  };

  const highlighted = secondaryFor(active);
  // The rows listed with a reason: the why list and the results that
  // cannot run where the user is.
  const muted = new Set<string>([
    ...why.map(({ cmd }) => `why ${cmd.id}`),
    ...[...resultByValue].flatMap(([value, r]) =>
      r.reason === null ? [] : [value],
    ),
    ...(showGoTo && !pageTarget ? [`goto ${query}`] : []),
  ]);
  const score = (value: string, keywords: readonly string[]) =>
    paletteScore(value, query, keywords) * (muted.has(value) ? 0.5 : 1);

  // The command groups and the providers' groups, best match first while a
  // query is typed (the brief's 11.37: the viable result for the query
  // leads, whichever source it comes from). cmdk ranks the rows inside a
  // group; it does not move the groups themselves.
  const sections: Array<{ key: string; best: number; node: React.ReactNode }> =
    [
      ...visibleGroups.map(([category, items]) => ({
        key: `category:${category}`,
        best:
          query.length > 0
            ? Math.max(0, ...items.map((c) => score(c.id, commandKeywords(c))))
            : 0,
        node: (
          <CommandGroup heading={categoryLabel(strings, category)}>
            {items.map((cmd) => commandRow(cmd, cmd.id, {}))}
          </CommandGroup>
        ),
      })),
      ...(query.length > 0
        ? providerGroups.map(({ provider, results }) => {
            const heading = provider.heading?.(strings) ?? provider.id;
            return {
              key: `provider:${provider.id}`,
              best: Math.max(
                0,
                ...results.map(({ result }) =>
                  score(
                    `search:${provider.id}:${result.id}`,
                    resultKeywords(result, heading),
                  ),
                ),
              ),
              node: (
                <CommandGroup
                  heading={heading}
                  data-palette-provider={provider.id}
                >
                  {results.map(({ result, reason }) =>
                    resultRow(provider.id, heading, result, reason),
                  )}
                </CommandGroup>
              ),
            };
          })
        : []),
    ];
  // A stable sort: equal groups keep their order (categories by name, then
  // the providers by theirs).
  if (query.length > 0) sections.sort((a, b) => b.best - a.best);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      // Kit command-bar.jsx: 660px, parked high (11vh) like a
      // launcher, not centred like a modal form.
      contentClassName="max-w-[660px] top-[11vh] translate-y-0"
      // A row that cannot run here ranks below every row that can (the
      // brief's 11.37: viable results first), still in its own order.
      filter={(value, search, keywords) =>
        paletteScore(value, search, keywords) * (muted.has(value) ? 0.5 : 1)
      }
      // Controlled: cmdk reports the highlighted row only to a controlled
      // value, and Shift+Enter and the footer's hint act on that row.
      value={active}
      onValueChange={setActive}
      onKeyDown={onKeyDown}
      onCloseAutoFocus={onClosed}
    >
      <CommandInput
        placeholder={strings.t(PALETTE.placeholder)}
        value={query}
        onValueChange={setQuery}
        onCompositionStart={() => {
          compositionRef.current = { active: true, endedAt: -Infinity };
        }}
        onCompositionEnd={(e) => {
          compositionRef.current = { active: false, endedAt: e.timeStamp };
        }}
      />
      <CommandList>
        {/* No match says so, with a reset (the brief's 11.37); the
            assistant is never what it falls back to. */}
        <CommandEmpty>
          <span>{strings.t(PALETTE.noResults)}</span>{" "}
          <button
            type="button"
            className="underline"
            data-palette-clear-search
            onClick={() => setQuery("")}
          >
            {strings.t(PALETTE.clearSearch)}
          </button>
        </CommandEmpty>

        {showGoTo && goToPageCommand && (
          <>
            <CommandGroup heading={strings.t(PALETTE.navigate)}>
              <CommandItem
                // Direct navigation wins over broader matches (the brief's
                // 13.05): its words are the whole query, so it ranks first.
                value={`goto ${query}`}
                keywords={[query]}
                disabled={!pageTarget}
                data-palette-goto={pageTarget?.selfId ?? ""}
                onSelect={() => {
                  if (!pageTarget) return;
                  setOpen(false);
                  void registries.commands.invoke(GO_TO_PAGE_COMMAND, {
                    page: pageTarget.selfId,
                  });
                }}
              >
                <Icon
                  name="ui-page"
                  size={14}
                  style={{ color: "var(--pg-muted-fg)", marginRight: 8 }}
                />
                <span>
                  {pageTarget
                    ? noun
                      ? strings.t(PALETTE.goToNamed, {
                          noun: noun.one,
                          page: pageTarget.name || String(pageTarget.index),
                        })
                      : strings.t(PALETTE.goToPage, {
                          page: pageTarget.name || String(pageTarget.index),
                        })
                    : noun
                      ? strings.t(PALETTE.noSuchNamed, {
                          noun: noun.one,
                          page: pageToken,
                        })
                      : strings.t(PALETTE.noSuchPage, { page: pageToken })}
                </span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        {query.length === 0 && recentItems.length > 0 && (
          <>
            <CommandGroup
              heading={
                <span className="flex items-center justify-between">
                  <span>{strings.t(PALETTE.recent)}</span>
                  {/* Direct Layout 12.30: forgets the recent commands,
                      nothing else. */}
                  <button
                    type="button"
                    className="font-normal underline opacity-70 hover:opacity-100"
                    data-palette-clear-recents
                    onClick={() => recents.clear()}
                  >
                    {strings.t(PALETTE.clearRecents)}
                  </button>
                </span>
              }
            >
              {recentItems.map((cmd) => (
                <CommandItem
                  key={`recent-${cmd.id}`}
                  value={`recent ${cmd.title} ${cmd.id}`}
                  data-palette-recent={cmd.id}
                  onSelect={() => run(cmd)}
                >
                  <Icon
                    name="ui-history"
                    size={14}
                    style={{ color: "var(--pg-muted-fg)", marginRight: 8 }}
                  />
                  <span>{cmd.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        {query.length === 0 && suggested.length > 0 && (
          <>
            <CommandGroup
              heading={
                modeTitle
                  ? strings.t(PALETTE.suggestedIn, { mode: modeTitle })
                  : strings.t(PALETTE.suggestedHere)
              }
            >
              {suggested.map((cmd) => (
                <CommandItem
                  key={`suggested-${cmd.id}`}
                  value={`suggested ${cmd.title} ${cmd.id}`}
                  data-palette-suggested={cmd.id}
                  onSelect={() => run(cmd)}
                >
                  <span>{cmd.title}</span>
                  {/* E3 — the SHORTCUT, not the command id. A designer
                      searching the palette was shown
                      `media.paged.data.command.lowerBinding` where every
                      other application puts the key, so the palette
                      taught nobody a single accelerator. A command with
                      no binding shows nothing there (F-16). */}
                  <PaletteChord chord={keyFor(cmd.id)} />
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        {sections.map((section, idx) => (
          <Fragment key={section.key}>
            {idx > 0 && <CommandSeparator />}
            {section.node}
          </Fragment>
        ))}

        {/* ADR 1218 — a match that does not apply here is listed, greyed,
            with why (the strategy's §5.7: "if something cannot run,
            explain why"), never hidden behind "No results". */}
        {query.length > 0 && why.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={strings.t(PALETTE.notAvailable)}>
              {why
                .filter(({ cmd }) => !standIns.has(cmd.id))
                .map(({ cmd, reason }) => {
                  const place = placeOf.get(cmd.id);
                  const route = place ? routeText(place, strings) : null;
                  const reveal = showInMenu(cmd.id);
                  return (
                    <CommandItem
                      key={`why-${cmd.id}`}
                      value={`why ${cmd.id}`}
                      keywords={commandKeywords(cmd)}
                      // Greyed, never cmdk's disabled: the arrows reach
                      // it, Enter runs nothing, Shift+Enter shows it in
                      // the menu.
                      onSelect={() => undefined}
                      data-palette-unavailable={cmd.id}
                      title={reason}
                      {...greyed(secondaryHintId)}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span>{cmd.title}</span>
                        {route && (
                          <span
                            className="truncate text-ui"
                            data-palette-route={route.shown}
                          >
                            {route.shown}
                          </span>
                        )}
                      </span>
                      <span className="ml-auto pl-4 text-ui" data-palette-why>
                        {reason}
                      </span>
                      {reveal && (
                        <RowAction
                          label={strings.t(PALETTE.showInMenu)}
                          onAct={reveal}
                          attrs={{ "data-palette-show-in-menu": cmd.id }}
                          inGreyed
                        />
                      )}
                    </CommandItem>
                  );
                })}
            </CommandGroup>
          </>
        )}
      </CommandList>
      {/* Kit footer: run / navigate / the secondary action / the explicit
          Ask route. */}
      <div
        data-palette-footer
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          minHeight: 34,
          padding: "0 14px",
          borderTop: "1px solid var(--pg-border)",
          background: "var(--chrome-panel-bg)",
          color: "var(--pg-muted-fg)",
          fontFamily: "var(--font-sans)",
          fontSize: "var(--dock-text-2)",
        }}
      >
        <span>
          <kbd style={kbdStyle}>↵</kbd> {strings.t(PALETTE.run)}
        </span>
        <span>
          <kbd style={kbdStyle}>↑↓</kbd> {strings.t(PALETTE.navigate)}
        </span>
        {highlighted && (
          <span id={secondaryHintId} data-palette-secondary-hint>
            <kbd style={kbdStyle}>{prettyKey("shift+↵")}</kbd>{" "}
            {highlighted.label}
          </span>
        )}
        <span>
          <kbd style={kbdStyle}>esc</kbd> {strings.t(PALETTE.back)}
        </span>
        {askOffered && (
          <button
            type="button"
            data-palette-ai
            data-ai-availability={aiAvailability}
            aria-disabled={!canAsk}
            onClick={ask}
            style={{
              marginLeft: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              maxWidth: 300,
              background: "transparent",
              border: "none",
              padding: "4px 0",
              cursor: canAsk ? "pointer" : "default",
              color:
                canAsk && looksLikePrompt(query)
                  ? "var(--pg-primary)"
                  : "inherit",
              opacity: canAsk ? 1 : 0.6,
              font: "inherit",
            }}
          >
            <Icon name="ui-wand" size={13} />
            <span
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {query.trim()
                ? strings.t(PALETTE.askClaude, { query })
                : strings.t(PALETTE.assistant)}
            </span>
            {aiUnavailable ? (
              <span data-palette-ai-unavailable>{aiUnavailableText()}</span>
            ) : (
              <>
                <kbd style={kbdStyle}>{prettyKey("cmd+↵")}</kbd>
                <PoweredByClaude />
              </>
            )}
          </button>
        )}
      </div>
    </CommandDialog>
  );
}

/** A row that cannot run where the user is (ADR 1218): greyed, yet not
 *  cmdk's `disabled`, which sets `aria-disabled` and takes the row out of
 *  the arrows' reach, and with it Show in menu from the keyboard and from
 *  a screen reader. Its reason is in its text; its description is the
 *  footer's Shift+Enter hint. Its `onSelect` runs nothing.
 *
 *  Greyed by colour, the muted foreground, never by transparency: a row
 *  the keyboard reaches and a screen reader reads is not an inactive
 *  control, so its words, its reason above all, keep AA contrast (WCAG
 *  1.4.3, UXI-A11Y-001). An opacity on the row would multiply with its
 *  secondary lines' own; on a greyed row they carry none. */
function greyed(hintId: string): Record<string, string> {
  return {
    "data-palette-greyed": "",
    "aria-describedby": hintId,
    className: "text-muted-foreground",
  };
}

/** The right-hand column of a palette row: the command's chord, or
 *  nothing. */
function PaletteChord({ chord }: { chord: string | null }) {
  if (!chord) return null;
  return (
    // The secondary text role, not a faded one: a half-transparent chord
    // fell under 4.5:1 on the light theme's selected row.
    <span
      className="ml-auto text-note text-muted-foreground"
      data-palette-chord
    >
      {chord}
    </span>
  );
}

const kbdStyle: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-3)",
  border: "1px solid var(--pg-border)",
  borderRadius: "var(--radius-sm)",
  padding: "1px 5px",
  marginRight: 4,
  background: "var(--pg-bg)",
};

function groupByCategory(
  items: CommandContribution[],
): Array<[string, CommandContribution[]]> {
  const groups = new Map<string, CommandContribution[]>();
  for (const cmd of items) {
    const category = cmd.category ?? "Other";
    const bucket = groups.get(category);
    if (bucket) {
      bucket.push(cmd);
    } else {
      groups.set(category, [cmd]);
    }
  }
  return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
}
