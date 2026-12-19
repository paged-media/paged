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

// Cockpit — the Properties tab: the kit's CONTEXT INSPECTOR
// (inspectors.jsx — swaps Text / Image / Frame / Page by what's
// selected). Routing layer over the existing engine-backed
// compositions; no new bindings, no new wire:
//
//   - Content selection (caret/range)  ⇒ Text: Character + Paragraph.
//   - Element(s) whose geometry hosts a placed image ⇒ Image:
//     Object Transform + Frame fitting + Stroke.
//   - Other element(s) ⇒ Frame: Object Transform + Stroke (+ the
//     text-frame compositions ride the content selection). Titled
//     "Group" for groups, "Objects" for groups and frames together.
//   - Nothing selected ⇒ the panel-rail steer (`inspectorContext`)
//     picks the Page summary or a per-kind guidance hint.
//
// The AI Assistant lives in its own panel (ADR 221); this one links to it.
//
// Track FI2 (editor ADR 1217, the UX strategy's §5.3–5.5): a search field
// finds a property by its label, a synonym or a plugin row's text and
// opens the section that holds it; the sections are grouped Frame /
// Content / Text, common ones open and advanced ones collapsed, as the user
// left them per kind; a multi-selection says what it holds ("3 objects · 2
// text frames, 1 image"), and a section that applies to part of it says so
// ("Applies to 2 of 3") and edits that part only (D-16).

import { Suspense, useState } from "react";
import {
  CatalogRegistryProvider,
  CockpitBtn,
  CockpitPanelHeader,
  lazyPart,
  openAssistant,
  PanelHost,
  useContentSelection,
  useEditorScope,
  useOptionalCockpitState,
  useOptionalThreading,
  useSelection,
  useSelectionMetadataOwner,
  useSelectionObjectType,
} from "@paged-media/shell";
import { appCatalogRegistry } from "../catalog-registry";
import { CharacterSection } from "../type/character-panel";
import { objectTransformComposition } from "../geometry/object-transform.composition";
import { ParagraphSection } from "../type/paragraph-panel";
import { StrokeBody } from "../appearance/stroke-body";
import {
  OutputSection,
  PathsSection,
  useOutputBadges,
} from "../output/output-section";
import { AnchorPointsSection } from "./anchor-points-section";
import {
  ShapeSuggestionsSection,
  useShapeFacts,
  useShapeSuggestions,
} from "./shape-suggestions-section";
import { useStrings } from "@paged-media/strings";
import { M } from "./properties-messages";
import {
  type InspectorKind,
  SHAPE_KINDS,
  groupIdOf,
  humanizeType,
  useGroupMemberCount,
} from "./properties-routing";
import { InspectorSections, type SectionDef } from "./properties-sections";
import { SelectionScope } from "./properties-scope";
import { PageSummary } from "./properties-page-summary";
import { PictureSection } from "./picture-section";

// A picture's source facts (Direct Layout 11.22) load the first time a
// picture is selected: no first-paint surface shows them.
const SourceFactsSection = lazyPart(() =>
  import("./source-facts-section").then((m) => ({
    default: m.SourceFactsSection,
  })),
);

export function PropertiesPanel() {
  const scope = useEditorScope();
  const strings = useStrings();
  const {
    elementSelection,
    elementGeometry,
    pathEditMode,
    pathEditSession,
    selectedAnchors,
  } = useSelection();
  const { contentSelection } = useContentSelection();
  const cockpit = useOptionalCockpitState();
  // Plugin-owned content: SELECTING a classified object (webFrame,
  // sheetFrame, wordDocument, …) now surfaces the owning bundle in the
  // inspector — previously object types were consulted only on
  // double-click (the edit-context entry chain).
  const owned = useSelectionObjectType();
  // Artwork a plugin made or annotated without an object type of its own
  // (paged.draw's repeats, blends, styled paths): that plugin's surface,
  // inline — the "Draw settings" panel used to be a separate tab only.
  const metadataOwner = useSelectionMetadataOwner();

  const hasElement = elementSelection.length > 0;
  const hasContent = !!contentSelection;
  const hasImage =
    hasElement &&
    elementGeometry.some(
      (g) => (g as { hasImage?: boolean }).hasImage === true,
    );

  // D1 — the frame whose overset state the chip reports. A text caret
  // means the content selection's frame; a frame selection means that
  // frame. Null when neither, which is why the chip renders only when
  // it has something real to say rather than showing a dash.
  const threading = useOptionalThreading();
  // `ElementId.id` is a union — a StoryRange carries a struct, not a
  // string — and narrowing on `kind` does not narrow it, so the string
  // check is the narrowing.
  const oversetFrameId = (() => {
    const hit = elementGeometry.find((g) => g.id.kind === "textFrame");
    return typeof hit?.id.id === "string" ? hit.id.id : null;
  })();

  // Live selection wins; the panel-rail steer covers the empty case —
  // and one more. The rail's Image button pressed with a frame selected
  // used to change nothing at all (the selection won, so the click had
  // no visible effect). It now opens the Image inspector for THAT
  // selection, which says plainly when the frame holds no image. The
  // steer is pinned to the selection it was pressed on, so picking
  // something else falls back to what that is.
  const steer = cockpit?.inspectorContext ?? null;
  const selectionKey = JSON.stringify(elementSelection);
  // The selection a steer was pressed on, kept in state and moved during
  // render when the steer changes (React's pattern for state that follows
  // a prop; a ref written during render keeps the component uncompiled).
  const [steerAt, setSteerAt] = useState({ steer, key: selectionKey });
  if (steerAt.steer !== steer) setSteerAt({ steer, key: selectionKey });
  const pinnedKey = steerAt.steer === steer ? steerAt.key : selectionKey;
  const imageSteer = steer === "image" && pinnedKey === selectionKey;
  // Anchors selected inside the path being edited: the points, not the
  // frame (the UX strategy's §7.1; paged.draw ADR 370).
  const pointsSelected =
    pathEditMode && pathEditSession !== null && selectedAnchors.length > 0;
  const kind: InspectorKind = pointsSelected
    ? "points"
    : hasContent
      ? "text"
      : hasImage
        ? "image"
        : hasElement
          ? imageSteer
            ? "image"
            : "frame"
          : (steer ?? "none");

  // A group is not a frame: InDesign names it "Group". A selection of
  // groups and frames together is named for both.
  const groups = elementSelection.filter((id) => id.kind === "group").length;
  const frames = elementSelection.length - groups;
  const noun =
    groups === 0
      ? strings.t(M.frame)
      : frames === 0
        ? strings.t(M.group)
        : strings.t(M.objects);
  const loneGroup =
    groups === 1 && frames === 0 ? groupIdOf(elementSelection[0]) : null;
  const members = useGroupMemberCount(loneGroup, elementGeometry);

  const ownedTitle =
    kind === "frame" && owned ? humanizeType(owned.objectType.type) : null;
  const title =
    ownedTitle ??
    (kind === "text"
      ? strings.t(M.text)
      : kind === "image"
        ? strings.t(M.image)
        : kind === "frame"
          ? noun
          : kind === "page"
            ? strings.t(M.page)
            : kind === "points"
              ? strings.t(M.points)
              : strings.t(M.properties));

  // The gallery's selection sub-header — "Text · 1 frame", "Group · 2
  // objects" (a lone group counts what is in it).
  const counted = loneGroup
    ? members === null
      ? null
      : strings.t(M.objectCount, { count: members })
    : [
        groups > 0 ? strings.t(M.groupCount, { count: groups }) : null,
        frames > 0 ? strings.t(M.frameCount, { count: frames }) : null,
      ]
        .filter(Boolean)
        .join(", ");
  const selectionLabel =
    kind === "points"
      ? null
      : kind === "text"
        ? strings.t(M.textSelection)
        : hasElement
          ? [kind === "image" ? strings.t(M.image) : noun, counted]
              .filter(Boolean)
              .join(" · ")
          : null;

  // paged.draw ADR 370 — the one selected path the Shape suggestions read.
  const shapeTarget =
    kind === "frame" &&
    elementSelection.length === 1 &&
    SHAPE_KINDS.has(elementSelection[0].kind)
      ? elementSelection[0]
      : null;
  const shapeFacts = useShapeFacts(shapeTarget);
  const shapeSuggestions = useShapeSuggestions(shapeFacts);
  // Direct Layout 22.03 — the output exceptions badge the Output section's
  // header, so they show while it is closed.
  const outputBadges = useOutputBadges();

  // The sections, in the order they are offered (grouped when shown).
  const sections: SectionDef[] = [];
  const typeSections = () => {
    sections.push(
      {
        id: "character",
        group: "text",
        level: "common",
        title: strings.t(M.sectionCharacter),
        // The Character panel's own section (Direct Layout 17.02).
        body: <CharacterSection />,
        keywords: strings.t(M.kwCharacter),
      },
      {
        id: "paragraph",
        group: "text",
        level: "common",
        title: strings.t(M.sectionParagraph),
        // The Paragraph panel's own section (Direct Layout 17.11).
        body: <ParagraphSection />,
        keywords: strings.t(M.kwParagraph),
      },
    );
  };
  // PN-22 (UX F-37): with a caret or a text range the type settings lead,
  // as InDesign's Properties panel puts Character and Paragraph first in
  // text context; the frame's Object and Stroke sections follow.
  if (kind === "text") typeSections();
  if (kind === "frame" && owned) {
    sections.push({
      id: "object-type",
      group: "content",
      level: "common",
      title: humanizeType(owned.objectType.type),
      keywords: strings.t(M.kwContent),
      attrs: { "data-object-type": owned.objectType.type },
      body: owned.editContext?.panelIds?.length ? (
        // The owning bundle's inspector surface, inline — the same
        // registered panel the edit context raises.
        <PanelHost id={owned.editContext.panelIds[0]} />
      ) : (
        <div
          className="pg-ui-xs"
          style={{ padding: "4px 2px", opacity: 0.7, lineHeight: 1.5 }}
        >
          {strings.t(M.editInPlace, {
            type: humanizeType(owned.objectType.type),
          })}
        </div>
      ),
    });
  }
  if (kind === "frame" && !owned && metadataOwner?.panelIds?.[0]) {
    sections.push({
      id: "plugin-owned",
      group: "content",
      level: "common",
      title: humanizeType(metadataOwner.type),
      keywords: strings.t(M.kwContent),
      attrs: { "data-properties-owner": metadataOwner.type },
      body: <PanelHost id={metadataOwner.panelIds[0]} />,
    });
  }
  // paged.draw ADR 370 — the selected anchors, in place of the frame's
  // sections.
  if (kind === "points") {
    sections.push({
      id: "points",
      group: "content",
      level: "common",
      title: strings.t(M.points),
      keywords: strings.t(M.kwPoints),
      body: <AnchorPointsSection session={pathEditSession} />,
    });
  }
  // Direct Layout 15.07: a placed picture leads with its own section
  // (Adjust crop, then fitting), before the frame's.
  if (kind === "image" && hasImage) {
    sections.push({
      id: "fitting",
      group: "content",
      level: "common",
      title: strings.t(M.sectionFitting),
      body: <PictureSection />,
      keywords: strings.t(M.kwFitting),
      // Fitting is about the picture: it applies to the frames holding
      // one, and beside others it says so and edits those (D-16).
      applies: (g) =>
        (g as { hasImage?: boolean } | undefined)?.hasImage === true,
    });
  }
  if (hasElement && kind !== "points") {
    const transform = objectTransformComposition(strings);
    sections.push({
      id: "object",
      group: "frame",
      level: "common",
      title: strings.t(M.sectionTransform),
      // The section's header names it; the composition's kicker goes.
      composition: {
        ...transform,
        props: { ...transform.props, heading: false },
      },
      keywords: strings.t(M.kwTransform),
    });
  }
  if (kind === "image" && hasImage) {
    // Direct Layout 11.22 — the picture's source, read-only.
    sections.push({
      id: "source",
      group: "content",
      level: "common",
      title: strings.t(M.sectionSource),
      body: (
        <Suspense fallback={null}>
          <SourceFactsSection />
        </Suspense>
      ),
      keywords: strings.t(M.kwSource),
    });
  }
  if (hasElement && kind !== "points") {
    sections.push({
      id: "stroke",
      group: "frame",
      // With text in hand the frame's stroke is the rare setting (the
      // strategy's §5.4): collapsed until opened.
      level: kind === "text" ? "advanced" : "common",
      title: strings.t(M.sectionStroke),
      body: <StrokeBody />,
      keywords: strings.t(M.kwStroke),
    });
  }
  // paged.draw ADR 370 — quick actions for one selected path, when the
  // shape gives them something to do.
  if (shapeTarget && shapeFacts && shapeSuggestions.length > 0) {
    sections.push({
      id: "shape-suggestions",
      group: "frame",
      level: "common",
      title: strings.t(M.shapeSuggestions),
      keywords: strings.t(M.kwShape),
      body: (
        <ShapeSuggestionsSection
          id={shapeTarget}
          shape={shapeFacts}
          suggestions={shapeSuggestions}
        />
      ),
    });
  }
  if (hasElement && kind !== "points") {
    sections.push(
      {
        id: "output",
        group: "frame",
        level: "advanced",
        title: strings.t(M.sectionOutput),
        body: <OutputSection />,
        keywords: strings.t(M.kwOutput),
        badges: outputBadges,
      },
      {
        id: "paths",
        group: "frame",
        level: "advanced",
        title: strings.t(M.sectionPaths),
        body: <PathsSection />,
        keywords: strings.t(M.kwPaths),
      },
    );
  }
  if (hasContent && kind !== "text") typeSections();

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        data-properties-panel="ready"
        data-inspector-kind={kind}
        data-has-element={hasElement ? "true" : "false"}
        data-has-content={hasContent ? "true" : "false"}
        style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
      >
        <CockpitPanelHeader title={title} />
        {selectionLabel && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "0 14px 8px",
            }}
          >
            <span className="pg-label" data-selection-label>
              {selectionLabel}
            </span>
            {/* D1 — the overset chip reads `StorySummary.overset` through
                the ThreadingContext, the same accessor the canvas ports
                use, so the panel and the canvas cannot disagree. */}
            {kind === "text" && oversetFrameId && (
              <span
                data-overset-state={
                  threading?.isOverset(oversetFrameId) ? "overset" : "fits"
                }
                title={
                  threading?.isOverset(oversetFrameId)
                    ? strings.t(M.oversetTitle)
                    : strings.t(M.fitsTitle)
                }
                className="pg-ui-xs"
                style={{
                  opacity: threading?.isOverset(oversetFrameId) ? 1 : 0.55,
                  whiteSpace: "nowrap",
                  color: threading?.isOverset(oversetFrameId)
                    ? "var(--status-error)"
                    : undefined,
                }}
              >
                {threading?.isOverset(oversetFrameId)
                  ? strings.t(M.overset)
                  : strings.t(M.oversetNo)}
              </span>
            )}
          </div>
        )}

        {elementSelection.length >= 2 && (
          <SelectionScope ids={elementSelection} geometry={elementGeometry} />
        )}

        {kind === "none" && (
          <div
            className="pg-ui-xs"
            data-properties-empty
            style={{ padding: "0 14px 12px", lineHeight: 1.5 }}
          >
            {strings.t(M.empty)}
          </div>
        )}

        {kind === "page" && <PageSummary />}

        {kind === "image" && hasElement && !hasImage ? (
          <div
            className="pg-ui-xs"
            data-properties-no-image
            style={{ padding: "0 14px 8px", lineHeight: 1.5 }}
          >
            {strings.t(M.noImage)}
          </div>
        ) : null}

        {sections.length > 0 && (
          <InspectorSections
            kind={kind}
            sections={sections}
            elementSelection={elementSelection}
            elementGeometry={elementGeometry}
          />
        )}

        {kind !== "none" && (
          <div
            data-ai-assistant-link
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "4px 14px 16px",
            }}
          >
            <CockpitBtn
              sm
              tone="soft"
              onClick={() => openAssistant(scope, { view: "ask" })}
              testId="open-ai-assistant"
            >
              {strings.t(M.askAssistant)}
            </CockpitBtn>
          </div>
        )}
      </div>
    </CatalogRegistryProvider>
  );
}
