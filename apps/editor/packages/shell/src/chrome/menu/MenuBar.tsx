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
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useStrings, type Strings } from "@paged-media/strings";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useRegistries } from "../../state/registries-context";
import { useRegistryView } from "../../state/live";
import { useOptionalPaged } from "../../state/paged-editor";
import { useOptionalEditContextStack } from "../../state/edit-context-stack";
import { useSelectionEditContext } from "../../state/use-selection-object-type";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import { entryApplicability, entryApplies } from "../../registries/types";
import type { RouteChecked } from "../../registries/menu";
import type { CommandApplicability } from "../applicability";
import { Icon, hasIcon } from "../../icons";
import { useRovingFocus } from "../../focus/roving-focus";
import { useStillPointer } from "./still-pointer";
import { useFocusReturn } from "../../focus/focus-return";
import { filterByRegion } from "../../profile/region-filter";
import { useChromeRegions } from "../../state/chrome-regions";
import { MENU_BAR, menuLabel } from "../messages";
import {
  queryEditor,
  useEditorKeys,
  useEditorRoot,
} from "../../state/editor-root";
import { acceleratorLookup, prettyKey } from "./accelerators";
import { fitMenus, useMenuBarFit } from "./more";
import { useMenuReveal, type MenuRevealRequest } from "./reveal";
import { WhyNote, whyIdOf } from "./why";
import {
  buildMenuTree,
  commandNamespaceIs,
  CORE_MENUS,
  findMenuLeaf,
  someLeaf,
  type MenuLeaf,
  type MenuNode,
} from "./tree";

/** The menu bar's name with the focus-return service. */
const MENU_SURFACE = "menuBar";

/**
 * Top-level menu bar. Reads from `MenuRegistry`, builds the menu model
 * (`buildMenuTree`, tree.ts: the bar's information architecture) and
 * renders each top-level menu as a shadcn `DropdownMenu`. Items dispatch
 * through the command registry.
 */
export function MenuBar() {
  const keys = useEditorKeys();
  const root = useEditorRoot();
  const [barEl, setBarEl] = useState<HTMLElement | null>(null);
  const fit = useMenuBarFit(barEl, root);
  const strings = useStrings();
  const registries = useRegistries();
  const chrome = useChromeRegions();
  // Every registry this bar reads during render, as a view that changes
  // with its contents (state/live.ts, ADR 229): bundles register menus,
  // panels, tools and bindings after the bar first renders.
  const menus = useRegistryView(registries.menus);
  const keybindings = useRegistryView(registries.keybindings);
  const panels = useRegistryView(registries.panels);
  const tools = useRegistryView(registries.tools);
  const editContexts = useRegistryView(registries.editContexts);
  const modes = useRegistryView(registries.modes);
  // A view too: an entry greys while its command is unregistered or its
  // command's `when` is false (ADR 249), so the bar re-renders when a
  // bundle registers one.
  const commands = useRegistryView(registries.commands);
  const activeContext = useOptionalEditContextStack()?.active ?? null;
  const selectionContext = useSelectionEditContext();
  const { mode } = useWorkflowMode();
  // ADR 024 — the menus reflect WHERE THE USER IS: `useOptionalPaged`
  // supplies the state `when` is evaluated against AND the re-render on
  // a selection or context change. Optional so a standalone mount
  // degrades to "everything enabled" rather than throwing.
  const paged = useOptionalPaged();
  // Rebuilt per render, not memoised on the registry: its identity never
  // changes while its CONTENTS grow as bundles load, so a memo would
  // freeze the accelerator column at first render (82 bindings live, 0
  // drawn, once). A key another command answers here is not shown: beside
  // Fill down in a worksheet, Place has no ⌘D.
  const keyFor = acceleratorLookup(keybindings.hints(paged));
  const iconFor = (item: MenuLeaf): string | null => {
    if (item.icon && hasIcon(item.icon)) return item.icon;
    const panel = item.command.match(/^paged\.panel\.show\.(.+)$/)?.[1];
    if (panel) {
      const icon = panels.get(panel)?.icon;
      if (icon && hasIcon(icon)) return icon;
    }
    const tool = item.command.match(/^paged\.tool\.activate\.(.+)$/)?.[1];
    if (tool) {
      const icon = tools.get(tool)?.icon;
      if (icon && hasIcon(icon)) return icon;
    }
    return null;
  };
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  // The open submenus, by path (`View/Editing aids`): controlled, so a
  // reveal can open the way to a row (Direct Layout MN-2). Radix still
  // decides when one opens or closes under the pointer and the keys.
  const [openSubs, setOpenSubs] = useState<ReadonlySet<string>>(NO_SUBS);
  // The submenus a reveal opened, held open until its row has focus:
  // Radix closes a submenu when focus lands outside it, and the menu's
  // own focus lands there first, as each level mounts.
  const [held, setHeld] = useState<ReadonlySet<string>>(NO_SUBS);
  // The row "Show in menu" revealed: marked and focused, never chosen.
  const [revealed, setRevealed] = useState<RevealedRow | null>(null);
  // A pointer that clicked Show in menu and has not moved takes no hover
  // from the menus the reveal draws under it (./still-pointer.ts).
  const stillPointer = useStillPointer();
  const focusReturn = useFocusReturn();
  // How the open menu was opened and where focus was before it: read
  // and written by the event handlers below, never during render.
  // F-50 (ADR 259): F10 puts focus on the menu bar's first menu, the
  // Windows and GNOME route into an application's menus; the arrows then
  // walk the bar and ArrowDown opens a menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F10" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey)
        return;
      if (e.defaultPrevented) return;
      const first = queryEditor<HTMLElement>(
        root,
        '[role="menubar"] [data-menu-trigger]',
      );
      if (!first) return;
      e.preventDefault();
      first.focus();
    };
    return keys.listen("keydown", onKey);
  }, [keys, root]);
  const navRef = useRef<MenuNavigation>({
    origin: "keyboard",
    returnTo: null,
    open: null,
  });
  const roving = useRovingFocus({
    orientation: "horizontal",
    items: "[data-menu-trigger]",
  });

  // An entry the editor does not offer (a feature on the menu path or on
  // its command, docs/composable-editor.md §6) is not on the bar at all.
  const features = useRegistryView(registries.features);
  const tree = buildMenuTree(
    menus
      .list()
      .filter(
        (m) =>
          features.allows("menu", m.path) &&
          commands.offered?.(m.command) !== false,
      ),
  );
  if (tree.length === 0) return null;

  const applies = (leaf: MenuLeaf) =>
    !leaf.disabled &&
    leaf.kind !== "label" &&
    entryApplies(
      leaf.when,
      leaf.command,
      commands,
      () => paged,
      leaf.applicability,
    );

  // WHEN A CONTEXT MENU SHOWS. A plugin's items cannot say it: the SDK
  // gates every one of them on "a document is open", so with a document
  // loaded all five plugin menus applied at once and nothing was
  // contextual. What does say it is the plugin's FRAME: its edit context
  // (`metadataKey` = `x-paged:<namespace>`). A menu whose commands share
  // a framed namespace shows while that frame is entered, or while the
  // selection is something the frame claims (what a double-click would
  // enter). A plugin with no frame keeps "an item applies". A mode can
  // keep a menu on the bar (Data layout keeps Data).
  const framed = new Set<string>();
  const nsOfContext = (type: string | undefined | null) => {
    const key = type ? editContexts.get(type)?.metadataKey : undefined;
    return key?.startsWith("x-paged:") ? key.slice("x-paged:".length) : null;
  };
  for (const ec of editContexts.list()) {
    const ns = nsOfContext(ec.type);
    if (ns) framed.add(ns);
  }
  const here = new Set(
    [
      nsOfContext(activeContext?.type),
      nsOfContext(selectionContext?.type),
    ].filter((n): n is string => n !== null),
  );
  const keptByMode = modes.get(mode)?.menus ?? [];
  const showContextMenu = (label: string, nodes: MenuNode[]) => {
    if (keptByMode.includes(label) || keptByMode.includes("*")) return true;
    if (!someLeaf(nodes, applies)) return false;
    const own = [...framed].filter((ns) =>
      someLeaf(nodes, (l) => commandNamespaceIs(l.command, ns)),
    );
    return own.length === 0 || own.some((ns) => here.has(ns));
  };
  const offered = tree.filter(
    ([label, nodes]) =>
      CORE_MENUS.includes(label) || showContextMenu(label, nodes),
  );
  // The editor profile's menu bar (docs/composable-editor.md §5.2): which
  // top-level menus it keeps and in which order. The bundles' own menus
  // are the contextual ones.
  const kept = filterByRegion(
    chrome.region("menubar"),
    offered,
    ([label]) => label,
    ([label]) => !CORE_MENUS.includes(label),
  );
  // A narrow editor nests whole menus under More or Menu (./more.ts).
  const { core, context } = fitMenus(
    kept.filter(([label]) => CORE_MENUS.includes(label)),
    kept.filter(([label]) => !CORE_MENUS.includes(label)),
    fit,
  );

  const ctx: RenderCtx = {
    subOpen: (key) => openSubs.has(key),
    setSubOpen: (key, open) => {
      if (!open && held.has(key)) return;
      setOpenSubs((prev) => {
        if (prev.has(key) === open) return prev;
        const next = new Set(prev);
        if (open) next.add(key);
        else next.delete(key);
        return next;
      });
    },
    revealed,
    invoke: (id) => void commands.invoke(id),
    applies: (item) =>
      entryApplies(
        item.when,
        item.command,
        commands,
        () => paged,
        item.applicability,
      ),
    applicability: (item) =>
      entryApplicability(
        item.when,
        item.command,
        commands,
        () => paged,
        item.applicability,
      ),
    state: paged,
    keyFor,
    iconFor,
    strings,
  };

  // F-49 / R9 (ADR 234) — the bar is a WAI-ARIA menubar: one tab stop
  // (roving tabindex over the triggers), ArrowLeft/Right between them,
  // and with a menu open ArrowLeft/Right switch to the neighbouring menu.
  // Inside a menu Radix gives the arrows, Home/End, typeahead and Escape.
  // A menu opened with the POINTER hands focus back to where it was when
  // it closes (the canvas, a caret), so the next arrow nudges or moves
  // the caret as it did before the menu; one opened by keyboard returns
  // focus to its trigger.
  const shown = [...core, ...context];
  const labels = shown.map(([label]) => label);
  const neighbour = (label: string, delta: number) =>
    labels[(labels.indexOf(label) + delta + labels.length) % labels.length];
  const openAt = (label: string | null) => {
    navRef.current.open = label;
    setOpenMenu(label);
    if (label === null) {
      setHeld(NO_SUBS);
      setRevealed(null);
      setOpenSubs(NO_SUBS);
    }
  };
  const onContentKeyDown = (
    e: ReactKeyboardEvent<HTMLDivElement>,
    label: string,
  ) => {
    // A submenu trigger opened its submenu, or a submenu closed itself.
    if (e.defaultPrevented) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    openAt(neighbour(label, e.key === "ArrowRight" ? 1 : -1));
  };

  const menu = (label: string, nodes: MenuNode[], contextual: boolean) => (
    <DropdownMenu
      key={label}
      open={openMenu === label}
      onOpenChange={(open) => {
        if (open) openAt(label);
        else if (navRef.current.open === label) openAt(null);
      }}
    >
      <DropdownMenuTrigger
        role="menuitem"
        style={contextual ? contextTriggerStyle : triggerStyle}
        data-menu-trigger={label}
        data-menu-context={contextual ? "true" : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0 || openMenu === label) return;
          navRef.current.origin = "pointer";
          navRef.current.returnTo = document.activeElement;
        }}
        onKeyDown={() => {
          navRef.current.origin = "keyboard";
          navRef.current.returnTo = null;
        }}
      >
        {menuLabel(strings, label)}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={4}
        style={contentStyle}
        onKeyDown={(e) => onContentKeyDown(e, label)}
        onCloseAutoFocus={(e) => {
          const nav = navRef.current;
          // Another menu is open (Left/Right switched to it): it takes
          // focus itself (Radix lands a keyboard-opened menu on its first
          // item). Asked of the open menu, not of a flag the switch set:
          // a menu closes when its exit ends, so on a slow machine a
          // quick walk has two menus closing at once, and the second
          // found the one flag spent by the first and pulled focus back
          // to its own trigger, out of the menu that was open.
          if (nav.open !== null && nav.open !== label) {
            e.preventDefault();
            return;
          }
          if (nav.origin !== "pointer") return;
          e.preventDefault();
          // ADR 1206 — to where focus was, or the canvas when that is gone.
          const back = nav.returnTo;
          nav.returnTo = null;
          focusReturn.open(MENU_SURFACE, back);
          focusReturn.close(MENU_SURFACE);
        }}
      >
        {renderNodes(nodes, ctx, [label])}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <nav
      ref={setBarEl}
      aria-label={strings.t(MENU_BAR.mainMenu)}
      style={menuBarStyle}
    >
      <RevealDoor
        shown={shown}
        reveal={(row, returnTo) => {
          // Back to where the user was (the field or the canvas the
          // search was opened from) when the menu closes, as after a
          // menu opened with the pointer.
          navRef.current.origin = "pointer";
          navRef.current.returnTo = returnTo;
          stillPointer.hold();
          const subs = new Set(
            row.within
              .slice(1)
              .map((_, i) => row.within.slice(0, i + 2).join("/")),
          );
          setHeld(subs);
          setOpenSubs(subs);
          setRevealed(row);
          openAt(row.within[0]);
        }}
        settled={() => setHeld(NO_SUBS)}
      />
      <div
        role="menubar"
        aria-label={strings.t(MENU_BAR.mainMenu)}
        style={menuBarStyle}
        {...roving}
      >
        {core.map(([label, nodes]) => menu(label, nodes, false))}
        {context.length > 0 && (
          <>
            <span style={dividerStyle} aria-hidden />
            {context.map(([label, nodes]) => menu(label, nodes, true))}
          </>
        )}
      </div>
    </nav>
  );
}

interface MenuNavigation {
  origin: "pointer" | "keyboard";
  returnTo: Element | null;
  /** The open menu, as the event handlers last set it. */
  open: string | null;
}

// ── rendering ──────────────────────────────────────────────────────

/** The row a reveal marked: its menu path and its command. */
interface RevealedRow {
  readonly within: readonly string[];
  readonly command: string;
}

const NO_SUBS: ReadonlySet<string> = new Set();

/**
 * The menu bar's side of "Show in menu" (reveal.ts): finds the row among
 * the menus on the bar and asks the bar to open the way to it, then puts
 * focus on it once it is drawn. Nothing is chosen: the row's command does
 * not run and its check does not change.
 */
function RevealDoor({
  shown,
  reveal,
  settled,
}: {
  shown: ReadonlyArray<readonly [string, MenuNode[]]>;
  reveal: (row: RevealedRow, returnTo: Element | null) => void;
  /** The row has focus: the submenus on its way may close as usual. */
  settled: () => void;
}) {
  const door = useMenuReveal();
  const root = useEditorRoot();
  const latest = useRef({ shown, reveal, settled });
  useLayoutEffect(() => {
    latest.current = { shown, reveal, settled };
  });
  const [pending, setPending] = useState<RevealedRow | null>(null);
  useEffect(
    () =>
      door.register((request: MenuRevealRequest) => {
        const place = findMenuLeaf(
          latest.current.shown,
          request.command,
          request.within,
        );
        if (!place) return false;
        const row: RevealedRow = {
          within: place.path,
          command: request.command,
        };
        latest.current.reveal(
          row,
          typeof document === "undefined" ? null : document.activeElement,
        );
        setPending(row);
        return true;
      }).dispose,
    [door],
  );
  // Focus the row once its submenus are drawn (Radix focuses each menu's
  // content as it mounts; the row's focus comes after).
  useEffect(() => {
    if (!pending) return;
    let frames = 0;
    let handle = 0;
    const tick = () => {
      const row = queryEditor<HTMLElement>(root, "[data-menu-revealed]");
      if (row) {
        row.focus();
        setPending(null);
        latest.current.settled();
        return;
      }
      frames = frames + 1;
      if (frames < 30) handle = requestAnimationFrame(tick);
      else latest.current.settled();
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [pending, root]);
  return null;
}

interface RenderCtx {
  /** Whether the submenu at a path is open, and the setter Radix asks. */
  subOpen: (key: string) => boolean;
  setSubOpen: (key: string, open: boolean) => void;
  /** The row a reveal marked, if any. */
  revealed: RevealedRow | null;
  invoke: (commandId: string) => void;
  /** The entry's own `when`, its command registered, and the command's
   *  `when` (ADR 249). */
  applies: (item: MenuLeaf) => boolean;
  /** ADR 1218 — the entry's state and, when not `here`, why. */
  applicability: (item: MenuLeaf) => CommandApplicability;
  state: unknown;
  keyFor: (commandId: string) => string | null;
  iconFor: (leaf: MenuLeaf) => string | null;
  /** The editor's language: paths stay English, their segments show
   *  translated (`menuLabel`). */
  strings: Strings;
}

/** A leaf's static label, in the editor's language. */
function staticLabel(item: MenuLeaf, strings: Strings): string {
  return item.panelOf !== undefined
    ? strings.t(MENU_BAR.namesakePanel, {
        name: menuLabel(strings, item.panelOf),
      })
    : menuLabel(strings, item.label);
}

function displayLabel(item: MenuLeaf, ctx: RenderCtx): string {
  if (!item.labelFor) return staticLabel(item, ctx.strings);
  try {
    return item.labelFor(ctx.state) ?? staticLabel(item, ctx.strings);
  } catch {
    return staticLabel(item, ctx.strings);
  }
}

function renderNodes(
  nodes: MenuNode[],
  ctx: RenderCtx,
  at: readonly string[],
): ReactNode[] {
  // An icon column only where icons are the norm (a third of the rows
  // or more): a menu with one stray glyph reads as patchy, not as
  // guided, and a plain menu keeps its text flush left.
  const leaves = nodes.filter((n): n is MenuLeaf => n.type === "leaf");
  const iconColumn =
    leaves.length > 0 &&
    leaves.filter((n) => ctx.iconFor(n) !== null).length * 3 >= leaves.length;
  // A heading names a section among several; a submenu that is one
  // section would only repeat its parent's.
  const sections = new Set(nodes.map((n) => n.group ?? "")).size;
  const out: ReactNode[] = [];
  let lastGroup: string | undefined;
  nodes.forEach((node, idx) => {
    if (idx > 0 && node.group !== lastGroup) {
      out.push(<DropdownMenuSeparator key={`sep-${idx}`} />);
    }
    // E4 — a separator says "these differ"; a heading says how.
    if (
      sections > 1 &&
      node.groupLabel &&
      (idx === 0 || node.group !== lastGroup)
    ) {
      out.push(
        <div
          key={`grouplabel-${idx}`}
          data-menu-group-label={node.groupLabel}
          className="pg-mono-meta"
          style={{ padding: "4px 8px 2px" }}
        >
          {menuLabel(ctx.strings, node.groupLabel)}
        </div>,
      );
    }
    lastGroup = node.group;
    out.push(
      node.type === "submenu" ? (
        <DropdownMenuSub
          key={`sub-${node.label}`}
          open={ctx.subOpen([...at, node.label].join("/"))}
          onOpenChange={(open) =>
            ctx.setSubOpen([...at, node.label].join("/"), open)
          }
        >
          <DropdownMenuSubTrigger data-menu-submenu={node.label}>
            {iconColumn && <span style={iconSlotStyle} aria-hidden />}
            {menuLabel(ctx.strings, node.label)}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent style={contentStyle}>
            {renderNodes(node.children, ctx, [...at, node.label])}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : (
        renderLeaf(node, ctx, iconColumn, at)
      ),
    );
  });
  return out;
}

/** A toggle's state as the row shows it. A state that cannot be read
 *  shows unchecked; the row still runs its command. */
function checkedState(item: MenuLeaf, state: unknown): RouteChecked {
  const { checked } = item;
  if (typeof checked !== "function") return checked ?? false;
  try {
    return checked(state);
  } catch {
    return false;
  }
}

function renderLeaf(
  item: MenuLeaf,
  ctx: RenderCtx,
  iconColumn: boolean,
  at: readonly string[],
): ReactNode {
  // The row "Show in menu" revealed: marked, and focused by RevealDoor.
  const marked =
    ctx.revealed !== null &&
    ctx.revealed.command === item.command &&
    ctx.revealed.within.join("/") === at.join("/");
  const reveal = marked
    ? { "data-menu-revealed": "", style: revealedStyle }
    : {};
  const icon = iconColumn ? ctx.iconFor(item) : null;
  const iconSlot = iconColumn && (
    <span style={iconSlotStyle} aria-hidden>
      {icon && <Icon name={icon} size={15} />}
    </span>
  );
  if (item.kind === "label") {
    return (
      <div
        key={item.command}
        className="pg-mono-meta"
        data-menu-label={item.command}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "5px 8px",
        }}
      >
        {iconSlot}
        {displayLabel(item, ctx)}
      </div>
    );
  }
  // TWO REASONS TO GREY, which the user needs told apart: `disabled` is
  // a seam (the feature does not exist yet — "soon"); a false `when` is
  // "does not apply where you are standing". ADR 1218: the second says
  // why. Such an item stays focusable and hoverable (`aria-disabled`, not
  // the menu's `disabled`), so its reason can be read with the keyboard
  // or the pointer (UXI-PNL-004); choosing it runs nothing and keeps the
  // menu open.
  const verdict = item.disabled
    ? ({ state: "absent" } as CommandApplicability)
    : ctx.applicability(item);
  const inapplicable = verdict.state !== "here";
  const greyed = Boolean(item.disabled) || inapplicable;
  // The reason is a DOM note the row is described by (§32), beside the
  // tooltip a pointer reads.
  const whyId = whyIdOf("menu", [...at, item.command].join("/"));
  const why =
    inapplicable && !item.disabled && verdict.reason
      ? {
          title: verdict.reason,
          "aria-describedby": whyId,
          "aria-disabled": true as const,
          // Greyed like a disabled item (specs and the menu's style read
          // `data-disabled`), yet still under the pointer for its tooltip.
          "data-disabled": "",
          "data-applies": verdict.state,
          "data-why": verdict.reason,
          className: "data-[disabled]:pointer-events-auto",
        }
      : {};
  const accel =
    ctx.keyFor(item.command) ??
    (item.accelerator ? prettyKey(item.accelerator) : null);
  // Re-checked at invoke: a menu can stay open across a context change,
  // and the click must not run against the old surface.
  const onSelect = (e: Event) => {
    if (!greyed) ctx.invoke(item.command);
    else e.preventDefault();
  };
  // A seam is the menu's `disabled`; an entry that does not apply here
  // is not, so it keeps its tooltip and its focus.
  const radixDisabled = Boolean(item.disabled) || (inapplicable && !why.title);
  const trailing = item.disabled ? (
    <span
      className="pg-mono-meta"
      style={{ marginLeft: "auto", paddingLeft: 16 }}
    >
      {ctx.strings.t(MENU_BAR.soon)}
    </span>
  ) : item.external ? (
    // Another site (the brief's 08.10): ↗ where a key would stand, with
    // the words for a screen reader.
    <span
      className="pg-mono-meta"
      style={{ marginLeft: "auto", paddingLeft: 16 }}
      data-menu-external={item.command}
      aria-label={ctx.strings.t(MENU_BAR.external)}
    >
      ↗
    </span>
  ) : (
    accel && (
      <span
        className="pg-mono-meta"
        // F-51: the hint's own token colour (4.5:1 or more on a menu, ADR
        // "High contrast and AA"), never a faded one.
        style={{ marginLeft: "auto", paddingLeft: 16 }}
        data-menu-accelerator={item.command}
      >
        {accel}
      </span>
    )
  );
  if (item.checked !== undefined) {
    // A toggle says whether it is on (SH-4): a menuitemcheckbox with
    // aria-checked and a tick in the leading column, as InDesign's
    // View ▸ Extras items carry a check mark; "mixed" (editor ADR 1248)
    // is aria-checked="mixed" with a dash.
    const on = checkedState(item, ctx.state);
    return (
      <Fragment key={item.command}>
        <DropdownMenuCheckboxItem
          disabled={radixDisabled}
          checked={on === "mixed" ? "indeterminate" : on}
          onSelect={onSelect}
          {...why}
          {...reveal}
        >
          {displayLabel(item, ctx)}
          {trailing}
        </DropdownMenuCheckboxItem>
        {why.title && <WhyNote id={whyId} text={why.title} />}
      </Fragment>
    );
  }
  return (
    <Fragment key={item.command}>
      <DropdownMenuItem
        disabled={radixDisabled}
        onSelect={onSelect}
        {...why}
        {...reveal}
      >
        {iconSlot}
        {displayLabel(item, ctx)}
        {/* E2 — the accelerator column; a seam shows `soon` instead, since
            a blank column beside a greyed item reads as a missing key. */}
        {trailing}
      </DropdownMenuItem>
      {why.title && <WhyNote id={whyId} text={why.title} />}
    </Fragment>
  );
}

/** A revealed row: the focus colour's ring, inside the row. */
const revealedStyle: CSSProperties = {
  outline: "2px solid var(--pg-focus, var(--pg-primary))",
  outlineOffset: -2,
};

const menuBarStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 0,
};

const triggerStyle: CSSProperties = {
  background: "transparent",
  border: "none",
  padding: "4px 9px",
  fontSize: "var(--dock-text)",
  fontFamily: "inherit",
  cursor: "pointer",
  color: "var(--chrome-menu-text)",
  borderRadius: 4,
  whiteSpace: "nowrap",
};

/** A context menu wears the accent: it is there because of what you
 *  selected, and goes when you deselect. */
const contextTriggerStyle: CSSProperties = {
  ...triggerStyle,
  color: "var(--pg-primary)",
  fontWeight: 500,
};

const dividerStyle: CSSProperties = {
  width: 1,
  height: 16,
  margin: "0 6px",
  background: "var(--pg-border)",
};

const contentStyle: CSSProperties = {
  minWidth: 220,
  maxHeight: "calc(100vh - 80px)",
  overflowY: "auto",
};

const iconSlotStyle: CSSProperties = {
  width: 16,
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  marginRight: 8,
  opacity: 0.8,
};
