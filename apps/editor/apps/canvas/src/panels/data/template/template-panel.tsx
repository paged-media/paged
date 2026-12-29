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

// The Template panel (plan F1, F2): where an author makes a document a
// template. It lists the fields, makes the selected item a field (or edits
// or removes its field), sets what a filler may do everywhere, and previews
// the template as the customer filling it in. Every change is one
// `x-paged:template` label write (engine ADR 1000), which the engine
// accepts only from the author role: the first write takes the role up
// (Direct Layout 22.18), so the selection's own action comes first.
//
// The preview is temporary: it runs the form as a filler at a chosen embed
// width, and Back undoes what was done in it and returns the author's role
// and selection.

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";

import type {
  ElementId,
  Role,
  TemplateFieldSummary,
  TemplateFinding,
} from "@paged-media/client";
import type { TemplateFieldKindInfo } from "@paged-media/plugin-api";
import {
  FieldInput,
  FieldSelect,
  NamedAs,
  StatusLine,
  refusalText,
  space,
} from "@paged-media/panel-kit";
import {
  EditorWidthOverride,
  useCanvasClient,
  useCollection,
  useDocumentMeta,
  useObjectModel,
  useSelection,
  useSessionRole,
  useSetSessionRole,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { KitCheckbox, NumberInput } from "@paged-media/ui";

import { CustomerPreview, PREVIEW } from "./customer-preview";
import { TemplateFormPanel } from "./form-panel";
import { PANEL, PREFLIGHT, findingText } from "./messages";
import { styleName, type Breaks } from "./styled-text";
import { STEP } from "../../../commands/step-names";

// Engine ADR 1399 (the brief's 14.01): a field's input, its places and
// what may make it fit, kept beside the editor that alone shows them.
const PLACES = defineMessages("templatePlaces", {
  input: "Input",
  inputAny: "Any number of lines",
  inputSingle: "Single line",
  inputLines: "Up to {count} lines",
  ifTooWide: "If too wide",
  remedyNone: "Flag it",
  remedyLines: "Offer {count} lines",
  zoomBounds: "Zoom the customer may use (%)",
  zoomFrom: "Zoom from",
  zoomTo: "Zoom to",
  places: "{count, plural, one {Used in # place} other {Used in # places}}",
  placeName: "Place name (Front, Back)",
  linkFrame: "Name of another frame",
  link: "Link",
  unlink: "Unlink",
  placesNote:
    "The fit is checked separately in each place: a narrower frame may need the remedy where a wider one does not.",
});

const KEY = "x-paged:template";

/** Runs a template write as the author: at once in the author role, else
 *  once the session has taken the role up. */
type AsAuthor = (write: () => void) => void;
const AsAuthorContext = createContext<AsAuthor>((write) => write());

/** The embed widths an author previews at (CSS px). */
const PREVIEW_WIDTHS: readonly [number, string][] = [
  [360, PANEL.widthPhone],
  [768, PANEL.widthTablet],
  [1280, PANEL.widthDesktop],
];

type Kind = "text" | "image" | "visibility" | "module";

/** What an author may let a filler do to an item beyond its field. */
const EXTRA: readonly [string, string][] = [
  ["text.style", PANEL.allowFormat],
  ["image.crop", PANEL.allowCrop],
  ["item.move", PANEL.allowMove],
  ["item.resize", PANEL.allowResize],
  ["item.rotate", PANEL.allowRotate],
  ["item.delete", PANEL.allowDelete],
  ["item.visibility", PANEL.allowShowHide],
  ["appearance.fill", PANEL.allowFill],
  ["appearance.stroke", PANEL.allowStroke],
];

/** What a filler may do everywhere (the document's defaults). */
const DOCUMENT: readonly [string, string][] = [
  ["select", PANEL.everywhereSelect],
  ["document.pages", PANEL.everywherePages],
  ["document.add-item", PANEL.everywhereAdd],
];

interface ItemPolicy {
  field?: {
    name: string;
    kind: string;
    label?: string;
    help?: string;
    group?: string;
    required?: boolean;
    constraints?: {
      maxLength?: number;
      maxLines?: number;
      fit?: string;
      allowedStyles?: string[];
      breaks?: Breaks;
      remedies?: { kind: "lines"; lines: number }[];
      zoom?: { min: number; max: number };
      [other: string]: unknown;
    };
    module?: { kind: string; grants?: string[]; def?: unknown };
    members?: string[];
    // Engine ADR 1399 — the further places the value goes to, and the
    // author's word for each.
    targets?: { item: string; place?: string }[];
    place?: string;
    [other: string]: unknown;
  };
  allow?: string[];
  deny?: string[];
}

/** What the field editor sets; everything else a field has is kept. */
const EDITED_FIELD = [
  "label",
  "help",
  "group",
  "required",
  "targets",
  "place",
  "constraints",
  "module",
] as const;
const EDITED_CONSTRAINTS = [
  "maxLength",
  "maxLines",
  "allowedStyles",
  "breaks",
  "remedies",
  "zoom",
] as const;

const envelope = (data: unknown) => JSON.stringify({ v: 1, data });

/** A field's name as an XML tag name: letters, digits, `_`, `-` and `.`,
 *  not starting with a digit, `-`, `.` or "xml". */
export function tagNameFor(name: string): string {
  const cleaned = name.trim().replace(/[^\p{L}\p{N}_.-]+/gu, "_");
  return /^(?:[\p{N}.-]|xml)/iu.test(cleaned) || !cleaned
    ? `_${cleaned}`
    : cleaned;
}

/** Engine ADR 1002 — the mutations that tag a field's item after the field
 *  and mirror its metadata as the attributes derive reads back. */
export function tagOps(
  item: string,
  field: NonNullable<ItemPolicy["field"]>,
): unknown[] {
  const attribute = (name: string, value: string | undefined) => ({
    op: "setXmlAttribute",
    args: { element: item, name, value: value ?? null },
  });
  return [
    { op: "tagItem", args: { item, tag: tagNameFor(field.name) } },
    attribute("label", field.label),
    attribute("maxLength", field.constraints?.maxLength?.toString()),
    attribute("required", field.required ? "true" : undefined),
    // Engine ADR 1017: what a styled text field takes.
    attribute(
      "allowedStyles",
      field.constraints?.allowedStyles?.length
        ? field.constraints.allowedStyles.join(",")
        : undefined,
    ),
    attribute("breaks", field.constraints?.breaks),
  ];
}

function parse<T>(raw: unknown): T | null {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    return value && typeof value === "object" && "data" in value
      ? ((value as { data: T }).data ?? null)
      : null;
  } catch {
    return null;
  }
}

/** `text` as JSON, or undefined when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The kind an item suggests: a text frame holds text, a frame a picture. */
function kindFor(id: ElementId): Kind {
  if (id.kind === "textFrame") return "text";
  if (id.kind === "rectangle" || id.kind === "oval" || id.kind === "polygon")
    return "image";
  return "visibility";
}

/** The `x-paged:template` label of an item or the document, re-read when
 *  `version` changes. */
function useLabel(address: string | null, version: unknown): unknown {
  const objects = useObjectModel()?.objects;
  const [raw, setRaw] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    if (!address || !objects) return;
    void objects.get(address, "labels").then((v) => {
      if (!live) return;
      const map =
        v.kind === "value" && v.value && typeof v.value === "object"
          ? (v.value as Record<string, unknown>)
          : {};
      setRaw(map[KEY] ?? null);
    });
    return () => {
      live = false;
    };
  }, [address, objects, version]);
  return address ? raw : null;
}

/** The name a new field starts with: the item's own, else its kind with a
 *  number no other field has ("Text 2"), never the item's id. Empty until
 *  the item was read. */
function useSuggestedName(
  id: ElementId | null,
  address: string | null,
  rows: readonly TemplateFieldSummary[],
): string {
  const strings = useStrings();
  const objects = useObjectModel()?.objects;
  const [read, setRead] = useState<{ address: string; name: string } | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    if (!address || !objects) return;
    void objects.get(address, "itemName").then((v) => {
      const name =
        v.kind === "value" && typeof v.value === "string" ? v.value.trim() : "";
      if (live) setRead({ address, name });
    });
    return () => {
      live = false;
    };
  }, [address, objects, rows]);
  if (!id || read?.address !== address) return "";
  if (read.name) return read.name;
  const kind = kindFor(id);
  const word = strings.t(
    kind === "text"
      ? PANEL.kindText
      : kind === "image"
        ? PANEL.kindPicture
        : PANEL.field,
  );
  const taken = new Set(rows.map((r) => r.field.name));
  let n = 1;
  while (taken.has(`${word} ${n}`)) n++;
  return `${word} ${n}`;
}

function RoleBar({ role }: { role: Role }): ReactElement {
  const strings = useStrings();
  const setRole = useSetSessionRole();
  const switchTo = (next: Role, label: string, attr: string) => (
    <button
      type="button"
      data-template-role={attr}
      disabled={!setRole}
      onClick={() => setRole?.(next)}
    >
      {label}
    </button>
  );
  const line =
    role === "author"
      ? strings.t(PANEL.lineAuthor)
      : role === "filler"
        ? strings.t(PANEL.lineFiller)
        : strings.t(PANEL.lineEditor);
  return (
    <div style={{ display: "grid", gap: space[2] }}>
      <div
        style={{ fontSize: "var(--dock-text-2)" }}
        data-template-role-line={role}
      >
        {line}
      </div>
      {role === "editor" ? null : (
        <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
          {role === "filler"
            ? switchTo("author", strings.t(PANEL.backToAuthoring), "author")
            : switchTo("editor", strings.t(PANEL.stopAuthoring), "editor")}
        </div>
      )}
    </div>
  );
}

function FieldEditor({
  id,
  policy,
  kinds,
  sample,
  suggested,
  onDone,
}: {
  id: ElementId;
  policy: ItemPolicy | null;
  kinds: readonly TemplateFieldKindInfo[];
  /** The field's text now, the sample a customer starts from. */
  sample: string | null;
  /** The name a new field has until the author writes another. */
  suggested: string;
  onDone(message: string | null): void;
}): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const asAuthor = useContext(AsAuthorContext);
  const field = policy?.field;
  const [written, setName] = useState(field?.name ?? null);
  const name = written ?? suggested;
  const [label, setLabel] = useState(field?.label ?? "");
  const [group, setGroup] = useState(field?.group ?? "");
  const [help, setHelp] = useState(field?.help ?? "");
  const [required, setRequired] = useState(field?.required === true);
  const [kind, setKind] = useState<Kind>(
    (field?.kind as Kind | undefined) ?? kindFor(id),
  );
  const [moduleKind, setModuleKind] = useState(
    field?.module?.kind ?? kinds[0]?.kind ?? "",
  );
  const [def, setDef] = useState(
    field?.module?.def === undefined ? "{}" : JSON.stringify(field.module.def),
  );
  const [maxLength, setMaxLength] = useState(
    field?.constraints?.maxLength?.toString() ?? "",
  );
  const [allow, setAllow] = useState<readonly string[]>(policy?.allow ?? []);
  const [allowedStyles, setAllowedStyles] = useState<readonly string[]>(
    field?.constraints?.allowedStyles ?? [],
  );
  const [breaks, setBreaks] = useState<Breaks | "">(
    field?.constraints?.breaks ?? "",
  );
  // Engine ADR 1399 (the brief's 14.01): the places the value goes to,
  // the lines it may take and the remedy offered when it is too wide.
  const [place, setPlace] = useState(field?.place ?? "");
  const [targets, setTargets] = useState<
    readonly { item: string; place?: string }[]
  >(field?.targets ?? []);
  const [linking, setLinking] = useState("");
  const [maxLines, setMaxLines] = useState(
    field?.constraints?.maxLines?.toString() ?? "",
  );
  const [remedyLines, setRemedyLines] = useState(
    field?.constraints?.remedies?.[0]?.lines.toString() ?? "",
  );
  const [zoomMin, setZoomMin] = useState<number | null>(
    field?.constraints?.zoom?.min ?? null,
  );
  const [zoomMax, setZoomMax] = useState<number | null>(
    field?.constraints?.zoom?.max ?? null,
  );
  const characterStyles =
    useCollection<{ selfId: string; name?: string | null }>(
      "characterStyles",
    ) ?? [];

  const write = async (value: string | null): Promise<string | null> => {
    const reply = await client.mutate({
      op: "setPluginMetadata",
      args: { elementId: id, key: KEY, value },
    });
    return reply.kind === "mutationFailed"
      ? refusalText(reply.payload.error)
      : null;
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return onDone(strings.t(PANEL.needsName));
    const parsedDef = kind === "module" ? parseJson(def || "{}") : null;
    if (parsedDef === undefined) return onDone(strings.t(PANEL.badDefinition));
    const info = kinds.find((k) => k.kind === moduleKind);
    // What this editor does not set is kept as the field had it (an
    // overflow rule, a minimum resolution, a module's own keys).
    const keptField: Record<string, unknown> = { ...field };
    for (const key of EDITED_FIELD) delete keptField[key];
    const keptConstraints: Record<string, unknown> = {
      ...field?.constraints,
    };
    for (const key of EDITED_CONSTRAINTS) delete keptConstraints[key];
    const sameKind = field?.kind === kind;
    const several =
      kind === "text" || kind === "image" || kind === "visibility";
    const zoom =
      zoomMin !== null && zoomMax !== null
        ? { min: zoomMin, max: zoomMax }
        : null;
    const next: ItemPolicy = {
      field: {
        ...(sameKind ? keptField : {}),
        name: trimmed,
        kind,
        ...(label ? { label } : {}),
        ...(help ? { help } : {}),
        ...(group ? { group } : {}),
        ...(required ? { required } : {}),
        ...(several && targets.length ? { targets: [...targets] } : {}),
        ...(several && place.trim() ? { place: place.trim() } : {}),
        constraints:
          kind === "text"
            ? {
                ...(sameKind ? keptConstraints : {}),
                ...(maxLength ? { maxLength: Number(maxLength) } : {}),
                ...(maxLines ? { maxLines: Number(maxLines) } : {}),
                ...(allowedStyles.length
                  ? { allowedStyles: [...allowedStyles] }
                  : {}),
                ...(breaks ? { breaks } : {}),
                ...(remedyLines
                  ? {
                      remedies: [
                        { kind: "lines" as const, lines: Number(remedyLines) },
                      ],
                    }
                  : {}),
              }
            : kind === "image"
              ? {
                  fit: "fill-proportionally",
                  ...(sameKind ? keptConstraints : {}),
                  ...(zoom ? { zoom } : {}),
                }
              : {},
        ...(kind === "module"
          ? {
              module: {
                kind: moduleKind,
                grants: [...(info?.grants ?? [])],
                def: parsedDef,
              },
            }
          : {}),
      },
      ...(allow.length ? { allow: [...allow] } : {}),
      ...(policy?.deny?.length ? { deny: policy.deny } : {}),
    };
    // One batch, one undo step: the policy; the item's name, as InDesign's
    // script label would carry it, so the name survives a round trip; and
    // (engine ADR 1002) a text or picture field's XML tag, named after the
    // field, with the metadata a tag-based tool reads.
    const tagged = kind === "text" || kind === "image";
    const reply = await client.mutate({
      op: "batch",
      args: {
        label: strings.t(STEP.templateField),
        ops: [
          {
            op: "setPluginMetadata",
            args: { elementId: id, key: KEY, value: envelope(next) },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: id,
              path: "itemName",
              value: { type: "text", value: trimmed },
            },
          },
          ...(tagged ? tagOps(String(id.id), next.field!) : []),
        ],
      },
    } as never);
    onDone(
      reply.kind === "mutationFailed" ? refusalText(reply.payload.error) : null,
    );
  };

  const remove = async () => {
    const refused = await write(null);
    // The item's tag goes with its field (the tag's definition stays).
    if (!refused)
      await client.mutate({
        op: "untagItem",
        args: { item: String(id.id) },
      });
    onDone(refused);
  };

  // The row's title names its control (the editor sits in the panel's
  // "Field" naming, which would otherwise name every row's control).
  const row = (title: string, control: ReactElement) => (
    <label
      style={{ display: "grid", gap: space[1], fontSize: "var(--dock-text-2)" }}
    >
      <span className="pg-field-name">{title}</span>
      <NamedAs name={title}>{control}</NamedAs>
    </label>
  );
  const text = (
    value: string,
    set: (v: string) => void,
    attr: string,
    type = "text",
  ) => (
    <FieldInput
      type={type}
      value={value}
      data-template-edit={attr}
      onChange={(e) => set(e.currentTarget.value)}
    />
  );

  return (
    <div data-template-editor className="grid grid-cols-1 gap-2">
      {row(strings.t(PANEL.name), text(name, setName, "name"))}
      {row(strings.t(PANEL.label), text(label, setLabel, "label"))}
      {row(
        strings.t(PANEL.kind),
        <FieldSelect
          data-template-edit="kind"
          value={kind}
          onChange={(e) => setKind(e.currentTarget.value as Kind)}
        >
          <option value="text">{strings.t(PANEL.kindText)}</option>
          <option value="image">{strings.t(PANEL.kindPicture)}</option>
          <option value="visibility">{strings.t(PANEL.kindVisibility)}</option>
          {kinds.length ? (
            <option value="module">{strings.t(PANEL.kindModule)}</option>
          ) : null}
        </FieldSelect>,
      )}
      {kind === "text"
        ? row(
            strings.t(PANEL.longestText),
            text(maxLength, setMaxLength, "maxLength", "number"),
          )
        : null}
      {kind === "text"
        ? row(
            strings.t(PLACES.input),
            <FieldSelect
              data-template-edit="maxLines"
              value={maxLines}
              onChange={(e) => setMaxLines(e.currentTarget.value)}
            >
              <option value="">{strings.t(PLACES.inputAny)}</option>
              <option value="1">{strings.t(PLACES.inputSingle)}</option>
              {[2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {strings.t(PLACES.inputLines, { count: n })}
                </option>
              ))}
            </FieldSelect>,
          )
        : null}
      {kind === "text"
        ? row(
            strings.t(PLACES.ifTooWide),
            <FieldSelect
              data-template-edit="remedy"
              value={remedyLines}
              onChange={(e) => setRemedyLines(e.currentTarget.value)}
            >
              <option value="">{strings.t(PLACES.remedyNone)}</option>
              {[2, 3].map((n) => (
                <option key={n} value={String(n)}>
                  {strings.t(PLACES.remedyLines, { count: n })}
                </option>
              ))}
            </FieldSelect>,
          )
        : null}
      {kind === "image" ? (
        <fieldset
          data-template-edit="zoom"
          style={{ border: 0, padding: 0, display: "flex", gap: space[2] }}
        >
          <legend className="pg-field-name">
            {strings.t(PLACES.zoomBounds)}
          </legend>
          <NumberInput
            aria-label={strings.t(PLACES.zoomFrom)}
            precision={0}
            value={zoomMin}
            min={1}
            max={1000}
            suffix="%"
            inputAttributes={{ "data-template-edit": "zoomMin" }}
            onChange={setZoomMin}
            onClear={() => setZoomMin(null)}
          />
          <NumberInput
            aria-label={strings.t(PLACES.zoomTo)}
            precision={0}
            value={zoomMax}
            min={1}
            max={1000}
            suffix="%"
            inputAttributes={{ "data-template-edit": "zoomMax" }}
            onChange={setZoomMax}
            onClear={() => setZoomMax(null)}
          />
        </fieldset>
      ) : null}
      {kind === "text" || kind === "image" || kind === "visibility" ? (
        <fieldset
          data-template-places={targets.length + 1}
          style={{ ...fieldset, gap: space[1] }}
        >
          <legend className="pg-field-name">
            {strings.t(PLACES.places, { count: targets.length + 1 })}
          </legend>
          <FieldInput
            aria-label={strings.t(PLACES.placeName)}
            placeholder={strings.t(PLACES.placeName)}
            value={place}
            data-template-edit="place"
            onChange={(e) => setPlace(e.currentTarget.value)}
          />
          {targets.map((t, i) => (
            <div
              key={t.item}
              data-template-target={t.item}
              style={{ display: "flex", gap: space[1], alignItems: "center" }}
            >
              <span style={{ fontSize: "var(--dock-text-2)", flex: 1 }}>
                {t.item}
              </span>
              <FieldInput
                aria-label={strings.t(PLACES.placeName)}
                placeholder={strings.t(PLACES.placeName)}
                value={t.place ?? ""}
                data-template-target-place={t.item}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setTargets(
                    targets.map((x, j) =>
                      j === i
                        ? { item: x.item, ...(value ? { place: value } : {}) }
                        : x,
                    ),
                  );
                }}
              />
              <button
                type="button"
                data-template-unlink={t.item}
                onClick={() => setTargets(targets.filter((_, j) => j !== i))}
              >
                {strings.t(PLACES.unlink)}
              </button>
            </div>
          ))}
          <div style={{ display: "flex", gap: space[1] }}>
            <FieldInput
              aria-label={strings.t(PLACES.linkFrame)}
              placeholder={strings.t(PLACES.linkFrame)}
              value={linking}
              data-template-edit="link"
              onChange={(e) => setLinking(e.currentTarget.value)}
            />
            <button
              type="button"
              data-template-link
              disabled={
                !linking.trim() ||
                targets.some((t) => t.item === linking.trim())
              }
              onClick={() => {
                setTargets([...targets, { item: linking.trim() }]);
                setLinking("");
              }}
            >
              {strings.t(PLACES.link)}
            </button>
          </div>
          {targets.length > 0 && kind === "text" ? (
            <span
              data-template-places-note
              style={{
                fontSize: "var(--dock-text-2)",
                color: "var(--pg-muted-fg)",
              }}
            >
              {strings.t(PLACES.placesNote)}
            </span>
          ) : null}
        </fieldset>
      ) : null}
      {kind === "text" && sample !== null ? (
        <div
          data-template-sample={[...sample].length}
          style={{
            fontSize: "var(--dock-text-2)",
            color: "var(--pg-muted-fg)",
          }}
        >
          {maxLength
            ? strings.t(PANEL.sampleOf, {
                count: [...sample].length,
                max: Number(maxLength),
              })
            : strings.t(PANEL.sample, { count: [...sample].length })}
        </div>
      ) : null}
      {kind === "text" ? (
        <fieldset
          data-template-edit="allowedStyles"
          style={{ ...fieldset, gap: 2 }}
        >
          <legend className="pg-field-name">
            {strings.t(PANEL.allowedStyles)}
          </legend>
          {characterStyles.length === 0 ? (
            <span
              style={{
                color: "var(--pg-muted-fg)",
                fontSize: "var(--dock-text-2)",
              }}
            >
              {strings.t(PANEL.noCharacterStyles)}
            </span>
          ) : null}
          {characterStyles
            .filter((c) => !c.selfId.includes("[No character style]"))
            .map((c) => {
              const id = c.name ?? styleName(c.selfId);
              return (
                <KitCheckbox
                  key={c.selfId}
                  data-template-style={id}
                  checked={allowedStyles.includes(id)}
                  onChange={(e) =>
                    setAllowedStyles(
                      e.currentTarget.checked
                        ? [...allowedStyles, id]
                        : allowedStyles.filter((x) => x !== id),
                    )
                  }
                  labelProps={{ style: { fontSize: "var(--dock-text-2)" } }}
                >
                  {id}
                </KitCheckbox>
              );
            })}
        </fieldset>
      ) : null}
      {kind === "text"
        ? row(
            strings.t(PANEL.breaks),
            <FieldSelect
              data-template-edit="breaks"
              value={breaks}
              onChange={(e) => setBreaks(e.currentTarget.value as Breaks | "")}
            >
              <option value="">{strings.t(PANEL.breaksAny)}</option>
              <option value="none">{strings.t(PANEL.breaksNone)}</option>
              <option value="line">{strings.t(PANEL.breaksLine)}</option>
              <option value="paragraph">
                {strings.t(PANEL.breaksParagraph)}
              </option>
            </FieldSelect>,
          )
        : null}
      {kind === "module"
        ? row(
            strings.t(PANEL.moduleField),
            <FieldSelect
              data-template-edit="module"
              value={moduleKind}
              onChange={(e) => setModuleKind(e.currentTarget.value)}
            >
              {kinds.map((k) => (
                <option key={k.kind} value={k.kind}>
                  {k.title}
                </option>
              ))}
            </FieldSelect>,
          )
        : null}
      {kind === "module"
        ? row(strings.t(PANEL.definition), text(def, setDef, "def"))
        : null}
      {row(strings.t(PANEL.group), text(group, setGroup, "group"))}
      {row(strings.t(PANEL.help), text(help, setHelp, "help"))}
      <KitCheckbox
        data-template-edit="required"
        checked={required}
        onChange={(e) => setRequired(e.currentTarget.checked)}
        labelProps={{ style: { fontSize: "var(--dock-text-2)" } }}
      >
        {strings.t(PANEL.required)}
      </KitCheckbox>
      <fieldset style={{ ...fieldset, gap: 2 }}>
        <legend className="pg-field-name">
          {strings.t(PANEL.fillerMayAlso)}
        </legend>
        {EXTRA.map(([perm, title]) => (
          <KitCheckbox
            key={perm}
            data-template-allow={perm}
            checked={allow.includes(perm)}
            onChange={(e) =>
              setAllow(
                e.currentTarget.checked
                  ? [...allow, perm]
                  : allow.filter((p) => p !== perm),
              )
            }
            labelProps={{ style: { fontSize: "var(--dock-text-2)" } }}
          >
            {strings.t(title)}
          </KitCheckbox>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-template-save
          onClick={() => asAuthor(() => void save())}
        >
          {field ? strings.t(PANEL.saveField) : strings.t(PANEL.makeField)}
        </button>
        {policy ? (
          <button
            type="button"
            data-template-remove
            onClick={() => asAuthor(() => void remove())}
          >
            {strings.t(PANEL.removeField)}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DocumentDefaults({ version }: { version: unknown }): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const asAuthor = useContext(AsAuthorContext);
  const raw = useLabel("doc", version);
  const current = parse<{ defaults?: string[]; order?: string[] }>(raw) ?? {};
  const [message, setMessage] = useState<string | null>(null);
  const toggle = async (perm: string, on: boolean) => {
    const defaults = on
      ? [...(current.defaults ?? []), perm]
      : (current.defaults ?? []).filter((p) => p !== perm);
    const reply = await client.mutate({
      op: "setDocumentMetadata",
      args: { key: KEY, value: envelope({ ...current, defaults }) },
    });
    setMessage(
      reply.kind === "mutationFailed" ? refusalText(reply.payload.error) : null,
    );
  };
  return (
    <section style={{ display: "grid", gap: space[1] }}>
      <h3 className="pg-panel-heading">{strings.t(PANEL.everywhere)}</h3>
      {DOCUMENT.map(([perm, title]) => (
        <KitCheckbox
          key={perm}
          data-template-default={perm}
          checked={(current.defaults ?? []).includes(perm)}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            asAuthor(() => void toggle(perm, on));
          }}
          labelProps={{ style: { fontSize: "var(--dock-text-2)" } }}
        >
          {strings.t(title)}
        </KitCheckbox>
      ))}
      <StatusLine tone="error" attr="data-template-default-problem">
        {message}
      </StatusLine>
    </section>
  );
}

/** The page's own policy (data ADR 560): whether a filler may copy the
 *  page and remove its copies, as a catalogue's pages need. */
function PageGrant({ version }: { version: unknown }): ReactElement | null {
  const strings = useStrings();
  const client = useCanvasClient();
  const asAuthor = useContext(AsAuthorContext);
  const meta = useDocumentMeta();
  const pages = useCollection<{ selfId: string }>("pages");
  // The page in view; the first page where nothing reports one.
  const page = meta?.activePage ?? pages?.[0]?.selfId ?? null;
  const raw = useLabel(page ? `page:${page}` : null, version);
  const [message, setMessage] = useState<string | null>(null);
  if (!page) return null;
  const current = parse<{ allow?: string[]; deny?: string[] }>(raw) ?? {};
  const allow = current.allow ?? [];
  const open = allow.includes("document.pages");
  const toggle = async (on: boolean) => {
    const next = {
      ...current,
      allow: on
        ? [...allow, "document.pages"]
        : allow.filter((p) => p !== "document.pages"),
    };
    const reply = await client.mutate({
      op: "setPageMetadata",
      args: { page, key: KEY, value: envelope(next) },
    });
    setMessage(
      reply.kind === "mutationFailed" ? refusalText(reply.payload.error) : null,
    );
  };
  return (
    <section style={{ display: "grid", gap: space[1] }}>
      <h3 className="pg-panel-heading">{strings.t(PANEL.thisPage)}</h3>
      <KitCheckbox
        data-template-page-copies
        checked={open}
        onChange={(e) => {
          const on = e.currentTarget.checked;
          asAuthor(() => void toggle(on));
        }}
        labelProps={{ style: { fontSize: "var(--dock-text-2)" } }}
      >
        {strings.t(PANEL.pageCopies)}
      </KitCheckbox>
      <StatusLine tone="error" attr="data-template-page-problem">
        {message}
      </StatusLine>
    </section>
  );
}

interface DocumentPolicy {
  defaults?: string[];
  order?: string[];
  alternates?: Record<string, NonNullable<ItemPolicy["field"]>>;
  [key: string]: unknown;
}

/** Engine ADR 1017: the selected items become the alternates of one field.
 *  Each keeps its name (an unnamed one is named after the field), the first
 *  stays shown and the rest are hidden; one batch, one undo step. */
function AlternatesMaker({
  ids,
  version,
}: {
  ids: readonly ElementId[];
  version: unknown;
}): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const asAuthor = useContext(AsAuthorContext);
  const model = useObjectModel();
  const raw = useLabel("doc", version);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const make = async () => {
    const field = name.trim();
    if (!field) return setMessage(strings.t(PANEL.needsName));
    const current = parse<DocumentPolicy>(raw) ?? {};
    const members: string[] = [];
    const ops: unknown[] = [];
    for (const [i, id] of ids.entries()) {
      const address = model?.addressOf(id) ?? null;
      const got = address
        ? await model?.objects.get(address, "itemName")
        : undefined;
      const had =
        got && got.kind === "value" && typeof got.value === "string"
          ? got.value.trim()
          : "";
      const member = had || `${field}-${i + 1}`;
      members.push(member);
      if (!had)
        ops.push({
          op: "setElementProperty",
          args: {
            elementId: id,
            path: "itemName",
            value: { type: "text", value: member },
          },
        });
      ops.push({
        op: "setElementProperty",
        args: {
          elementId: id,
          path: "elementVisible",
          value: { type: "bool", value: i === 0 },
        },
      });
    }
    const next: DocumentPolicy = {
      ...current,
      alternates: {
        ...(current.alternates ?? {}),
        [field]: { name: field, kind: "alternates", members },
      },
      order: [...(current.order ?? []).filter((n) => n !== field), field],
    };
    ops.push({
      op: "setDocumentMetadata",
      args: { key: KEY, value: envelope(next) },
    });
    const reply = await client.mutate({
      op: "batch",
      args: { ops, label: strings.t(STEP.templateField) },
    } as never);
    setMessage(
      reply.kind === "mutationFailed" ? refusalText(reply.payload.error) : null,
    );
  };
  return (
    <section
      data-template-alternates-maker
      style={{ display: "grid", gap: space[2] }}
    >
      <h3 className="pg-panel-heading">{strings.t(PANEL.alternates)}</h3>
      <label
        style={{
          display: "grid",
          gap: space[1],
          fontSize: "var(--dock-text-2)",
        }}
      >
        <span className="pg-field-name">{strings.t(PANEL.alternatesName)}</span>
        <FieldInput
          value={name}
          data-template-alternates-name
          onChange={(e) => setName(e.currentTarget.value)}
        />
      </label>
      <button
        type="button"
        data-template-make-alternates
        onClick={() => asAuthor(() => void make())}
      >
        {strings.t(PANEL.makeAlternates)}
      </button>
      <StatusLine tone="error" attr="data-template-alternates-problem">
        {message}
      </StatusLine>
    </section>
  );
}

/** Removes an alternates field; its members stay as they are. */
function RemoveAlternates({
  field,
  version,
}: {
  field: string;
  version: unknown;
}): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const raw = useLabel("doc", version);
  const remove = async () => {
    const current = parse<DocumentPolicy>(raw) ?? {};
    const alternates = { ...(current.alternates ?? {}) };
    delete alternates[field];
    await client.mutate({
      op: "setDocumentMetadata",
      args: {
        key: KEY,
        value: envelope({
          ...current,
          alternates,
          order: (current.order ?? []).filter((n) => n !== field),
        }),
      },
    });
  };
  return (
    <button
      type="button"
      data-template-remove-alternates={field}
      onClick={() => void remove()}
    >
      {strings.t(PANEL.removeAlternates)}
    </button>
  );
}

/** What is wrong with the template before anyone fills it (plan F3). */
function Problems(): ReactElement | null {
  const strings = useStrings();
  const findings = useCollection<TemplateFinding>("templateFindings");
  if (findings === null) return null;
  return (
    <section data-template-problems style={{ display: "grid", gap: space[1] }}>
      <h3 className="pg-panel-heading">{strings.t(PREFLIGHT.heading)}</h3>
      {findings.length === 0 ? (
        <div
          style={{
            color: "var(--pg-muted-fg)",
            fontSize: "var(--dock-text-2)",
          }}
        >
          {strings.t(PREFLIGHT.none)}
        </div>
      ) : (
        <ul
          style={{
            margin: 0,
            paddingLeft: space[3],
            fontSize: "var(--dock-text-2)",
          }}
        >
          {findings.map((f, i) => (
            <li
              key={`${f.code}:${f.item ?? ""}:${i}`}
              data-template-problem-code={f.code}
              style={{
                color:
                  f.severity === "error"
                    ? "var(--status-error, #d92d20)"
                    : "var(--status-warn, #b54708)",
              }}
            >
              {findingText(strings, f)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A customer preview in progress: what Back returns to. */
interface Preview {
  px: number;
  role: Role;
  selection: readonly ElementId[];
  /** The document's undo steps, evicted ones counted, when it began. */
  steps: number;
}

/** The field's text now, where the field is the selected item. */
function sampleOf(
  rows: readonly TemplateFieldSummary[],
  id: ElementId | null,
): string | null {
  if (!id) return null;
  const row = rows.find(
    (r) =>
      r.elementId?.kind === id.kind &&
      JSON.stringify(r.elementId.id) === JSON.stringify(id.id),
  );
  return row?.value?.kind === "text" ? row.value.text : null;
}

/** A group of choices. A fieldset is as wide as its longest line unless it
 *  is told that it may be narrower. */
const fieldset: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  minWidth: 0,
  margin: 0,
  padding: 0,
  border: 0,
};

/** The Template panel. */
export function TemplatePanel(): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const role = useSessionRole();
  const setRole = useSetSessionRole();
  const rows = useCollection<TemplateFieldSummary>("templateFields") ?? [];
  const { elementSelection, setElementSelection } = useSelection();
  const model = useObjectModel();
  const [kinds, setKinds] = useState<readonly TemplateFieldKindInfo[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [previewPx, setPreviewPx] = useState(PREVIEW_WIDTHS[0]![0]);
  const [preview, setPreview] = useState<Preview | null>(null);
  // The brief's 14.02: the customer's view on a copy in a second engine.
  const [customer, setCustomer] = useState(false);
  const objects = model?.objects as
    | { templateFieldKinds?(): Promise<readonly TemplateFieldKindInfo[]> }
    | undefined;
  useEffect(() => {
    let live = true;
    void objects?.templateFieldKinds?.().then((k) => {
      if (live) setKinds(k);
    });
    return () => {
      live = false;
    };
  }, [objects]);

  // A write asked for outside the author role waits here until the session
  // holds the role. The role provider hands it to the engine in the same
  // commit, after this effect (an ancestor's effects run later), so the
  // write goes on the next task, behind the policy.
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (role !== "author" || !pending.current) return;
    const write = pending.current;
    pending.current = null;
    setTimeout(write, 0);
  }, [role]);
  const asAuthor: AsAuthor = (write) => {
    if (role === "author") return write();
    if (!setRole) return;
    pending.current = write;
    setRole("author");
  };

  const steps = async () => {
    const log = await client.undoLog(0);
    return log.evicted + log.undoLen;
  };
  const startPreview = async () => {
    if (!setRole) return;
    setPreview({
      px: previewPx,
      role,
      selection: elementSelection,
      steps: await steps(),
    });
    setRole("filler");
  };
  const endPreview = async () => {
    const origin = preview;
    if (!origin) return;
    // What the customer did in the preview is undone, newest first.
    for (let left = (await steps()) - origin.steps; left > 0; left--) {
      const reply = await client.undo();
      if (reply.kind !== "undoApplied") break;
    }
    setRole?.(origin.role);
    setPreview(null);
    const ids = await client.setElementSelection(
      [...origin.selection],
      "replace",
    );
    setElementSelection(ids);
  };

  const selected = elementSelection.length === 1 ? elementSelection[0]! : null;
  const address = selected && model ? model.addressOf(selected) : null;
  const policy = parse<ItemPolicy>(useLabel(address, rows));
  const suggested = useSuggestedName(selected, address, rows);
  // A write needs the author role; the editor takes it up with the write.
  const writes = role === "author" || (role === "editor" && setRole !== null);

  if (customer) {
    return (
      <div
        data-template-panel
        style={{ display: "grid", gap: space[3], padding: space[3] }}
      >
        <CustomerPreview onExit={() => setCustomer(false)} />
      </div>
    );
  }

  if (preview) {
    return (
      <div
        data-template-panel
        style={{ display: "grid", gap: space[3], padding: space[3] }}
      >
        <section
          data-template-preview={preview.px}
          style={{ display: "grid", gap: space[2] }}
        >
          <div style={{ fontSize: "var(--dock-text-2)" }}>
            {strings.t(PANEL.previewing, { px: preview.px })}
          </div>
          <div>
            <button
              type="button"
              data-template-preview-back
              onClick={() => void endPreview()}
            >
              {strings.t(PANEL.previewBack)}
            </button>
          </div>
          <div
            data-template-preview-frame
            style={{
              width: preview.px,
              maxWidth: "100%",
              overflow: "auto",
              border: "1px solid var(--pg-border)",
              borderRadius: "var(--radius-md)",
            }}
          >
            <EditorWidthOverride px={preview.px}>
              <TemplateFormPanel />
            </EditorWidthOverride>
          </div>
        </section>
      </div>
    );
  }

  const heading = !selected
    ? PANEL.selectedItem
    : policy?.field
      ? PANEL.field
      : kindFor(selected) === "text"
        ? PANEL.makeTextEditable
        : kindFor(selected) === "image"
          ? PANEL.addPictureField
          : PANEL.selectedItem;

  return (
    <AsAuthorContext.Provider value={asAuthor}>
      <div
        data-template-panel
        style={{ display: "grid", gap: space[3], padding: space[3] }}
      >
        <RoleBar role={role} />
        <section style={{ display: "grid", gap: space[1] }}>
          <h3 className="pg-panel-heading">{strings.t(PANEL.fields)}</h3>
          {rows.length === 0 ? (
            <div
              data-template-fields-empty
              style={{
                color: "var(--pg-muted-fg)",
                fontSize: "var(--dock-text-2)",
              }}
            >
              {strings.t(PANEL.noFields)}
            </div>
          ) : (
            <ul
              style={{
                margin: 0,
                paddingLeft: space[3],
                fontSize: "var(--dock-text-2)",
              }}
            >
              {rows.map((r) => (
                <li key={r.field.name} data-template-field-row={r.field.name}>
                  {r.field.label ?? r.field.name}{" "}
                  <span style={{ color: "var(--pg-muted-fg)" }}>
                    {r.field.kind === "alternates"
                      ? `${strings.t(PANEL.kindAlternates)}: ${(r.field.members ?? []).join(" | ")}`
                      : (r.field.module?.kind ?? r.field.kind)}
                  </span>
                  {role === "author" && r.field.kind === "alternates" ? (
                    <>
                      {" "}
                      <RemoveAlternates field={r.field.name} version={rows} />
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
        {writes ? (
          <section style={{ display: "grid", gap: space[2] }}>
            <h3 data-template-item-heading className="pg-panel-heading">
              {strings.t(heading)}
            </h3>
            {selected ? (
              <NamedAs name={strings.t(PANEL.field)}>
                <FieldEditor
                  key={`${selected.kind}:${selected.id}:${policy ? "f" : "n"}`}
                  id={selected}
                  policy={policy}
                  kinds={kinds}
                  sample={sampleOf(rows, selected)}
                  suggested={suggested}
                  onDone={setMessage}
                />
              </NamedAs>
            ) : elementSelection.length > 1 ? (
              <AlternatesMaker ids={elementSelection} version={rows} />
            ) : (
              <div
                style={{
                  color: "var(--pg-muted-fg)",
                  fontSize: "var(--dock-text-2)",
                }}
              >
                {strings.t(PANEL.selectOne)}
                <br />
                {strings.t(PANEL.alternatesHint)}
              </div>
            )}
            <StatusLine tone="error" attr="data-template-problem">
              {message}
            </StatusLine>
          </section>
        ) : null}
        {writes && rows.length > 0 ? (
          <section
            data-template-preview-start
            style={{ display: "grid", gap: space[1] }}
          >
            <h3 className="pg-panel-heading">
              {strings.t(PANEL.previewHeading)}
            </h3>
            <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
              <FieldSelect
                data-template-preview-width
                aria-label={strings.t(PANEL.previewWidth)}
                value={previewPx}
                onChange={(e) => setPreviewPx(Number(e.currentTarget.value))}
              >
                {PREVIEW_WIDTHS.map(([px, title]) => (
                  <option key={px} value={px}>
                    {strings.t(title, { px })}
                  </option>
                ))}
              </FieldSelect>
              <button
                type="button"
                data-template-role="preview"
                onClick={() => void startPreview()}
              >
                {strings.t(PANEL.preview)}
              </button>
              <button
                type="button"
                data-template-customer-preview
                title={strings.t(PREVIEW.startTitle)}
                onClick={() => setCustomer(true)}
              >
                {strings.t(PREVIEW.start)}
              </button>
            </div>
          </section>
        ) : null}
        {writes ? <Problems /> : null}
        {writes ? <PageGrant version={rows} /> : null}
        {writes ? <DocumentDefaults version={rows} /> : null}
      </div>
    </AsAuthorContext.Provider>
  );
}
