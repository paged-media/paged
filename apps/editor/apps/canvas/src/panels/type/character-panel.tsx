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

import { useEffect, useState } from "react";
import {
  CatalogRegistryProvider,
  CompositionRenderer,
  DEFAULT_FONT_FAMILY,
  ObjectFieldFrame,
  useCollection,
  useObjectBinding,
  useOptionalCanvasClient,
} from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";
import type { FontSummary, Value } from "@paged-media/client";

import { appCatalogRegistry } from "../catalog-registry";
import { characterComposition } from "./character.composition";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.characterPanel", {
  otfFeature: "OpenType feature {tag}",
  family: "Family",
});

// W2.4 — UI chip label → the OpenType feature tag it toggles in the
// `characterOtfFeatures` string. Standard 4-char OT feature tags:
//   Liga = standard ligatures, Frac = fractions, Ordn = ordinals,
//   OldS = oldstyle figures (`onum`).
const OPENTYPE_CHIPS: ReadonlyArray<{ label: string; tag: string }> = [
  { label: "Liga", tag: "liga" },
  { label: "Frac", tag: "frac" },
  { label: "Ordn", tag: "ordn" },
  { label: "OldS", tag: "onum" },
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
        <div className="pg-label mb-2">Opentype</div>
        <div className="flex gap-[6px]">
          {OPENTYPE_CHIPS.map(({ label, tag }) => {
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
                className="h-[26px] rounded-[6px] border px-[9px] text-[11px]"
                style={{
                  fontFamily: "var(--font-mono)",
                  borderColor: on
                    ? "var(--pg-accent)"
                    : "var(--pg-control-border)",
                  background: on ? "var(--pg-accent)" : "var(--background)",
                  color: on ? "var(--pg-accent-fg)" : "var(--pg-muted-fg)",
                  opacity: disabled ? 0.55 : 1,
                }}
                onClick={() => commit(tag)}
              >
                {label}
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

export function CharacterPanel() {
  const strings = useStrings();
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="p-3 flex flex-col gap-[9px]" data-character-panel="ready">
        <FamilySelect />
        <CompositionRenderer composition={characterComposition(strings)} />
        <OpenTypeChips />
      </div>
    </CatalogRegistryProvider>
  );
}
