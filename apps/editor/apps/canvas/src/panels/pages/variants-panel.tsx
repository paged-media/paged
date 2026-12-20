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

// The Layout variants panel (editor ADR 1235; Direct Layout 18.10): a
// publication's layouts side by side — the main layout and its variants as
// scaled previews with their page size and source version — with what main
// changed since a variant was made. Nothing on main reaches a variant by
// itself: its shared changes are picked, reviewed value by value and
// applied, and what the variant decided itself (a crop, a picture, a style
// property) is listed as what stays. A publication in no library yet gets
// one action that saves it there and makes the variant.

import { useEffect, useState, useSyncExternalStore } from "react";

import type { DocumentEntry, LibraryClient } from "@paged-media/repository";
import {
  CockpitBtn,
  CockpitPanelHeader,
  CockpitSection,
  currentLibraryDocument,
  currentLibraryRef,
  documentScoped,
  getLibrary,
  libraryVersion,
  subscribeLibrary,
  useEditorScope,
  usePaged,
  useScoped,
} from "@paged-media/shell";
import {
  FieldInput,
  FieldSelect,
  LoadFailed,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { openCompare } from "../../compare/compare-dialog";
import {
  layoutsOf,
  type Layouts,
  type VariantLayout,
} from "../../variants/layouts";
import { isEmptyPlan, pickShared } from "../../variants/shared-changes";
import {
  applySharedChanges,
  createVariant,
  reviewSharedChanges,
  type SharedReview,
} from "../../variants/variants";
import { LayoutList } from "./variants/layout-list";
import { M } from "./variants/messages";
import { FIELD, MUTED, useLayoutCards } from "./variants/parts";
import { SharedChanges, SharedReviewStep } from "./variants/shared-view";
import { Unsaved } from "./variants/unsaved";

// The library, the open document and its layout as one snapshot per
// library version: the values, not only the version beside them (ADR 229).
type LibrarySnapshot = {
  version: number;
  library: ReturnType<typeof getLibrary>;
  doc: ReturnType<typeof currentLibraryDocument>;
  openRef: string | null;
};
const LIBRARY_VIEW = documentScoped("variantsPanelView", (scope) => {
  let snap: LibrarySnapshot | null = null;
  return {
    subscribe: (listener: () => void) => subscribeLibrary(scope, listener),
    read(): LibrarySnapshot {
      const version = libraryVersion(scope);
      if (snap?.version !== version)
        snap = {
          version,
          library: getLibrary(scope),
          doc: currentLibraryDocument(scope),
          openRef: currentLibraryRef(scope),
        };
      return snap;
    },
  };
});

export function VariantsPanel() {
  const strings = useStrings();
  const view = useScoped(LIBRARY_VIEW);
  const { version, library, doc, openRef } = useSyncExternalStore(
    view.subscribe,
    view.read,
    view.read,
  );
  return (
    <div data-variants-panel="" className="flex flex-col">
      <CockpitPanelHeader title={strings.t(M.title)} />
      {library && doc ? (
        <Variants
          key={doc.id}
          library={library}
          doc={doc}
          openRef={openRef}
          version={version}
        />
      ) : (
        <Unsaved canSave={library !== null} />
      )}
    </div>
  );
}

/** What main changed since `target` was made, read again when a version
 *  is saved, when the open layout changes and when `round` grows. */
function useSharedReview(
  target: VariantLayout | null,
  main: string | null,
  openRef: string | null,
  round: number,
): { review: SharedReview | null; error: string | null } {
  const paged = usePaged();
  const [read, setRead] = useState<{
    ref: string;
    review: SharedReview | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!target || !main) return;
    let live = true;
    const { variant } = target;
    void reviewSharedChanges(paged, variant, main).then(
      (review) => {
        if (live) setRead({ ref: variant.ref, review, error: null });
      },
      (err: unknown) => {
        if (live)
          setRead({
            ref: variant.ref,
            review: null,
            error: err instanceof Error ? err.message : String(err),
          });
      },
    );
    return () => {
      live = false;
    };
  }, [paged, target, main, openRef, round]);
  return target && main && read?.ref === target.variant.ref
    ? read
    : { review: null, error: null };
}

function Variants({
  library,
  doc,
  openRef,
  version,
}: {
  library: LibraryClient;
  doc: DocumentEntry;
  openRef: string | null;
  version: number;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);
  const [layouts, setLayouts] = useState<Layouts>({
    doc,
    main: null,
    variants: [],
  });
  useEffect(() => {
    let live = true;
    void layoutsOf(library, doc).then(
      (next) => {
        if (live) setLayouts(next);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [library, doc, version, tick]);

  const [tab, setTab] = useState<"layouts" | "compare">("layouts");
  const [naming, setNaming] = useState(false);
  // The chosen row, and the variant whose changes are listed: the one
  // chosen last, else the open one, else the first.
  const [chosen, setChosen] = useState<string | null>(null);
  const [listed, setListed] = useState<string | null>(null);
  const known = (ref: string | null) =>
    layouts.variants.find((v) => v.variant.ref === ref) ?? null;
  const row =
    chosen === "main" || known(chosen) ? chosen! : (openRef ?? "main");
  const target = known(listed) ?? known(openRef) ?? layouts.variants[0] ?? null;
  const choose = (ref: string) => {
    setChosen(ref);
    if (ref !== "main") setListed(ref);
  };

  const cards = useLayoutCards(doc.id, [
    layouts.main?.commit ?? null,
    ...layouts.variants.map((v) => v.commit),
  ]);
  const [round, setRound] = useState(0);
  const { review, error } = useSharedReview(
    target,
    layouts.main?.commit ?? null,
    openRef,
    round,
  );
  // Every shared change is on until it is taken off.
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const offKey = (key: string) => `${target?.variant.ref}|${key}`;
  const [reviewing, setReviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const picked = review
    ? new Set(
        [
          ...review.plan.styles.map((s) => s.styleId),
          ...review.plan.pictures.map((p) => p.frame),
        ].filter((key) => !off.has(offKey(key))),
      )
    : new Set<string>();
  const plan = review ? pickShared(review.plan, picked) : null;
  const nothing = !plan || isEmptyPlan(plan);
  // Nothing to review any more (set while rendering).
  if (reviewing && (!target || (review && nothing && !applying)))
    setReviewing(false);

  const compare = (a: string, b: string) => {
    const label = (ref: string) =>
      known(ref)?.variant.name ?? strings.t(M.main);
    openCompare(scope, {
      mode: "compare",
      a: { kind: "library", docId: doc.id, target: a, label: label(a) },
      b: { kind: "library", docId: doc.id, target: b, label: label(b) },
    });
  };
  const apply = async () => {
    if (!target || !plan) return;
    setApplying(true);
    const applied = await applySharedChanges(paged, target.variant, plan);
    setApplying(false);
    if (applied) setReviewing(false);
    refresh();
    setRound((n) => n + 1);
  };

  return (
    <>
      <div
        data-variants-of={doc.id}
        className="truncate px-3.5 pb-2 text-[12px]"
        style={MUTED}
      >
        {strings.t(M.place, { name: doc.name })}
      </div>
      <TabList
        label={strings.t(M.view)}
        className="mx-3.5 mb-2 flex gap-[2px] rounded-[6px] border border-input p-[2px]"
      >
        {(["layouts", "compare"] as const).map((id) => (
          <Tab
            key={id}
            selected={tab === id}
            data-variants-tab={id}
            onClick={() => setTab(id)}
            className="flex-1 rounded-[4px] border-0 px-2 py-1 text-[12px]"
          >
            {strings.t(id === "layouts" ? M.layouts : M.compare)}
          </Tab>
        ))}
      </TabList>
      {tab === "compare" ? (
        <CompareTab layouts={layouts} onCompare={compare} />
      ) : reviewing && review && plan ? (
        <SharedReviewStep review={review} plan={plan} />
      ) : (
        <>
          <LayoutList
            layouts={layouts}
            cards={cards}
            target={target}
            chosen={row}
            openRef={openRef}
            onChoose={choose}
            onCompare={(ref) => compare("main", ref)}
            onRemove={(variant) =>
              void library
                .removeVariant(doc.id, variant.slug)
                .then(refresh, refresh)
            }
            onChanged={refresh}
          />
          {layouts.variants.length === 0 && (
            <p
              data-variants-none=""
              className="m-0 px-3.5 pb-2 text-[11.5px]"
              style={MUTED}
            >
              {strings.t(M.none)}
            </p>
          )}
          {target && (
            <CockpitSection
              title={
                target.from.n === null
                  ? strings.t(M.changesOlder)
                  : strings.t(M.changes, { n: target.from.n })
              }
            >
              {review ? (
                <SharedChanges
                  review={review}
                  chosen={picked}
                  onToggle={(key, on) => {
                    const next = new Set(off);
                    if (on) next.delete(offKey(key));
                    else next.add(offKey(key));
                    setOff(next);
                  }}
                />
              ) : error !== null ? (
                <LoadFailed
                  message={strings.t(M.reviewFailed, { reason: error })}
                  onRetry={() => setRound((n) => n + 1)}
                />
              ) : (
                <p
                  role="status"
                  data-variant-shared-reading=""
                  className="m-0 pb-2 text-[11.5px]"
                  style={MUTED}
                >
                  {strings.t(M.reading)}
                </p>
              )}
            </CockpitSection>
          )}
          {naming && (
            <NameForm
              onCancel={() => setNaming(false)}
              onCreate={(name) => {
                setNaming(false);
                void createVariant(paged, name).then((made) => {
                  if (made) choose(made.ref);
                  refresh();
                });
              }}
            />
          )}
        </>
      )}
      {tab === "layouts" && (
        <div
          data-variants-footer=""
          className="flex justify-end gap-2 border-t border-input px-3.5 py-2"
        >
          {reviewing && review ? (
            <>
              <CockpitBtn
                sm
                testId="variant-review-back"
                disabled={applying}
                onClick={() => setReviewing(false)}
              >
                {strings.t(M.back)}
              </CockpitBtn>
              <CockpitBtn
                sm
                primary
                testId="variant-apply"
                disabled={applying || nothing}
                onClick={() => void apply()}
              >
                {strings.t(applying ? M.applying : M.apply, {
                  name: review.variant.name,
                })}
              </CockpitBtn>
            </>
          ) : (
            <>
              <CockpitBtn
                sm
                testId="variant-new"
                disabled={naming}
                onClick={() => setNaming(true)}
              >
                {strings.t(M.newVariant)}
              </CockpitBtn>
              {target && (
                <CockpitBtn
                  sm
                  primary
                  testId="variant-review"
                  disabled={nothing}
                  onClick={() => {
                    // An open variant may have been edited since it was read.
                    setRound((n) => n + 1);
                    setReviewing(true);
                  }}
                >
                  {strings.t(M.review)}
                </CockpitBtn>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

function NameForm({
  onCreate,
  onCancel,
}: {
  onCreate: (name: string) => void;
  onCancel: () => void;
}) {
  const strings = useStrings();
  const [name, setName] = useState("");
  const clean = name.trim();
  return (
    <form
      data-variant-name-form=""
      className="flex flex-col gap-2 border-t border-input px-3.5 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (clean) onCreate(clean);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <FieldInput
        autoFocus
        data-variant-name=""
        aria-label={strings.t(M.variant)}
        placeholder={strings.t(M.placeholder)}
        className={FIELD}
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <div className="flex justify-end gap-2">
        <CockpitBtn sm onClick={onCancel}>
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn sm submit testId="variant-create" disabled={!clean}>
          {strings.t(M.create)}
        </CockpitBtn>
      </div>
    </form>
  );
}

/** Two layouts, chosen and opened side by side. */
function CompareTab({
  layouts,
  onCompare,
}: {
  layouts: Layouts;
  onCompare: (a: string, b: string) => void;
}) {
  const strings = useStrings();
  const [a, setA] = useState("main");
  const [b, setB] = useState(layouts.variants[0]?.variant.ref ?? "");
  const pick = (
    side: "a" | "b",
    label: string,
    value: string,
    set: (ref: string) => void,
  ) => (
    <label className="flex flex-col gap-1 text-[11.5px]">
      {label}
      <FieldSelect
        data-variant-compare-pick={side}
        className={FIELD}
        value={value}
        onChange={(e) => set(e.currentTarget.value)}
      >
        <option value="" />
        <option value="main">{strings.t(M.main)}</option>
        {layouts.variants.map(({ variant }) => (
          <option key={variant.ref} value={variant.ref}>
            {variant.name}
          </option>
        ))}
      </FieldSelect>
    </label>
  );
  return (
    <div
      data-variant-compare-two=""
      className="flex flex-col gap-2 px-3.5 pb-3"
    >
      {pick("a", strings.t(M.compareA), a, setA)}
      {pick("b", strings.t(M.compareB), b, setB)}
      <p className="m-0 text-[11.5px]" style={MUTED}>
        {strings.t(M.compareNote)}
      </p>
      <div className="flex justify-end">
        <CockpitBtn
          sm
          primary
          testId="variant-compare-go"
          disabled={!a || !b || a === b}
          onClick={() => onCompare(a, b)}
        >
          {strings.t(M.compare)}
        </CockpitBtn>
      </div>
    </div>
  );
}
