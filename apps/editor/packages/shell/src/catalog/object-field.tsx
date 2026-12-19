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

// ADR 323 — the object-model field WITHOUT a widget.
//
// `PropertyField` picks a widget from the schema row. Some panel controls
// are bespoke on purpose — a font-family select over the `fonts`
// collection, OpenType chips that toggle tags inside one string, the
// reference-point resize that writes `frameBounds`, an effect's enable
// pill. Those keep their widget, but they get the same three things a
// schema-driven field gets:
//
//   · reads and writes through `host.objects` (`useObjectField`): the
//     selection's addresses, ONE batch per commit = one undo step, the
//     ADR 023 provider claim still first;
//   · "Bind to data…" on right-click and the bound / inferred badges
//     (`<ObjectFieldFrame field>`);
//   · the same DOM verdict hooks (`data-control`, `data-binding-source`,
//     `data-binding-state`) the composition renderer stamps.
//
// `useObjectBinding` is the drop-in for one entry of a `useBindings`
// `selectionProperty` map: the same `{ value, onCommit, state, provider }`
// shape, so a bespoke panel calls it once per entry and wraps its
// controls in frames.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import type { ElementId, Value } from "@paged-media/client";
import {
  FIELD_STATE,
  fieldStateReveal,
  fieldStateText,
  refusalText,
  status,
  type FieldValueState,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Deferred } from "../chrome/ContainedError";
import { lazyPart } from "../chrome/lazy-part";
import { Icon } from "../icons";
import { FIELD } from "./messages";
import type {
  BindPopover as BindPopoverPart,
  BindTarget,
} from "./bind-popover";
import {
  ALL_PROPERTIES_COMMAND,
  usePropertyReveal,
} from "../state/property-reveal";
import { useDataService } from "../state/data-door";
import {
  useOptionalRegistries,
  type ShellRegistries,
} from "../state/registries-context";
import { useRegistryView } from "../state/live";
import { useEditorKeys } from "../state/editor-root";
import { useCanvasClient } from "../state/canvas-client-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  useElementLabels,
  useObjectModel,
  useObjectProperty,
  type ObjectProperty,
  type ObjectPropertyRequest,
} from "./object-model";
import type { ShellPropertySchema, ShellValueType } from "./object-model-types";
import {
  fieldValueOf,
  OID_LABEL_KEY,
  oidFromEnvelope,
  readStateOf,
  resolveBindTarget,
  scopedBindTarget,
  type BindScope,
  type BindScopeOf,
  type FieldBinding,
} from "./property-field-model";

export type { BindScope, BindScopeOf };
export { scopedBindTarget };

/** The wire `Value` variant a schema type reads back as, for paths the
 *  app names no wire for (plugin rows). */
export function wireTypeFor(type: ShellValueType | undefined): string {
  switch (type?.kind) {
    case "bool":
      return "bool";
    case "number":
    case "length":
      return "length";
    case "color":
      return "colorRef";
    case "bounds":
      return "bounds";
    case "transform":
      return "transform";
    default:
      return "text";
  }
}

export type ObjectBindingState = "value" | "mixed" | "absent" | "none";

/** One object-model field, in both shapes a control may want. */
export interface ObjectField extends ObjectProperty {
  path: string;
  /** `useBindings`-shaped value: the read wrapped in its wire variant. */
  value: Value | null;
  /** `useBindings`-shaped commit: a wire `Value` in, its `.value` written
   *  through `host.objects`. `null` = nothing to write to. */
  onCommit: ((next: Value) => void) | null;
  /** `useBindings`' four-state verdict (a refusal reads as `absent`: the
   *  control cannot work here, and its title says why). */
  bindingState: ObjectBindingState;
  /** Who answered: the edit-context provider, the plugin that owns the
   *  address, or `core`. */
  source: string;
}

function ownerOf(address: string | undefined): string | null {
  if (!address?.startsWith("plugin:")) return null;
  const slash = address.indexOf("/");
  return slash > 7 ? address.slice(7, slash) : null;
}

export function useObjectField(req: ObjectPropertyRequest): ObjectField {
  const field = useObjectProperty(req);
  const model = useObjectModel();
  const wire = model?.wireOf?.(req.path) ?? wireTypeFor(field.row?.type);
  const s = field.state;
  const shownValue = fieldValueOf(s);
  const value: Value | null =
    shownValue !== undefined
      ? ({ type: wire, value: shownValue } as unknown as Value)
      : null;
  const commit = field.commit;
  const onCommit = commit
    ? (next: Value) => {
        void commit((next as { value?: unknown }).value ?? null);
      }
    : null;
  // A refusal reads as `absent` (the control cannot work here), and so
  // does core's own `absent` (no such entry on this kind): one object
  // cannot be mixed, it is not applicable (R2, ADR 249), and `commit` is
  // then null, so the control sends nothing.
  const read = readStateOf(s);
  const bindingState: ObjectBindingState = read === "refused" ? "absent" : read;
  return {
    ...field,
    path: req.path,
    value,
    onCommit,
    bindingState,
    source: field.provider ?? ownerOf(field.addresses[0]) ?? "core",
  };
}

type ObjectBindingSpec = {
  path: string;
  scope?: "element" | "content";
  targets?: readonly string[];
  schemaKind?: string;
};

/** One `useBindings` entry over a `selectionProperty`, routed through
 *  `host.objects`. */
export function useObjectBinding(spec: ObjectBindingSpec): ObjectField {
  return useObjectField({
    path: spec.path,
    scope: spec.scope,
    targets: spec.targets,
    schemaKind: spec.schemaKind,
  });
}

export function Badges({
  bound,
  binding = null,
  inferred,
  standing = null,
  onReset = null,
}: {
  bound: boolean;
  /** The binding (Direct Layout ch32, Bound): its source, record and
   *  value, said by the bound mark. */
  binding?: FieldBinding | null;
  inferred: boolean;
  /** The value's standing (Direct Layout §3): inherited from a source, a
   *  local override, locked by an owner. Shown as a mark with its words
   *  (the mark's title, and text for assistive technology). */
  standing?: FieldValueState | null;
  /** A local override's reset (11.21): it takes the override off. */
  onReset?: (() => unknown) | null;
}) {
  const strings = useStrings();
  const shown =
    standing !== null &&
    (standing.state === "inherited" ||
      standing.state === "local" ||
      standing.state === "locked");
  if (!bound && !inferred && !shown) return null;
  const words = shown ? fieldStateText(strings, standing) : null;
  const reveal = shown ? fieldStateReveal(strings, standing) : null;
  const resetLabel =
    standing?.state === "local"
      ? standing.inherited !== undefined
        ? strings.t(FIELD_STATE.resetTo, { value: standing.inherited })
        : strings.t(FIELD_STATE.reset)
      : null;
  return (
    <span className="ml-1 inline-flex items-center gap-[3px] align-middle">
      {shown ? (
        <span
          data-badge={standing.state}
          title={words ?? undefined}
          className="inline-flex items-center"
          style={{
            color:
              standing.state === "local"
                ? "var(--pg-primary)"
                : "var(--pg-muted-fg)",
          }}
        >
          <Icon
            name={
              standing.state === "locked"
                ? "ui-lock"
                : standing.state === "local"
                  ? "ui-dot"
                  : "ui-based-on"
            }
            size={10}
          />
          <span className="sr-only" data-field-state-text="">
            {words}
          </span>
        </span>
      ) : null}
      {reveal ? (
        // The definition the value comes from, shown without applying it.
        <button
          type="button"
          data-field-reveal=""
          aria-label={reveal.label}
          title={reveal.label}
          className="inline-flex items-center bg-transparent"
          style={{ color: "var(--pg-link)", border: "none", padding: 0 }}
          onClick={reveal.run}
        >
          <Icon name="ui-detail" size={10} />
        </button>
      ) : null}
      {resetLabel !== null && onReset ? (
        <button
          type="button"
          data-property-reset=""
          aria-label={resetLabel}
          title={resetLabel}
          className="inline-flex items-center bg-transparent"
          style={{ color: "var(--pg-muted-fg)", border: "none", padding: 0 }}
          onClick={() => void onReset()}
        >
          <Icon name="ui-return" size={10} />
        </button>
      ) : null}
      {bound && (
        <span
          data-badge="bound"
          title={boundWords(strings, binding)}
          className="inline-flex"
          style={{ color: "var(--pg-primary)" }}
        >
          <Icon name="ui-database" size={10} />
          <span className="sr-only" data-field-bound-text="">
            {boundWords(strings, binding)}
          </span>
        </span>
      )}
      {inferred && (
        <span
          data-badge="inferred"
          title={strings.t(FIELD.typeInferred)}
          className="inline-block h-[5px] w-[5px] rounded-full border"
          style={{ borderColor: "var(--pg-muted-fg)", opacity: 0.7 }}
        />
      )}
    </span>
  );
}
/** The Data workspace: where a binding is defined and revealed. */
const DATA_WORKSPACE = "paged.panel.show.media.paged.data.panel.workspace";

/** A bound field's words: its source and record, and the value the
 *  binding gives there ("Bound to papers, record 3 · €5.00"). */
export function boundWords(
  strings: { t(key: string, params?: Record<string, unknown>): string },
  binding: FieldBinding | null,
): string {
  if (!binding || binding.query === "") return strings.t(FIELD.boundToData);
  const where =
    binding.record === null
      ? strings.t(FIELD_STATE.bound, { source: binding.query })
      : strings.t(FIELD_STATE.boundRecord, {
          source: binding.query,
          record: binding.record + 1,
        });
  return binding.display === null ? where : `${where} · ${binding.display}`;
}

// ------------------------------------------------- Bind to data…

interface BindRequest {
  selector: string;
  path: string;
  schema: string;
}

/** What the not-yet dialog shows: the request, when no bundle serves the
 *  document's data yet. */
type BindNotice = BindRequest;

const mintOid = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * "Bind to data…": resolve a DURABLE target for the field's first object,
 * then open the bind popover, which binds through the data door (data@1,
 * editor ADR 292). paged.data is a built-in (PM-0017) and serves the door as
 * the editor starts; until it does (the first moments of a session, or an
 * embedding that loads no data bundle) the editor shows the prefilled request
 * with a not-yet message and writes nothing: no oid label is minted for a
 * binding that cannot be made. There is no second route through a bundle's
 * own bindProperty command: the door covers every caller.
 */

export function useBindToData(
  field: ReturnType<typeof useObjectProperty>,
  path: string,
  scopeOf?: BindScopeOf,
) {
  const model = useObjectModel();
  const client = useCanvasClient();
  const readLabels = useElementLabels();
  const [notice, setNotice] = useState<BindNotice | null>(null);
  const service = useDataService();
  const [popover, setPopover] = useState<BindTarget | null>(null);

  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const open = useCallback(async () => {
    if (!model || !field.row) return;
    const address = field.addresses[0];
    if (!address) return;
    const depsFor = (element: ElementId | null) => ({
      objects: model.objects,
      readName: async () => (await readLabels(element)).name,
      readOid: async () => oidFromEnvelope((await readLabels(element)).oid),
      // `caller` omitted: the editor writes outside any plugin's own
      // namespace; the engine still gates the `x-paged:` prefix and the
      // `{v, data}` envelope. One undo step, like any label write.
      writeOid: async (_address: string, envelope: string) => {
        if (!element) throw new Error("no element to label");
        await client.mutate({
          op: "setPluginMetadata",
          args: { elementId: element, key: OID_LABEL_KEY, value: envelope },
        });
      },
      mintOid,
    });
    const scope = scopeOf?.(address) ?? null;
    const target =
      (scope
        ? await scopedBindTarget(model.objects, address, scope, (host) =>
            resolveBindTarget(
              depsFor(host.element as ElementId | null),
              host.address,
              { write: service !== null },
            ),
          )
        : null) ??
      (
        await resolveBindTarget(depsFor(field.elementOf(address)), address, {
          write: service !== null,
        })
      ).selector;
    const request: BindRequest = {
      selector: target,
      path,
      schema: JSON.stringify(field.row),
    };
    if (service) {
      setPopover({ selector: target, path, label: path });
      return;
    }
    setNotice(request);
  }, [model, client, field, readLabels, path, scopeOf, service]);

  return {
    open,
    notice,
    close: () => setNotice(null),
    service,
    popover,
    closePopover: () => setPopover(null),
  };
}

export function BindNoticeDialog({
  notice,
  onClose,
}: {
  notice: BindNotice | null;
  onClose: () => void;
}) {
  const strings = useStrings();
  return (
    <Dialog open={notice !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-bind-to-data="" className="max-w-md">
        <DialogHeader>
          <DialogTitle>{strings.t(FIELD.bindToData)}</DialogTitle>
          <DialogDescription data-bind-notice="">
            {strings.t(FIELD.bindPending)}
          </DialogDescription>
        </DialogHeader>
        {notice && (
          <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 text-xs">
            <dt style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(FIELD.target)}
            </dt>
            <dd
              className="font-mono break-all"
              data-bind-selector={notice.selector}
            >
              {notice.selector}
            </dd>
            <dt style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(FIELD.property)}
            </dt>
            <dd className="font-mono" data-bind-path={notice.path}>
              {notice.path}
            </dd>
            <dt style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(FIELD.type)}
            </dt>
            <dd className="font-mono break-all" data-bind-schema="">
              {(JSON.parse(notice.schema) as ShellPropertySchema).type.kind}
            </dd>
          </dl>
        )}
        <DialogFooter>
          <button
            type="button"
            className="h-[28px] rounded-[6px] border border-input px-3 text-xs"
            onClick={onClose}
          >
            {strings.t(FIELD.close)}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FieldMenu({
  at,
  onBind,
  onAllProperties,
  onClose,
}: {
  at: { x: number; y: number };
  /** "Bind to data…", when the field can be bound. */
  onBind?: () => void;
  /** Direct Layout 22.09 — "All properties", landing on this field. */
  onAllProperties?: () => void;
  onClose: () => void;
}) {
  const strings = useStrings();
  const keys = useEditorKeys();
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("pointerdown", close);
    // A key typed in this editor closes it (ADR 277: never another
    // editor's key on the same page).
    const offKey = keys.listen("keydown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      offKey();
      window.removeEventListener("blur", close);
    };
  }, [onClose, keys]);
  return (
    <div
      role="menu"
      data-property-field-menu=""
      className="fixed z-50 min-w-[150px] rounded-[6px] border border-input py-1 text-xs shadow-md"
      style={{ left: at.x, top: at.y, background: "var(--pg-bg)" }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {onBind && (
        <button
          type="button"
          role="menuitem"
          data-menu-item="bind-to-data"
          className="block w-full px-3 py-[5px] text-left hover:bg-[var(--chrome-slot-active)]"
          onClick={() => {
            onClose();
            onBind();
          }}
        >
          {strings.t(FIELD.bindToDataMenu)}
        </button>
      )}
      {onAllProperties && (
        <button
          type="button"
          role="menuitem"
          data-menu-item="all-properties"
          className="block w-full px-3 py-[5px] text-left hover:bg-[var(--chrome-slot-active)]"
          onClick={() => {
            onClose();
            onAllProperties();
          }}
        >
          {strings.t(FIELD.allPropertiesMenu)}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------- the frame

/** Can this field offer "Bind to data…"? */
export function canBindField(
  field: ObjectProperty,
  bindable?: boolean,
): boolean {
  const row = field.row;
  return (
    (bindable ?? true) &&
    row !== null &&
    (row.bindable ?? (row.access ?? "readWrite") === "readWrite") &&
    field.addresses.length > 0 &&
    !field.provider
  );
}

/**
 * The chrome every object-model field shares, around ANY control: the
 * verdict hooks, the right-click "Bind to data…", the badges, the last
 * refusal. `PropertyField` renders its schema widget inside one; a
 * bespoke control renders itself inside one.
 */
export function ObjectFieldFrame({
  field,
  bindable,
  bindScope,
  className = "relative min-w-0",
  badges = true,
  children,
  ...rest
}: {
  field: ObjectField;
  bindable?: boolean;
  /** ADR 323 — how "Bind to data…" reaches a plugin object durably. */
  bindScope?: BindScopeOf;
  className?: string;
  /** Draw the corner badge (off when the control shows them itself,
   *  e.g. next to its label). */
  badges?: boolean;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const bind = useBindToData(field, field.path, bindScope);
  // The bind popover loads with its first use, and stays: it gives the
  // focus back as it closes.
  const [bindAsked, setBindAsked] = useState(false);
  if (bind.popover && !bindAsked) setBindAsked(true);
  const registries = useOptionalRegistries();
  const reveal = usePropertyReveal().store;
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    allProperties: boolean;
  } | null>(null);
  const canBind = canBindField(field, bindable);
  const s = field.state;
  const frame = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={frame}
      className={className}
      data-property-field={field.path}
      data-control={field.path}
      data-binding-source={field.source}
      data-binding-state={field.bindingState}
      data-value-type={field.row ? field.row.type.kind : undefined}
      data-inferred={field.inferred ? "" : undefined}
      data-bound={field.bound ? "" : undefined}
      title={s.state === "refused" ? s.reason : undefined}
      onContextMenu={(e) => {
        // All properties from any field but its own rows there.
        const allProperties =
          registries !== null &&
          offers(registries.commands, ALL_PROPERTIES_COMMAND) &&
          !frame.current?.closest("[data-inspector]");
        if (!canBind && !allProperties) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, allProperties });
      }}
      {...rest}
    >
      {children}
      {badges && (field.bound || field.inferred) ? (
        <span className="pointer-events-auto absolute -top-[3px] right-0">
          <Badges
            bound={field.bound}
            binding={field.binding}
            inferred={field.inferred}
          />
        </span>
      ) : null}
      {field.error ? (
        <div
          data-field-error=""
          className="mt-[2px] text-[10.5px]"
          style={{ color: status.error }}
        >
          {refusalText(field.error)}
        </div>
      ) : null}
      {menu && (
        <FieldMenu
          at={menu}
          onBind={canBind ? () => void bind.open() : undefined}
          onAllProperties={
            menu.allProperties && registries
              ? () => {
                  reveal.reveal(field.path);
                  void registries.commands
                    .invoke(ALL_PROPERTIES_COMMAND)
                    .catch(() => undefined);
                }
              : undefined
          }
          onClose={() => setMenu(null)}
        />
      )}
      <BindNoticeDialog notice={bind.notice} onClose={bind.close} />
      {bind.service && bindAsked && (
        <Deferred onFailed={bind.closePopover}>
          {registries ? (
            <RevealingBindPopover
              commands={registries.commands}
              service={bind.service}
              target={bind.popover}
              onClose={bind.closePopover}
              returnFocus={() => controlOf(frame.current)}
            />
          ) : (
            <BindPopover
              service={bind.service}
              target={bind.popover}
              onClose={bind.closePopover}
              returnFocus={() => controlOf(frame.current)}
            />
          )}
        </Deferred>
      )}
    </div>
  );
}

const BindPopover = lazyPart<typeof BindPopoverPart>(() =>
  import("./bind-popover").then((m) => ({ default: m.BindPopover })),
);

/** The bind popover whose Show the binding opens the Data workspace, where
 *  bindings are defined, when this editor offers it. */
function RevealingBindPopover({
  commands: registry,
  ...props
}: { commands: ShellRegistries["commands"] } & Omit<
  ComponentProps<typeof BindPopoverPart>,
  "onReveal"
>) {
  const commands = useRegistryView(registry);
  const offered =
    commands.get(DATA_WORKSPACE) !== undefined &&
    (commands.offered?.(DATA_WORKSPACE) ?? true);
  return (
    <BindPopover
      {...props}
      onReveal={
        offered
          ? () => {
              props.onClose();
              void commands.invoke(DATA_WORKSPACE).catch(() => undefined);
            }
          : undefined
      }
    />
  );
}

/** Whether `commands` has `id` and offers it now (read in a handler). */
function offers(commands: ShellRegistries["commands"], id: string): boolean {
  return commands.get(id) !== undefined && (commands.offered?.(id) ?? true);
}

/** The field's own control (its input, select or switch): where focus
 *  goes back to after the record picker. */
function controlOf(frame: HTMLElement | null): HTMLElement | null {
  return (
    frame?.querySelector<HTMLElement>(
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [role='switch'], button:not([disabled])",
    ) ?? null
  );
}
