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

// The edit-context contract (extensions ADR 1106 and later): what a
// bundle declares to claim content and edit it in place, and what the
// host hands its hooks. Moved out of host.ts (extensions ADR 1116) so the
// contract file stays under its size record; host.ts re-exports every
// type, so importers are unchanged.

import type { ElementId, PageId } from "./wire.js";
import type { PluginMetadataEnvelope } from "./host.js";
import type {
  EditContextCommitResult,
  EditContextEntryMode,
  EditContextPendingWork,
} from "./context-exit.js";

/**
 * What a matcher sees about a candidate element — a plain snapshot, so
 * the predicate is clonable + isolate-portable (DESIGN.md §6). The host
 * resolves it once per double-click (or programmatic test) from the
 * engine: the element's kind, its containing-group ancestry, and —
 * crucially — this plugin's OWN metadata envelope on the element (the
 * `x-paged:<id>` carrier, W-02). A bundle matches on the namespace it
 * already owns; it never sees a foreign plugin's metadata.
 */
export interface EditContextCandidate {
  /** The hit leaf element. */
  id: ElementId;
  /** The element's engine kind (`"polygon"`, `"rectangle"`, …) when the
   *  host knows it; `undefined` when the hit carried none. */
  kind?: string;
  /** Containing-group ancestry, outer-most first (the hit's
   *  `groupChain`). Empty when the element is not nested. */
  groupChain: readonly string[];
  /** THIS plugin's metadata envelope on the element, pre-resolved by the
   *  host (the `x-paged:<manifest id>` carrier — never a foreign key).
   *  `null` when the element carries none. The objectType matcher reads
   *  this to claim a webFrame ("has my source metadata"). */
  metadata: PluginMetadataEnvelope | null;
}

/**
 * An edit-context CLAIM (paged.draw B-02 / paged.web §8). Entering one
 * (double-click on a matching element, or programmatically) pushes a
 * context onto the shell's stack with: a restricted active tool-set, an
 * emphasized panel-set, a breadcrumb, a narrowed write-scope (the
 * context element's subtree), and Esc-pops-one-level. The plugin owns
 * the matcher + the lifecycle hooks; the shell owns the stack, the
 * chrome, and the scope enforcement.
 */
export interface EditContextContribution {
  /** The context TYPE — must match a `contributes.editContexts[].type`
   *  the manifest declares (the capability gate). Not namespace-prefixed
   *  (a content-type name, e.g. `"vectorGraphic"`, `"webFrame"`), but
   *  the bundle can only claim a type it declared. */
  type: string;
  /**
   * How the user enters it. `"doubleClick"` wires the canvas
   * double-click entry.
   *
   * THIS IS THE ONLY VALUE, and that is a product rule rather than a
   * missing feature (K-13, 2026-08-07). **Any plugin that exposes
   * content to the canvas is entered by double-clicking its frame.**
   * The gesture must mean ONE thing across the product: a user learns
   * "double-click to go inside" once, and it has to hold for a vector
   * group, a spreadsheet, a web frame, a Word document and a raster
   * image alike. A bundle with a bespoke entry would turn "how do I get
   * into this thing" into plugin-specific trivia, which is a worse cost
   * than any convenience a custom entry buys.
   *
   * `"command"` USED TO BE HERE, documented as "programmatic /
   * menu-driven", and nothing ever implemented it: the registry is
   * `register`-only, `BundleHost` has no enter member, and the shell's
   * `enter` is a React hook no bundle can reach. So it was a value the
   * platform accepted, validated and registered — and then silently
   * never honoured, which is the `absent` lie one layer up. An audit at
   * removal found 5 of 5 content plugins on `"doubleClick"` (draw, web,
   * sheets, doc, image) and ZERO users of `"command"`, so removing it
   * broke nothing and made the rule checkable by the compiler instead
   * of by review.
   *
   * Kept as a one-member union rather than deleted outright: the field
   * is where a SECOND entry gesture would be declared if one is ever
   * genuinely warranted, and a plugin author reading it should see that
   * the choice was made, not that it was never considered.
   */
  entry: "doubleClick";
  /** Does this element warrant entering THIS context? Pure predicate
   *  over the candidate snapshot (kind / groupChain / this plugin's
   *  metadata). When an `objectType` already routes a double-click to a
   *  context (via `editContextType`), this matcher is not consulted —
   *  it is the fallback path for elements claimed by KIND, not metadata
   *  (the vectorGraphic case). Optional: a context entered only by
   *  command needs no matcher. */
  matches?(candidate: EditContextCandidate): boolean;
  /** Tool ids the context restricts the rail to (the active tool-set
   *  swap). Namespaced ids the bundle registered, plus host built-ins it
   *  names. Empty = no restriction (all tools stay available). */
  toolIds?: string[];
  /** Panel ids the cockpit emphasizes / raises on enter (the panel-set
   *  swap).
   *
   *  These are the context's OWN panels. There is deliberately no sibling
   *  field naming the SHARED host panels a context serves (ADR-023), and
   *  the reason is worth stating because the gap looks like an omission:
   *  a plugin naming `paged.layers` here would be host-panel IDENTITY in
   *  plugin code — the exact coupling binding providers removed from the
   *  value lane — and it could drift from `provides`, which is the only
   *  declaration that decides who actually answers. The host infers
   *  "serves" from `BindingProviderScope` instead (DESIGN.md §18.12).
   *
   *  WHAT THE HOST GUARANTEES, corrected 2026-08-05: it OPENS these. It
   *  raises them too, EXCEPT when raising would displace a panel the
   *  entering context's own binding providers serve — because in a dock
   *  that shows one panel at a time, "raise mine" IS "hide the shared
   *  one", and hiding it at the instant it retargets defeats the whole
   *  point. (This comment used to promise "it does not hide others"
   *  unconditionally; that was never true in such a dock.) A withheld
   *  raise still opens the tab, so the surface is reachable either way. */
  panelIds?: string[];
  /** Called when the context becomes active (after the stack push + the
   *  scope narrowing). The element entered on is passed so the hook can
   *  prime panel state / publish bindings. */
  onEnter?(ctx: EnteredEditContext): void;
  /** Called when the context pops (Esc, or a programmatic exit), before
   *  the stack unwinds. */
  onExit?(ctx: EnteredEditContext): void;
  /** K-1 — pointer inside the context's frame, delivered in FRAME-CONTENT
   *  coordinates: the editor resolved the frame's content transform
   *  (`frame_outer ∘ content-box offset`), inverted it, and mapped the
   *  page-space pointer into the plugin's own space — so the plugin (a
   *  sheet grid) hit-tests in content coords regardless of how the frame
   *  is moved / scaled / rotated (§8.5 — the plugin never compensates).
   *  Optional: a context that doesn't edit by pointer omits them. */
  onContentPointerDown?(e: ContentPointerEvent): void;
  onContentPointerMove?(e: ContentPointerEvent): void;
  onContentPointerUp?(e: ContentPointerEvent): void;
  /** K-1 — a key while the context is active. The shell owns Esc (→
   *  `onCancel`) and Enter (→ `onCommit`); every other key forwards here. */
  onContentKey?(e: KeyboardEvent): void;
  /** A plain wheel over the ACTIVE context's frame, in frame-content
   *  points. Return `true` when the context scrolled its own content (a
   *  sheet's in-frame grid window) — the canvas then does not pan;
   *  `false` keeps the host's pan. Cmd/Ctrl wheel is the host's zoom and
   *  never reaches here. Optional: absent ⇒ the canvas always pans. */
  onContentWheel?(e: ContentWheelEvent): boolean;
  /** K-1 — unsaved-edit probe: gates the discard prompt + the §8.0
   *  seamless-undo boundary. Absent ⇒ treated as never dirty. */
  isDirty?(): boolean;
  /** K-1 — modal COMMIT (Enter / a click outside the frame): keep the
   *  in-flight edits. Fires before `onExit`. */
  onCommit?(): void;
  /**
   * Extensions ADR 1116 (Direct Layout C3) — "Apply to document" for a
   * `"draft"` context: hand the draft to the document and answer whether it
   * got there, `{ ok: true }`, or not, `{ ok: false, reason }` (the image
   * could not be written, the document refused it). Where a draft context
   * declares it, the host commits through it instead of {@link onCommit}
   * and leaves the context only once the answer is `ok` (then `onExit`
   * runs). Until then the context stays; a failed apply keeps it on the
   * stack with its draft and the frame's original content (its link, its
   * crop) intact, and the host says `reason`. A separate member rather
   * than an `onCommit` that answers: widening `onCommit`'s return would
   * break every contribution whose `onCommit` returns a value. Read only
   * for the `"draft"` policy.
   */
  onApply?(): Promise<EditContextCommitResult>;
  /** K-1 — modal CANCEL (Esc): revert the in-flight edits. Fires before
   *  `onExit`. */
  onCancel?(): void;
  /**
   * Extensions ADR 1116 (Direct Layout C3) — "Save a copy", offered when a
   * `"draft"` context is left with unfinished work: keep the draft outside
   * the document (a file the user chooses), leaving the frame as it was.
   * `{ ok: true }`: the copy is written, and the context is then left as a
   * cancel leaves it (`onCancel`, then `onExit`). `{ ok: false }`: the
   * context stays with its draft, and the host says `reason`. Absent ⇒
   * the question offers no copy.
   */
  onSaveCopy?(): Promise<EditContextCommitResult>;
  /**
   * Extensions ADR 1116 (Direct Layout C3) — the context's unfinished work,
   * one line per adjustment the document does not have yet, in the
   * editor's language: `{ label: "Exposure", value: "+0.3 EV" }`. The host
   * lists them where it asks how to leave the context, and counts them in
   * the Discard answer. Read when the question opens. Absent or empty ⇒
   * the question names no adjustments.
   */
  pendingWork?(): readonly EditContextPendingWork[];
  /**
   * Extensions ADR 1116 (Direct Layout C3) — how the context starts.
   * `"inspect"` (the default): entering arms none of the context's tools;
   * the tool in hand stays, so the first click inspects (selects a path,
   * a layer) and changes nothing. `"tool"`: the first of {@link toolIds}
   * is armed on entry, as the host did before this field (a Word story
   * edited with the Type tool). An explicit request
   * (`host.shell.enterEditContext(type, id, { tool })`) arms that tool
   * whichever mode the context declares. Probe
   * `supports("editContext.entryMode@1")`.
   */
  entryMode?: EditContextEntryMode;
  /**
   * Extensions ADR 1106 (the interaction contract's D-04) — how the host
   * may leave this context while it holds unfinished work. One exit
   * resolver decides every way out — Escape, a press outside the frame,
   * the breadcrumb, another tool, another selection, another document, a
   * profile change — from the reason, whether {@link isDirty} answers
   * true, and this policy:
   *
   *  - `"commit-if-safe"`: committing is always safe here ({@link onCommit}
   *    keeps the work, and the document can undo it), so every exit that
   *    is not an explicit cancel commits without asking, and Escape commits
   *    a clean context too. A dirty context asks on Escape and on a
   *    document switch.
   *  - `"ask"`: a dirty context is never left without the user's answer:
   *    the host asks Commit, Discard or Cancel (Cancel keeps the context).
   *  - `"discard-allowed"`: the in-flight work may be thrown away on an
   *    explicit cancel: Escape and a document switch cancel without asking;
   *    every other exit still commits. Nothing is ever discarded silently.
   *  - `"draft"` (extensions ADR 1116): the work is a draft beside the
   *    document until it is applied, and applying can fail. Every exit that
   *    is not an explicit cancel applies it ({@link onApply}, awaited,
   *    else {@link onCommit});
   *    Escape and a document switch ask Apply to document, Save a copy
   *    ({@link onSaveCopy}), Discard or Keep editing, listing
   *    {@link pendingWork}. A failed apply keeps the context and its draft.
   *    Probe `supports("editContext.draft@1")`.
   *
   * A clean context is left at once whatever the reason. Absent ⇒
   * `"discard-allowed"`, which is what the host did before the field
   * existed (Escape cancels, a press outside commits). Probe
   * `supports("editContext.exitPolicy@1")`: true when the host resolves
   * exits by it.
   */
  exitPolicy?: EditContextExitPolicy;
  /**
   * Extensions ADR 1106 — the context's name as the user reads it, in the
   * editor's language (`host.strings.t`): "Spreadsheet", "Web frame",
   * "Image". The host shows it in the breadcrumb, the context toolbar and
   * the Frame / Content / Edit control instead of the type, which is an
   * identifier. Absent ⇒ the type, title-cased.
   */
  label?: string;
  /**
   * Extensions ADR 1108 — what entering the context does, as a verb in the
   * editor's language: "Edit cells", "Edit source". The host names the
   * frame's Edit level with it in the Frame / Content / Edit control (a
   * sheet frame reads "Frame · Edit cells"), while the breadcrumb keeps
   * `label`, the context's name. Absent ⇒ the label.
   */
  editLabel?: string;
  /**
   * Extensions ADR 1110 — the module's own implementation of the host's
   * universal object verbs (editor ADR 1242): for each verb it implements,
   * the id of a command this bundle registered, run with no payload on what
   * the context edits. While the context is active the host's verb command
   * (`paged.verb.<verb>`, in the context menu and the palette) runs it; a
   * verb not named here falls back to the host's own. Absent ⇒ every verb is
   * the host's.
   */
  verbs?: Partial<Record<ObjectVerb, string>>;
  /**
   * Extensions ADR 1111 — what the pages of a document this context covers
   * as a whole are called, in the editor's language as the words read
   * inside a sentence: `{ one: "slide", other: "slides" }` for a deck. While
   * this context is the DOCUMENT context (`host.shell.setDocumentContext`,
   * ADR 348) the host names the document's pages with it — the document
   * map and its lenses, the captions beside the pages on the canvas, the
   * palette's Go to — capitalising the first letter where a label starts
   * ("Slide 3"). Read only for the document context; absent ⇒ pages.
   */
  pageNoun?: PageNoun;
  /**
   * Extensions ADR 1106 (the interaction contract's D-05) — this context
   * edits the pixels of a placed image. A double-click on a frame that
   * holds an image positions the image inside its frame first (the host's
   * content level); the host offers the first registered context that
   * declares this as the frame's explicit "Edit" level: the context
   * toolbar's button, Enter, or a second double-click enter it on that
   * frame, whether or not its matcher claims the frame (a placed image
   * carries no metadata of the bundle's yet; `onEnter` takes it in).
   */
  editsPlacedImages?: boolean;
  /** ADR-012 Tier 1 — in-session undo OWNERSHIP. While this context is
   *  active and declares these hooks, the shell routes Cmd-Z /
   *  Cmd-Shift-Z HERE (the plugin's own op-log — for sheets, workbook
   *  Operations) instead of the document undo stack; the document stack
   *  is suspended until exit (Tier 2: commit-exit re-lowers the net
   *  change as ONE atomic batch = one document undo step). Return
   *  `true` when a step was un/re-done, `false` when this context's log
   *  is exhausted (the shell does NOT fall through to the document
   *  stack mid-session — the boundary is the modal entry/exit,
   *  ADR-012). Absent ⇒ the context doesn't own undo and the document
   *  stack behaves as ever. */
  onUndo?(): boolean;
  onRedo?(): boolean;
  /** ADR-012 — enablement probes for the un/redo affordances while the
   *  context owns the stack. Absent (with `onUndo` present) ⇒ assumed
   *  always enabled. */
  onCanUndo?(): boolean;
  onCanRedo?(): boolean;
  /** Labels for the host's Edit-menu items while this context owns undo
   *  (e.g. "Undo Brush Stroke"). `null` or absent ⇒ the host's generic
   *  label. Read when the menu renders, so return the current step. */
  undoLabel?(): string | null;
  redoLabel?(): string | null;
  /** Editor ADR 285 — this context's OWN step list, for the host's History
   *  panel while the context is active (its pixel steps, say, where the
   *  document's would not change). `null` or absent ⇒ the panel lists the
   *  document's steps. Read when the panel renders and again after every
   *  {@link onDidChangeHistory} notification. Probe
   *  `supports("editContext.historySteps@1")`: true when the host's
   *  History panel reads it. */
  historySteps?(): EditContextHistory | null;
  /** Editor ADR 285 — notify the host whenever {@link historySteps} would
   *  answer differently. Returns the unsubscribe. Absent ⇒ the panel reads
   *  the list again only when the document changes. */
  onDidChangeHistory?(listener: () => void): () => void;
  /** HOST-STAMPED, not author-supplied: the `x-paged:<manifest id>`
   *  metadata key the host resolves the candidate's `metadata` from
   *  before calling `matches`. The SDK adapter fills this from the
   *  bundle's manifest at registration; authors leave it undefined. */
  metadataKey?: string;
}

/** Extensions ADR 1110 — the verbs every object answers in every context
 *  (editor ADR 1242): inspect it, transform it, copy it, bind it to data,
 *  style it, version it (a checkpoint), validate it, export it. */
export type ObjectVerb =
  | "inspect"
  | "transform"
  | "copy"
  | "bindData"
  | "style"
  | "version"
  | "validate"
  | "export";

/** Extensions ADR 1106 — how the host may leave a dirty edit context
 *  ({@link EditContextContribution.exitPolicy}). */
export type EditContextExitPolicy =
  "commit-if-safe" | "ask" | "discard-allowed" | "draft";

/** Extensions ADR 1110 — what a document's pages are called
 *  ({@link EditContextContribution.pageNoun}), in the editor's language as
 *  the words read inside a sentence ("slide", "slides"). */
export interface PageNoun {
  /** One page: "slide" ("Go to slide 3"; "Slide 3" where a label starts). */
  one: string;
  /** Several pages: "slides" ("Search slides"; "Slides 2–3"). */
  other: string;
}

/** Editor ADR 285 — an edit context's own history ({@link
 *  EditContextContribution.historySteps}). */
export interface EditContextHistory {
  /** Undo steps, OLDEST first: the last one is what an undo reverts. */
  undo: readonly string[];
  /** Redo steps, the next redo first. */
  redo: readonly string[];
  /** Walk the history `delta` steps: negative undoes `-delta` steps,
   *  positive redoes `delta`. The History panel calls it with the distance
   *  from the current position to the row clicked. */
  step(delta: number): void | Promise<unknown>;
}

/** The live handle a context's `onEnter` / `onExit` receives — the
 *  element entered on + the context type, a clonable snapshot. */
export interface EnteredEditContext {
  type: string;
  /** The element the context was entered on (the write-scope root). */
  id: ElementId;
  /**
   * W-19 — WHERE the pointer entered, when the entry was a pointer
   * (the double-click, or the Type-tool click on plugin-owned content).
   * All three are absent for an entry with no pointer
   * (`host.shell.enterEditContext`) and on `onExit`.
   *
   * Without them a context that edits by pointer had to make the user
   * click a SECOND time after the double-click before anything landed
   * where they pointed (a caret in a web frame, a cell in a sheet).
   *
   * Probe `supports("editContext.enterPoint@1")`: true only when the host
   * shell fills these on a pointer entry. On a host where it is false the
   * fields are always absent and the context places its own default.
   */
  /** The page the pointer was on. */
  pageId?: PageId;
  /** The pointer in PAGE-LOCAL points (origin = the page's top-left), the
   *  space `hitTest` and the tool-preview shapes use. */
  pagePoint?: [number, number];
  /** The pointer in FRAME-CONTENT points — the same mapping and origin
   *  as `ContentPointerEvent.contentPoint` (the frame's content transform
   *  inverted, origin = the content-box top-left), so a context hands it
   *  straight to the code that handles `onContentPointerDown`. Absent
   *  when the point falls outside the content box or the frame's
   *  transform is singular. */
  contentPoint?: [number, number];
}

/** K-1 — a pointer delivered to the ACTIVE edit context, in FRAME-CONTENT
 *  coordinates (the editor inverted the frame's content transform). */
export interface ContentPointerEvent {
  /** Pointer in frame-content points (origin = the content-box top-left,
   *  x right, y down). */
  contentPoint: [number, number];
  /** The frame the active context edits (the stack's scope root). */
  elementId: string;
  modifiers: { shift: boolean; alt: boolean; cmd: boolean; ctrl: boolean };
  /** Mouse button (0 = primary). */
  button: number;
}

/** A wheel delivered to the ACTIVE edit context (`onContentWheel`).
 *  `delta` is the scroll in frame-content points — the screen delta
 *  divided by the camera scale, line/page modes normalised to pixels
 *  first — x right / y down, the same axes as `contentPoint`. */
export interface ContentWheelEvent {
  /** Pointer in frame-content points (origin = the content-box top-left). */
  contentPoint: [number, number];
  /** The frame the active context edits (the stack's scope root). */
  elementId: string;
  /** Scroll amount in frame-content points [x, y]. */
  delta: [number, number];
  modifiers: { shift: boolean; alt: boolean; cmd: boolean; ctrl: boolean };
}
