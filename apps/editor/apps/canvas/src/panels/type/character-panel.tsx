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

// SDK Phase 3 / gallery pixel-parity — Character panel.
//
// Wraps the catalog's CompositionRenderer (every bound field renders
// from `character.composition.ts`) plus two bespoke surfaces the
// declarative catalog can't express:
//
//   • Family — a live select over the `fonts` document collection.
//     The collection rows key on `family` (a string), not the
//     `{selfId,name}` shape the catalog CollectionSelect leaf
//     expects, and the wire value is `Value::Text(family)`; so the
//     select is hand-wired here, committing `characterFontFamily`
//     (W2.1, 2026-06-06).
//   • OpenType — the deep1 card's OPENTYPE chip row. W2.4
//     (2026-06-07): each chip now WRITES the run's
//     `characterOtfFeatures` — an opaque space-separated tag string
//     owned by the mutate API. A chip toggles the presence of its tag
//     (e.g. Frac ⇒ `frac`) in that string, preserving any other tags.
//
// ADR 023 phase C/D — THE VALUE AXIS. This panel is REWIRED, not
// rewritten, and the rewiring is not in this file: `useBindings`
// resolves every `selectionProperty` through the binding-provider seam
// now, so the composition fields retarget with ZERO change here. What
// IS here is the two BESPOKE surfaces reading the seam's verdict, since
// they render their own chrome rather than a catalog leaf:
//
//   · a claim of `absent` is NOT `mixed`. A provider that owns the
//     selection and has no such property is answering, and painting the
//     em-dash "mixed" face over that answer says the values disagree
//     when in truth there is nothing to disagree about;
//   · a claim the provider will not take WRITES for is read-only, which
//     the missing `onCommit` already produces.
//
// There is not one `if (pluginId === …)` in this panel and there must
// never be. It does not learn who answered — `data-binding-source` is a
// DOM hook for tests and diagnostics, nothing reads it as control flow.
//
// ADR 323 — every field is an object-model field. The 16 composition
// fields are migrated `PropertyField`s (character.composition.ts); the two
// bespoke surfaces keep their widgets (a family select over the `fonts`
// collection; chips that toggle one tag inside the `characterOtfFeatures`
// string) but read/write through `host.objects` (`useObjectBinding`)
// inside an `ObjectFieldFrame` ("Bind to data…" + badges). The ADR 023
// provider claim still answers first, inside `useObjectProperty`.

import { useEffect, useRef, useState, type RefObject } from "react";
import {
  CatalogRegistryProvider,
  CompositionRenderer,
  DEFAULT_FONT_FAMILY,
  ObjectFieldFrame,
  canvasFocusTarget,
  useCanvasClient,
  useCollection,
  useContentSelection,
  useEditorRoot,
  useObjectBinding,
  useOptionalCanvasClient,
  useSelection,
} from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";
import type { ElementId, FontSummary, Value } from "@paged-media/client";

import { appCatalogRegistry } from "../catalog-registry";
import { characterComposition } from "./character.composition";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.characterPanel", {
  otfFeature: "OpenType feature {tag}",
  family: "Family",
  openType: "OpenType features",
  ligatures: "Ligatures",
  fractions: "Fractions",
  ordinals: "Ordinals",
  oldstyle: "Oldstyle figures",
  frameText: "The frame is selected, not its text.",
  editText: "Edit text",
  selectFrameText: "Select text in frame",
});

// W2.4 — UI chip label → the OpenType feature tag it toggles in the
// `characterOtfFeatures` string. Standard 4-char OT feature tags:
//   Liga = standard ligatures, Frac = fractions, Ordn = ordinals,
//   OldS = oldstyle figures (`onum`). Each chip names its feature beside
// an example of what it sets (Direct Layout 17.02); `label` stays the
// chip's key.
const OPENTYPE_CHIPS: ReadonlyArray<{
  label: string;
  tag: string;
  name: keyof typeof M;
  example: string;
}> = [
  { label: "Liga", tag: "liga", name: "ligatures", example: "fi fl" },
  { label: "Frac", tag: "frac", name: "fractions", example: "1/2 → ½" },
  { label: "Ordn", tag: "ordn", name: "ordinals", example: "1st → 1ˢᵗ" },
  { label: "OldS", tag: "onum", name: "oldstyle", example: "2026" },
];

const OTF_BINDING = {
  otf: { scope: "content" as const, path: "characterOtfFeatures" },
};

/** Parse the opaque space-separated tag string into a tag set. */
function parseTags(v: Value | null): Set<string> {
  if (!v || v.type !== "text") return new Set();
  const s = (v.value as string) ?? "";
  return new Set(s.split(/\s+/).filter(Boolean));
}

/** OpenType feature chips — each toggles its tag in the run's
 *  `characterOtfFeatures` string, preserving the other tags (W2.4). */
function OpenTypeChips() {
  const strings = useStrings();
  const otf = useObjectBinding(OTF_BINDING.otf);
  const active = parseTags(otf.value);
  const disabled = otf.onCommit == null;
  const absent = otf.bindingState === "absent";
  const commit = (tag: string) => {
    if (disabled) return;
    const next = new Set(active);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    // Stable order: emit in the chip-row order so round-trips read
    // deterministically.
    const ordered = OPENTYPE_CHIPS.map((c) => c.tag).filter((t) => next.has(t));
    // Preserve any tags the chip row doesn't surface (forward-compat).
    for (const t of next) if (!ordered.includes(t)) ordered.push(t);
    otf.onCommit?.({ type: "text", value: ordered.join(" ") } as Value);
  };
  return (
    <ObjectFieldFrame
      field={otf}
      className="relative -mx-3 border-t border-input px-3 pt-2"
      data-opentype-seam=""
      data-seam={absent ? "true" : undefined}
    >
      <div style={{ opacity: absent ? 0.55 : 1 }}>
        <div className="pg-label mb-2">{strings.t(M.openType)}</div>
        <div className="flex flex-wrap gap-[6px]">
          {OPENTYPE_CHIPS.map(({ label, tag, name, example }) => {
            const on = active.has(tag);
            return (
              <button
                key={tag}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                data-opentype-chip={label}
                data-otf-tag={tag}
                data-active={on ? "" : undefined}
                title={strings.t(M.otfFeature, { tag })}
                className="flex h-[26px] items-center gap-[6px] rounded-[6px] border px-[9px] text-[11px]"
                style={{
                  borderColor: on
                    ? "var(--pg-accent)"
                    : "var(--pg-control-border)",
                  background: on ? "var(--pg-accent)" : "var(--background)",
                  color: on ? "var(--pg-accent-fg)" : "var(--pg-muted-fg)",
                  opacity: disabled ? 0.55 : 1,
                }}
                onClick={() => commit(tag)}
              >
                <span>{strings.t(M[name])}</span>
                <span
                  aria-hidden="true"
                  style={{ fontFamily: "var(--font-mono)", opacity: 0.8 }}
                >
                  {example}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </ObjectFieldFrame>
  );
}

const FAMILY_BINDING = {
  family: { scope: "content" as const, path: "characterFontFamily" },
  characterStyle: { scope: "content" as const, path: "appliedCharacterStyle" },
  paragraphStyle: { scope: "content" as const, path: "appliedParagraphStyle" },
};

const NO_PARAGRAPH_STYLE = "ParagraphStyle/$ID/[No paragraph style]";

interface StyleRow {
  selfId: string;
  basedOn: string | null;
}

/**
 * PN-20 (UX F-37): the family that APPLIES to text with no family of its
 * own. The engine reads a run's own override (`""` when there is none),
 * so the panel walks the cascade InDesign resolves: the applied character
 * style, the paragraph style and what it is based on, [No paragraph
 * style], and last the editor's default face, which is what the text is
 * set in when no style names a font. `null` while unresolved or when the
 * run's own value is mixed or set.
 */
function useInheritedFamily(
  own: string | null,
  characterStyle: string | null,
  paragraphStyle: string | null,
): string | null {
  const client = useOptionalCanvasClient();
  const paragraphStyles = useCollection<StyleRow>("paragraphStyles");
  const characterStyles = useCollection<StyleRow>("characterStyles");
  const [resolved, setResolved] = useState<{
    key: string;
    family: string;
  } | null>(null);
  const wanted = own === "";
  const key = `${characterStyle ?? ""}|${paragraphStyle ?? ""}`;
  useEffect(() => {
    if (!wanted || !client) return;
    let cancelled = false;
    const chain = (
      rows: StyleRow[] | null,
      family: "character" | "paragraph",
      start: string | null,
    ): string[] => {
      const out: string[] = [];
      let at = start;
      while (at && !out.includes(at)) {
        out.push(`style:${family}/${at}`);
        at = rows?.find((r) => r.selfId === at)?.basedOn ?? null;
      }
      return out;
    };
    const addresses = [
      ...chain(characterStyles, "character", characterStyle || null),
      ...chain(paragraphStyles, "paragraph", paragraphStyle || null),
      `style:paragraph/${NO_PARAGRAPH_STYLE}`,
    ];
    void (async () => {
      let family = DEFAULT_FONT_FAMILY;
      for (const address of addresses) {
        const reply = (await client
          .send({
            kind: "requestGet",
            payload: { address, path: "characterFontFamily" },
          })
          .catch(() => null)) as {
          kind: string;
          payload?: { value?: Value | null };
        } | null;
        const v = reply?.kind === "propertyValue" ? reply.payload?.value : null;
        const name = unwrapText(v ?? null);
        if (name) {
          family = name;
          break;
        }
      }
      if (!cancelled) setResolved({ key, family });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    wanted,
    client,
    key,
    characterStyle,
    paragraphStyle,
    characterStyles,
    paragraphStyles,
  ]);
  return wanted && resolved?.key === key ? resolved.family : null;
}

function unwrapText(v: Value | null): string | null {
  if (!v || v.type !== "text") return null;
  return (v.value as string) ?? "";
}

/** Live font-family select over the `fonts` collection (bespoke —
 *  the catalog CollectionSelect leaf can't read the `family`-keyed
 *  row shape, and the wire value is the family name string). */
function FamilySelect() {
  const strings = useStrings();
  const fonts = useCollection<FontSummary>("fonts");
  const family = useObjectBinding(FAMILY_BINDING.family);
  const characterStyle = useObjectBinding(FAMILY_BINDING.characterStyle);
  const paragraphStyle = useObjectBinding(FAMILY_BINDING.paragraphStyle);
  const own = unwrapText(family.value);
  // A run with no family of its own shows the one it inherits, softened
  // (choosing it writes the override, as in InDesign).
  const inherited = useInheritedFamily(
    own,
    unwrapText(characterStyle.value),
    unwrapText(paragraphStyle.value),
  );
  const current = own === "" ? inherited : own;
  const resolved = current !== null && current !== "";
  const families = fonts ?? [];
  const known = families.some((f) => f.family === current);
  // ADR 023 — an owned-but-inapplicable path is a SEAM, not a mixed
  // value. The em-dash stays (there is still nothing to show) but the
  // `data-mixed` claim does not.
  const absent = family.bindingState === "absent";
  return (
    <ObjectFieldFrame
      field={family}
      className="relative mb-px"
      data-character-family=""
    >
      <div
        className="text-[11.5px] mb-[5px]"
        style={{ color: "var(--pg-muted-fg)" }}
      >
        {strings.t(M.family)}
      </div>
      <KitSelect
        aria-label={strings.t(M.family)}
        value={resolved ? current : "__mixed__"}
        soft={!resolved || own === ""}
        data-inherited={own === "" && resolved ? "" : undefined}
        disabled={family.onCommit == null}
        data-seam={absent ? "true" : undefined}
        data-mixed={resolved || absent ? undefined : ""}
        onChange={(e) => {
          if (e.target.value === "__mixed__") return;
          family.onCommit?.({ type: "text", value: e.target.value } as Value);
        }}
      >
        {!resolved && (
          <option value="__mixed__" disabled>
            —
          </option>
        )}
        {families.map((f) => (
          <option key={f.family} value={f.family}>
            {f.family}
          </option>
        ))}
        {/* Keep the current family visible even if it isn't in the
            in-use list (e.g. a style default not on any run). */}
        {resolved && !known ? <option value={current}>{current}</option> : null}
      </KitSelect>
    </ObjectFieldFrame>
  );
}

/** The caret's text input, when a caret is live: where focus goes back
 *  to after a choice. Null otherwise (focus then stays where it is). */
function textFocusTarget(root: HTMLElement | null): HTMLElement | null {
  const target = canvasFocusTarget(root);
  return target?.getAttribute("data-canvas-surface") === "text" ? target : null;
}

/** Focus the caret's text input, waiting up to a few frames for the caret
 *  a just-set selection brings. */
function focusText(root: HTMLElement | null, tries = 8): void {
  const target = textFocusTarget(root);
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  if (tries > 0) setTimeout(() => focusText(root, tries - 1), 16);
}

/** Direct Layout 17.02 — after a choice the text has the focus again, so
 *  typing goes on where it was: a chosen option, a pointer click on a
 *  switch, segment or chip, or a value committed with Enter (one the
 *  field refuses keeps the focus, with its reason). A keyboard toggle
 *  leaves focus on the control. */
function useFocusBackToText(): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);
  const root = useEditorRoot();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const back = () => {
      if (textFocusTarget(root)) focusText(root, 0);
    };
    const onChange = (e: Event) => {
      if (e.target instanceof HTMLSelectElement) setTimeout(back, 0);
    };
    const onClick = (e: MouseEvent) => {
      const button = (e.target as Element | null)?.closest("button");
      if (button && e.detail > 0 && !button.hasAttribute("data-frame-text"))
        setTimeout(back, 0);
    };
    const onKey = (e: KeyboardEvent) => {
      const input = e.target;
      if (e.key !== "Enter" || !(input instanceof HTMLInputElement)) return;
      setTimeout(() => {
        if (
          document.activeElement !== input &&
          input.getAttribute("aria-invalid") !== "true"
        )
          back();
      }, 0);
    };
    el.addEventListener("change", onChange);
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("change", onChange);
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKey);
    };
  }, [root]);
  return ref;
}

/** Direct Layout 17.02 — a text frame selected, not its text: the way
 *  into the text, in place of fields with nothing to set. Edit text puts
 *  a caret where the frame's text starts; Select text in frame selects
 *  the text the frame shows (its lines, in caret units). An empty frame
 *  later in a thread takes the caret where the story's text ends. */
function FrameTextActions(props: { frame: ElementId }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const root = useEditorRoot();
  const { setContentSelection } = useContentSelection();
  const { elementGeometry } = useSelection();
  const frameId = String(props.frame.id);
  const story = elementGeometry.find(
    (g) => g.id.kind === "textFrame" && String(g.id.id) === frameId,
  )?.storyId;
  const go = async (whole: boolean) => {
    if (!story) return;
    const [report, chain] = await Promise.all([
      client.lineEvidence({ story }).catch(() => null),
      client.frameChain(story).catch(() => []),
    ]);
    const lines = report?.lines ?? [];
    const own = lines.filter((l) => l.frameId === frameId);
    const end = lines.reduce((n, l) => Math.max(n, l.caretEnd), 0);
    const first = chain[0]?.frameId === frameId || chain.length === 0;
    const start = own.length
      ? Math.min(...own.map((l) => l.caretStart))
      : first
        ? 0
        : end;
    const last = own.length ? Math.max(...own.map((l) => l.caretEnd)) : start;
    setContentSelection({ storyId: story, start, end: whole ? last : start });
    focusText(root);
  };
  return (
    <div className="flex flex-col gap-2" data-character-frame-level="">
      <p className="pg-ui-xs text-muted-foreground">{strings.t(M.frameText)}</p>
      <div className="flex gap-2">
        <button
          type="button"
          data-frame-text="edit"
          disabled={!story}
          className="pg-ui-xs rounded border border-input px-2 py-1"
          onClick={() => void go(false)}
        >
          {strings.t(M.editText)}
        </button>
        <button
          type="button"
          data-frame-text="select"
          disabled={!story}
          className="pg-ui-xs rounded border border-input px-2 py-1"
          onClick={() => void go(true)}
        >
          {strings.t(M.selectFrameText)}
        </button>
      </div>
    </div>
  );
}

/** The Character section (Direct Layout 17.02): family, face, size,
 *  leading, tracking and colour first; every field says whether its value
 *  is the text's own, inherited from a style, automatic or mixed (the
 *  provenance of `characterComposition`); OpenType features by name with
 *  an example; focus back to the text after a choice. With a text frame
 *  selected and no text, the ways into the text replace the fields. The
 *  Character panel and the Properties inspector's Character section render
 *  this one section (inside a catalog registry). */
export function CharacterSection() {
  const strings = useStrings();
  const ref = useFocusBackToText();
  const { contentSelection } = useContentSelection();
  const { elementSelection } = useSelection();
  const frame =
    !contentSelection &&
    elementSelection.length === 1 &&
    elementSelection[0]!.kind === "textFrame"
      ? elementSelection[0]!
      : null;
  return (
    <div
      ref={ref}
      className="flex flex-col gap-[9px]"
      data-character-section=""
    >
      {frame ? <FrameTextActions frame={frame} /> : null}
      {/* Kept mounted (their values stay read); out of sight and out of
          the tab order while the frame, not its text, is selected. */}
      <div className="flex flex-col gap-[9px]" hidden={frame !== null}>
        <FamilySelect />
        <CompositionRenderer composition={characterComposition(strings)} />
        <OpenTypeChips />
      </div>
    </div>
  );
}

export function CharacterPanel() {
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="p-3" data-character-panel="ready">
        <CharacterSection />
      </div>
    </CatalogRegistryProvider>
  );
}
