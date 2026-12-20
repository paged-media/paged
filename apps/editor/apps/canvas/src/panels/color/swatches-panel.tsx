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

// THE Swatches browser (Direct Layout 19.10, 19.03; editor ADR 1248): one
// searchable list or grid of the document's swatches and gradients, under
// the destination it colours. The panel's other views are drawers that
// load the first time one opens: a swatch's Definition (19.09) and a
// group's details (19.02). Groups are collapsible sections of the list
// with their counts (19.03); the panels Color groups, Color group options
// and Swatch options were retired into this one by id
// (`deprecated-ids.json`).
//
//   · The destination's colour heads the panel: its chip and its name
//     (which opens its definition) and the tint, and under them one quiet
//     line says where a press goes (`ColorDestinationBar`, the shell's,
//     shared with the Fill and stroke picker and the rail): Text or Frame,
//     Fill or Stroke, and with nothing selected an explicit New object
//     default.
//   · The swatches are the shell's one swatch chooser (the rail's picker
//     is the same component): chips, or a list whose rows say what each is
//     beyond its colour (process and its space, spot, tint, gradient,
//     registration). Cmd or Ctrl and Shift pick swatches for Move…, New
//     group and Delete without applying them.
//   · The footer narrows the list to colors, gradients or one group, makes
//     a group and a swatch, and deletes. Find and the view stand over the
//     swatches in a tall panel; a low dock has them in the panel's menu,
//     with the swatch's options and the libraries (editor ADR 1251).
//
// ADR 023, unchanged in substance: the rows come through the provider-first
// collection read, an edit context may serve them, every write offers
// core's own op to the active providers first, and each capability gate is
// a boolean question (`useCollectionOpOffered`). A write that does not
// land says what failed and why.

import { Suspense, useId, useRef, useState, useTransition } from "react";

import {
  CatalogRegistryProvider,
  type ChooserSelect,
  ColorDestinationBar,
  type ColorTarget,
  Icon,
  isReservedSwatch,
  lazyPart,
  PanelMenu,
  PanelMenuButton,
  type PanelMenuItem,
  PropertyField,
  SwatchChooser,
  swatchIdentity,
  useActiveBindingProviders,
  useBindingProviderHost,
  useCanvasClient,
  useChipPaint,
  useCollectionOpOffered,
  useCollectionRead,
  useColorDestination,
  useFormattingAffects,
  useProvidedCollection,
  useProviderFirstMutate,
  useProviderProperty,
  writeSelectionProperty,
} from "@paged-media/shell";
import {
  ConfirmButton,
  FieldSelect,
  IconButton,
  LabelledBy,
  LoadFailed,
  Refusal,
  refusalText,
} from "@paged-media/panel-kit";
import type {
  ColorGroupSummary,
  GradientSummary,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { PanelSearch } from "../../ui/panel-search";
import { appCatalogRegistry } from "../catalog-registry";
import {
  moveToGroup,
  type SwatchContext,
  type SwatchView,
  type SwatchWrite,
} from "./swatch-model";

// The swatch libraries load when the menu asks for them.
const SwatchLibraries = lazyPart(() =>
  import("./swatch-libraries").then((m) => ({ default: m.SwatchLibraries })),
);

const M = defineMessages("app.swatchesBrowser", {
  find: "Find a swatch",
  showAs: "Show as",
  list: "List",
  grid: "Grid",
  mixed: "Mixed",
  none: "None",
  newSwatch: "New swatch",
  newSwatchName: "New swatch",
  cannotCreate: "The active content type does not own new document swatches",
  newGroup: "New group",
  newGroupHint: "A new group of the selected swatches",
  newGroupName: "Color group",
  noGroups: "The active content type does not serve color groups",
  selected:
    "{count, plural, one {# swatch selected} other {# swatches selected}}",
  moveTo: "Move to…",
  noGroup: "No group",
  clearSelection: "Clear selection",
  definition: "Definition of {name}",
  options: "Options for Swatches",
  swatchOptions: "Swatch Options…",
  pickOne: "Choose one swatch first.",
  showing: "Shown: {what}",
  allSwatches: "All swatches",
  colors: "Colors",
  gradients: "Gradients",
  colorGroups: "Color groups",
  libraries: "Libraries and import…",
  cannotImport:
    "The active content type does not own the document swatch library",
  deleteSwatch: "Delete swatch",
  deleteQuestion:
    "{count, plural, one {Delete the swatch {name}?} other {Delete # swatches?}}",
  deleteDetails:
    "{count, plural, one {Objects that use it lose this color. Undo brings it back.} other {Objects that use them lose these colors. Undo brings them back.}}",
  noDeletion: "The active content type does not serve swatch deletion",
  reserved: "{name} belongs to every document and cannot be deleted.",
  groupDetails: "Details of {name}",
  loadFailed: "The document's swatches could not be read.",
  writeFailed: "{what} was not changed: {reason}",
  tint: "Tint",
});

export const SWATCHES_PANEL_ID = "paged.swatches";

const SwatchDefinition = lazyPart(() =>
  import("./swatch-definition").then((m) => ({ default: m.SwatchDefinition })),
);
const ColorGroupDrawer = lazyPart(() =>
  import("./color-group-drawer").then((m) => ({
    default: m.ColorGroupDrawer,
  })),
);

/** The selection, as a provider target (module-level: the hook keys on
 *  it). */
const SELECTION = { kind: "selection", scope: "element" } as const;

/** Which swatches the panel lists: all, one kind, or one group. */
type Shown = "all" | "colors" | "gradients" | { readonly group: string };

/** How the panel lists them. It outlives a swatch's definition, which
 *  shows in the list's place. */
interface Browsing {
  layout: "list" | "grid";
  shown: Shown;
  /** The menu asked for the search (a tall panel always has it). */
  finding: boolean;
}

export function SwatchesPanel() {
  const strings = useStrings();
  const [view, setView] = useState<SwatchView>({ kind: "list" });
  const [browsing, setBrowsing] = useState<Browsing>({
    layout: "grid",
    shown: "all",
    finding: false,
  });
  const [, startTransition] = useTransition();
  const open = (next: SwatchView) => startTransition(() => setView(next));

  // The ONE declaration ADR 023 turns on: core collection names, which
  // the active edit context may answer instead of the engine.
  const swatchRead = useProvidedCollection<SwatchSummary>("swatches");
  const groupRead = useProvidedCollection<ColorGroupSummary>("colorGroups");
  const gradientRead = useCollectionRead<GradientSummary>("gradients");
  const swatches = swatchRead.rows ?? [];
  const groups = groupRead.rows ?? [];

  const mutate = useProviderFirstMutate();
  const [failure, setFailure] = useState<string | null>(null);
  const write: SwatchWrite = async (mutation, what, objectOps) => {
    setFailure(null);
    const out = await mutate(mutation, objectOps);
    if (out.applied) return { applied: true, reason: null };
    const reason = refusalText(out.error ?? out.provider ?? "refused");
    setFailure(strings.t(M.writeFailed, { what, reason }));
    return { applied: false, reason };
  };

  const canCreate = useCollectionOpOffered("swatches", "createSwatch");
  const canEdit = useCollectionOpOffered("swatches", "editSwatch");
  const canDelete = useCollectionOpOffered("swatches", "deleteSwatch");
  // Asked of the owner of the SWATCH rows: a group's members are swatch
  // ids, so the authority on whether these rows may be grouped is
  // whoever served them.
  const canGroup = useCollectionOpOffered("swatches", "editColorGroup");
  const ctx: SwatchContext = {
    swatches,
    groups,
    write,
    provided: swatchRead.provider !== null,
    canCreate,
    canEdit,
    canDelete,
    canGroup,
    open,
  };

  const body =
    view.kind === "definition" ? (
      <SwatchDefinition
        key={view.id}
        id={view.id}
        focus={view.focus}
        ctx={ctx}
      />
    ) : view.kind === "group" ? (
      <ColorGroupDrawer
        key={view.id}
        id={view.id}
        focus={view.focus}
        ctx={ctx}
      />
    ) : (
      <SwatchBrowser
        ctx={ctx}
        gradients={
          gradientRead.error !== null ? [] : (gradientRead.items ?? [])
        }
        provider={swatchRead.provider}
        loadError={swatchRead.error ?? null}
        retry={swatchRead.retry}
        loaded={swatchRead.rows !== null}
        browsing={browsing}
        browse={(next) => setBrowsing((was) => ({ ...was, ...next }))}
        failure={failure}
      />
    );

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        className="pg-panel"
        data-swatches-panel="ready"
        data-swatches-view={view.kind}
      >
        <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
          {view.kind === "list" ? (
            body
          ) : (
            <div className="pg-panel-scroll">
              <div className="pg-swatch-drawer">
                {body}
                <Refusal text={failure} attr="data-swatch-write-error" />
              </div>
            </div>
          )}
        </Suspense>
      </div>
    </CatalogRegistryProvider>
  );
}

function SwatchBrowser({
  ctx,
  gradients,
  provider,
  loadError,
  retry,
  loaded,
  browsing,
  browse,
  failure,
}: {
  ctx: SwatchContext;
  gradients: readonly GradientSummary[];
  provider: string | null;
  loadError: string | null;
  retry?: () => void;
  loaded: boolean;
  browsing: Browsing;
  browse: (next: Partial<Browsing>) => void;
  failure: string | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const destination = useColorDestination();
  const { activeWell } = useFormattingAffects();
  const { swatches, groups, write } = ctx;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [libraries, setLibraries] = useState<DOMRect | null>(null);
  const { layout, finding } = browsing;
  const [picked, setPicked] = useState<{
    ids: ReadonlySet<string>;
    anchor: string | null;
  }>(() => ({ ids: new Set(), anchor: null }));
  const present = new Set(swatches.map((s) => s.selfId));
  const selected = new Set([...picked.ids].filter((id) => present.has(id)));

  // WP4.10 — an edit context that OWNS the selection's colours (paged.image:
  // the foreground and background) takes the pick on its own wells.
  const fillOwner = useProviderProperty("frameFillColor", SELECTION);
  const providerHost = useBindingProviderHost();
  const owner = fillOwner.source === "provider" && providerHost;

  const onPick = (id: string | null) => {
    if (owner && id !== null) {
      void writeSelectionProperty(
        providerHost,
        activeWell === "stroke" ? "frameStrokeColor" : "frameFillColor",
        "element",
        { type: "colorRef", value: id },
      );
      return;
    }
    destination.apply?.(id);
  };

  // A plain press applies the swatch where there is a destination, and
  // only picks the row where there is none; Cmd or Ctrl and Shift pick
  // rows without applying them.
  const applies = Boolean(owner) || destination.apply !== null;
  const order = swatches.map((s) => s.selfId);
  const onSelect = (id: string, how: ChooserSelect) => {
    setPicked((prev) => {
      if (how === "only")
        return applies
          ? { ids: new Set(), anchor: id }
          : { ids: new Set([id]), anchor: id };
      if (how === "toggle") {
        const ids = new Set(prev.ids);
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        return { ids, anchor: id };
      }
      const from = prev.anchor ? order.indexOf(prev.anchor) : -1;
      const to = order.indexOf(id);
      if (from < 0 || to < 0) return { ids: new Set([id]), anchor: id };
      const [a, b] = from < to ? [from, to] : [to, from];
      return { ids: new Set(order.slice(a, b + 1)), anchor: prev.anchor };
    });
  };
  const clear = () => setPicked({ ids: new Set(), anchor: null });

  const newSwatch = async () => {
    // From the destination's colour, as InDesign's New Swatch takes the
    // selection's; process black otherwise.
    const from = destination.value
      ? await client.colorPreview(destination.value).catch(() => null)
      : null;
    const seed = from?.value && from.space ? from : null;
    const spec = {
      name: strings.t(M.newSwatchName),
      space: seed?.space ?? "CMYK",
      value: seed ? [...seed.value!] : [0, 0, 0, 100],
      model: "Process",
    };
    const out = await write(
      { op: "createSwatch", args: { spec } } as Mutation,
      strings.t(M.newSwatch),
    );
    if (!out.applied) return;
    const list = await client.collection<SwatchSummary>("swatches");
    const made = list[list.length - 1];
    if (made) ctx.open({ kind: "definition", id: made.selfId, focus: "name" });
  };

  // A new group takes the picked colours out of the groups they were in:
  // a colour belongs to one group. One batch, one undo step.
  const newGroup = async () => {
    const create = {
      op: "createColorGroup",
      args: {
        spec: { name: strings.t(M.newGroupName), members: [...selected] },
      },
    } as Mutation;
    const leave = moveToGroup(groups, [...selected], null);
    const out = await write(
      leave
        ? ({
            op: "batch",
            args: {
              ops: [
                create,
                ...(leave.op === "batch"
                  ? (leave.args as { ops: Mutation[] }).ops
                  : [leave]),
              ],
            },
          } as Mutation)
        : create,
      strings.t(M.newGroup),
    );
    if (!out.applied) return;
    const list = await client.collection<ColorGroupSummary>("colorGroups");
    const made = list[list.length - 1];
    clear();
    if (made) ctx.open({ kind: "group", id: made.selfId, focus: "name" });
  };

  const move = (target: string | null) => {
    const mutation = moveToGroup(groups, [...selected], target);
    if (mutation) void write(mutation, strings.t(M.moveTo));
  };

  // "Provided by": which content type the list is, DISPLAY ONLY (ADR
  // 023: no code reads it).
  const active = useActiveBindingProviders();
  const ownerEntry = provider
    ? active.find((p) => p.plugin === provider)
    : undefined;
  const ownerNote = provider
    ? ownerEntry
      ? `${provider} · ${ownerEntry.contextType}`
      : provider
    : null;
  const canImport = useCollectionOpOffered("swatches", "importSwatchLibrary");

  if (loadError !== null) {
    return (
      <LoadFailed
        message={strings.t(M.loadFailed)}
        detail={loadError}
        onRetry={() => retry?.()}
        attr="data-swatches-load-failed"
      />
    );
  }

  const swatchIds = new Set(swatches.map((s) => s.selfId));
  const nameOf = (id: string) =>
    swatches.find((s) => s.selfId === id)?.name ?? id;

  // What the footer's filter leaves. A group that is gone shows all again.
  const group =
    typeof browsing.shown === "object"
      ? groups.find(
          (g) => g.selfId === (browsing.shown as { group: string }).group,
        )
      : undefined;
  const kind =
    browsing.shown === "colors" || browsing.shown === "gradients"
      ? browsing.shown
      : "all";
  const members = group ? new Set(group.members) : null;
  const listed =
    kind === "gradients"
      ? []
      : members
        ? swatches.filter((s) => members.has(s.selfId))
        : swatches;
  const shownName = group
    ? group.name
    : strings.t(
        kind === "colors"
          ? M.colors
          : kind === "gradients"
            ? M.gradients
            : M.allSwatches,
      );
  const show = (shown: Shown) => browse({ shown });
  const showItems: PanelMenuItem[] = [
    ...(["all", "colors", "gradients"] as const).map((v) => ({
      id: v,
      label: strings.t(
        v === "all" ? M.allSwatches : v === "colors" ? M.colors : M.gradients,
      ),
      radio: true,
      checked: !group && kind === v,
      onSelect: () => show(v),
      data: { "data-swatch-show": v } as const,
    })),
    ...groups.map((g, i) => ({
      id: g.selfId,
      label: g.name,
      radio: true,
      checked: group?.selfId === g.selfId,
      onSelect: () => show({ group: g.selfId }),
      ...(i === 0 ? { heading: strings.t(M.colorGroups) } : {}),
      data: { "data-swatch-show": "group" } as const,
    })),
  ];

  // Delete and the options act on the picked swatches, else on the one the
  // destination holds.
  const acted =
    selected.size > 0
      ? swatches.filter((s) => selected.has(s.selfId))
      : swatches.filter((s) => s.selfId === destination.value);
  const only = acted.length === 1 ? acted[0]! : null;
  const kept = acted.find((s) => isReservedSwatch(s.kind));
  const deleteWhy = !ctx.canDelete
    ? strings.t(M.noDeletion)
    : acted.length === 0
      ? strings.t(M.pickOne)
      : kept
        ? strings.t(M.reserved, { name: kept.name })
        : null;
  const remove = () => {
    const ops = acted.map(
      (s) => ({ op: "deleteSwatch", args: { swatchId: s.selfId } }) as Mutation,
    );
    void write(
      ops.length === 1 ? ops[0]! : ({ op: "batch", args: { ops } } as Mutation),
      strings.t(M.deleteSwatch),
    ).then((out) => {
      if (out.applied) clear();
    });
  };

  const menu: PanelMenuItem[] = [
    {
      id: "options",
      label: strings.t(M.swatchOptions),
      unavailable: only ? null : strings.t(M.pickOne),
      onSelect: () => {
        if (only) ctx.open({ kind: "definition", id: only.selfId });
      },
      data: { "data-swatch-menu": "options" },
    },
    {
      id: "find",
      label: strings.t(M.find),
      separator: true,
      checked: finding,
      onSelect: () => {
        if (finding) setQuery("");
        browse({ finding: !finding });
      },
      data: { "data-swatch-menu": "find" },
    },
    ...(["grid", "list"] as const).map((v) => ({
      id: v,
      label: strings.t(v === "list" ? M.list : M.grid),
      radio: true,
      checked: layout === v,
      onSelect: () => browse({ layout: v }),
      ...(v === "grid" ? { heading: strings.t(M.showAs) } : {}),
      data: { "data-swatch-menu": v } as const,
    })),
    {
      id: "libraries",
      label: strings.t(M.libraries),
      separator: true,
      unavailable: canImport ? null : strings.t(M.cannotImport),
      onSelect: () =>
        setLibraries(panelRef.current?.getBoundingClientRect() ?? null),
      data: { "data-action": "open-libraries" },
    },
  ];

  return (
    <>
      <div className="pg-swatch-head">
        <CurrentColour
          swatches={swatches}
          gradients={gradients}
          value={destination.value}
          mixed={destination.mixed}
          shown={destination.target !== null && destination.blocked === null}
          onOpen={(id) => ctx.open({ kind: "definition", id })}
        />
        <Tint target={destination.target} />
      </div>
      <div className="pg-swatch-targets" ref={panelRef}>
        <ColorDestinationBar destination={destination} quiet />
      </div>
      <div
        className={finding ? "pg-swatch-find" : "pg-swatch-find pg-tall-only"}
      >
        <PanelSearch
          label={strings.t(M.find)}
          value={query}
          onChange={setQuery}
          asked={finding}
          onClose={finding ? () => browse({ finding: false }) : undefined}
          inputRef={searchRef}
          data={{ "data-swatch-search": "" }}
        />
        <span
          role="group"
          aria-label={strings.t(M.showAs)}
          className="pg-swatch-views"
        >
          {(["grid", "list"] as const).map((v) => (
            <IconButton
              key={v}
              label={strings.t(v === "list" ? M.list : M.grid)}
              className="pg-icon-button"
              aria-pressed={layout === v}
              data-swatch-layout={v}
              onClick={() => browse({ layout: v })}
            >
              <Icon name={v === "list" ? "ui-list" : "ui-grid"} size={16} />
            </IconButton>
          ))}
        </span>
      </div>
      <div
        className="pg-panel-scroll pg-swatch-list"
        data-swatch-collection={loaded ? "ready" : "loading"}
        data-swatches-provider={provider ?? "core"}
      >
        {ownerNote && (
          <p className="pg-panel-note" data-swatches-source>
            {ownerNote}
          </p>
        )}
        <SwatchChooser
          view={layout}
          swatches={listed}
          gradients={kind === "colors" || group ? [] : gradients}
          groups={kind === "gradients" ? [] : group ? [group] : groups}
          query={query}
          onClearQuery={() => {
            setQuery("");
            show("all");
          }}
          searchRef={searchRef}
          current={destination.value}
          none={
            kind === "all" &&
            !group &&
            destination.target !== null &&
            !destination.target.startsWith("text")
          }
          onPick={onPick}
          pickBlocked={owner ? null : destination.blocked}
          selected={selected}
          onSelect={onSelect}
          onOpen={(id) => {
            if (swatchIds.has(id)) ctx.open({ kind: "definition", id });
          }}
          rowEnd={(id) =>
            swatchIds.has(id) ? (
              <IconButton
                label={strings.t(M.definition, { name: nameOf(id) })}
                className="pg-icon-button"
                data-action="edit-swatch"
                onClick={() => ctx.open({ kind: "definition", id })}
              >
                <Icon name="ui-detail" size={14} />
              </IconButton>
            ) : null
          }
          groupEnd={(g) => (
            <IconButton
              label={strings.t(M.groupDetails, { name: g.name })}
              className="pg-icon-button"
              data-action="open-group"
              onClick={() => ctx.open({ kind: "group", id: g.selfId })}
            >
              <Icon name="ui-detail" size={14} />
            </IconButton>
          )}
        />
        <Refusal text={failure} attr="data-swatch-write-error" />
      </div>
      {selected.size > 0 && (
        <div className="pg-swatch-picked" data-swatch-selection={selected.size}>
          <span>{strings.t(M.selected, { count: selected.size })}</span>
          {groups.length > 0 && (
            <FieldSelect
              aria-label={strings.t(M.moveTo)}
              data-action="move-to-group"
              value=""
              disabled={!ctx.canGroup}
              title={ctx.canGroup ? undefined : strings.t(M.noGroups)}
              onChange={(e) =>
                move(e.target.value === "\u0000" ? null : e.target.value)
              }
            >
              <option value="" disabled>
                {strings.t(M.moveTo)}
              </option>
              {groups.map((g) => (
                <option key={g.selfId} value={g.selfId}>
                  {g.name}
                </option>
              ))}
              <option value={"\u0000"}>{strings.t(M.noGroup)}</option>
            </FieldSelect>
          )}
          <button
            type="button"
            className="pg-link-button"
            data-action="clear-selection"
            onClick={clear}
          >
            {strings.t(M.clearSelection)}
          </button>
        </div>
      )}
      <div className="pg-panel-foot" data-swatches-footer="">
        <PanelMenuButton
          label={strings.t(M.showing, { what: shownName })}
          items={showItems}
          align="start"
          side="top"
          className="pg-text-button pg-foot-menu"
          data={{ "data-swatch-show-menu": group ? "group" : kind }}
        >
          <Icon name="ui-filter-lines" size={16} />
          <span className="pg-foot-menu-words">{shownName}</span>
          <Icon name="ui-chevron-down" size={14} />
        </PanelMenuButton>
        <span className="pg-panel-foot-end">
          <IconButton
            label={strings.t(M.newGroup)}
            title={
              ctx.canGroup
                ? selected.size > 0
                  ? strings.t(M.newGroupHint)
                  : strings.t(M.newGroup)
                : strings.t(M.noGroups)
            }
            className="pg-icon-button"
            data-action="new-group"
            disabled={!ctx.canGroup}
            onClick={() => void newGroup()}
          >
            <Icon name="ui-folder-add" size={18} />
          </IconButton>
          <IconButton
            label={strings.t(M.newSwatch)}
            title={
              ctx.canCreate ? strings.t(M.newSwatch) : strings.t(M.cannotCreate)
            }
            className="pg-icon-button"
            data-action="add-swatch"
            disabled={!ctx.canCreate}
            onClick={() => void newSwatch()}
          >
            <Icon name="ui-plus" size={18} />
          </IconButton>
          <ConfirmButton
            label={<Icon name="ui-trash" size={18} />}
            aria-label={strings.t(M.deleteSwatch)}
            title={deleteWhy ?? strings.t(M.deleteSwatch)}
            className="pg-icon-button"
            data-action="delete-swatches"
            unavailable={deleteWhy}
            target={acted.map((s) => s.selfId).join(" ")}
            confirmLabel={strings.t(M.deleteSwatch)}
            question={strings.t(M.deleteQuestion, {
              count: acted.length,
              name: only?.name ?? "",
            })}
            details={strings.t(M.deleteDetails, { count: acted.length })}
            onConfirm={remove}
          />
          <PanelMenu label={strings.t(M.options)} items={menu} />
        </span>
      </div>
      {libraries && (
        <Suspense fallback={null}>
          <SwatchLibraries
            panel={libraries}
            onClose={() => setLibraries(null)}
          />
        </Suspense>
      )}
    </>
  );
}

/** The destination's colour: its chip and its name, which opens its
 *  definition. */
function CurrentColour({
  swatches,
  gradients,
  value,
  mixed,
  shown,
  onOpen,
}: {
  swatches: readonly SwatchSummary[];
  gradients: readonly GradientSummary[];
  value: string | null;
  mixed: boolean;
  shown: boolean;
  onOpen: (id: string) => void;
}) {
  const strings = useStrings();
  const swatch = value ? swatches.find((s) => s.selfId === value) : undefined;
  const gradient = value
    ? gradients.find((g) => g.selfId === value)
    : undefined;
  const { previews, ramps } = useChipPaint(
    swatch ? [swatch.selfId] : [],
    gradient ? [gradient.selfId] : [],
  );
  if (!shown) return null;
  const name = mixed
    ? strings.t(M.mixed)
    : (swatch?.name ?? gradient?.name ?? strings.t(M.none));
  const identity = mixed
    ? null
    : swatch
      ? swatchIdentity(strings, swatch)
      : gradient
        ? swatchIdentity(strings, { kind: "gradient" })
        : null;
  const words = identity === null ? name : `${name} · ${identity}`;
  const paint = swatch
    ? (previews.get(swatch.selfId)?.rgbHex ?? "var(--pg-muted)")
    : gradient
      ? (ramps.get(gradient.selfId) ?? "var(--pg-muted)")
      : "var(--pg-panel)";
  return (
    <span className="pg-swatch-now" data-swatch-current-value={value ?? ""}>
      <span className="pg-swatch-now-chip" aria-hidden>
        <span
          style={{
            background: mixed
              ? "linear-gradient(135deg, var(--pg-panel) 47%, var(--pg-field-outline) 47%, var(--pg-field-outline) 53%, var(--pg-panel) 53%)"
              : paint,
          }}
        />
      </span>
      {swatch && !mixed ? (
        <button
          type="button"
          className="pg-swatch-now-name"
          data-swatch-current=""
          title={words}
          aria-label={strings.t(M.definition, { name: words })}
          onClick={() => onOpen(swatch.selfId)}
        >
          {name}
        </button>
      ) : (
        <span
          className="pg-swatch-now-name"
          data-swatch-current=""
          title={words}
        >
          {name}
        </span>
      )}
    </span>
  );
}

/** The tints the engine sets per object or text: the fill's. */
const TINTS: Partial<
  Record<ColorTarget, { path: string; scope: "element" | "content" }>
> = {
  frameFill: { path: "frameFillTint", scope: "element" },
  textFill: { path: "characterFillTint", scope: "content" },
};

function Tint({ target }: { target: ColorTarget | null }) {
  const strings = useStrings();
  const id = useId();
  const tint = target === null ? undefined : TINTS[target];
  if (!tint) return null;
  const words = strings.t(M.tint);
  return (
    <span className="pg-swatch-tint" data-swatch-tint={tint.path}>
      <span className="pg-field-name" id={id}>
        {words}
      </span>
      <LabelledBy id={id} text={words}>
        <PropertyField
          key={tint.path}
          path={tint.path}
          scope={tint.scope}
          // No tint is the swatch at full strength.
          chrome={{ suffix: "%", unsetValue: 100 }}
        />
      </LabelledBy>
    </span>
  );
}
