# ADR 1248 — Direct Layout decisions

- **Status:** Accepted 2026-12-17, implemented 2026-12-19. Each row was built by the track of
  [`direct-layout-plan.md`](../direct-layout-plan.md) named below, and the record it changes has
  a dated note.
- **Scope:** the choices the brief leaves to the owner, and every conflict between the brief
  ([ADR 1247](1247-direct-layout-is-adopted.md)) and an accepted record or a written convention.

## Context

The brief is a proposal derived from one approved reference. In some places it leaves a choice
open: the brand accent, multiple open documents, the default density. In others it contradicts
an accepted record. Examples: ADR 002 keeps panels from re-docking, ADR 1216 groups thousands,
and the editor's `CLAUDE.md` ships features without engine support as visible stubs.

## Decision

### Choices

| # | Question | Choice |
|---|---|---|
| DL-D1 | Interface accent | The brief's blue roles for focus, links, selected references and the active tool, on neutral surfaces (the brief, §04). The brand violet stays for brand marks and the website. The brand source gains an "editor interface" role set. Amends ADR 210 |
| DL-D2 | Several open documents | Built. One editor instance holds several documents, each with its own engine document, history, save destination, camera and selection, switched by the document row. Supersedes the exclusion in ADR 219 and enables pasting between documents (ADR 231). How the engine holds them is decided by a spike and its own record |
| DL-D3 | Default density | The brief's geometry becomes the default preset: 48 px header, 76 px bar, 32 px controls, 38 px panel headers, 4 px field and 5 px panel radius, 6 px dock gutters. Values are set in Plex Sans with tabular figures. The preset is labelled "Standard" and stored as `professional`, so saved choices survive. Compact and Comfortable derive from it. Amends ADR 1209 and the "mono tabular values" rule of the editor's `CLAUDE.md` |
| DL-D4 | Theme default | A third value, System, follows the platform. It is the default for a new user; a saved Light or Dark choice is kept |
| DL-D5 | The brief's "Soon" items | Package for handoff, Print and Create guides are built. Until a capability is built, its menu row is omitted in production |
| DL-D6 | Unsupported surfaces | A feature without engine support is omitted in production, not shown as a `ComingSoon` stub. A command that a suitable target would enable stays visible with its reason. A command the host or release profile forbids is hidden on every route. Amends ADR 207 and the editor's `CLAUDE.md` |

### Conflicts

| Record or convention | Today | The brief | Decision | Track |
|---|---|---|---|---|
| ADR 002, 265, 271 | Panels never float or re-dock. One tab strip per dock. A panel rail toggles panels | Dock groups with their own tabs, drag and keyboard docking, Move panel…, no panel rail | Superseded. `rail: true` becomes a default group membership | SH |
| ADR 1208 | The laptop class collapses the whole left dock. Docks default to 262 and 320 px. The mode bar is the bottom region | Bar groups go to More first, then the least-essential unpinned group becomes a labelled row. Docks default to 246 and 314 px. The bottom is the shelf | Amended | SH |
| ADR 259, 274 (`REGION_IDS`), 283, 284, 213 | Landmarks and regions of the current cockpit | Document row, shelf, grouped docks | Amended. `mode-bar` and `panel-rail` stay as region aliases through the deprecation window | SH |
| ADR 1211 | Going back restores the camera only, never the selection | A location restores object, selection, scope and view | Amended. A location restores its recorded selection, which is still not an undo step | SH |
| ADR 1201 D-03 | Cmd/Ctrl+\ toggles the chrome, reserved for the host | A configurable panel-hide shortcut | Amended. The chord is configurable; the host-reserved default stays | SH |
| ADR 1216 | Thousands are grouped. A value is committed at its shown precision | No grouping separators. Full precision until display, with adaptive digits | Amended. Also an explicit relative-entry mode with a preview, and "Mixed" in mixed dropdowns | FC |
| ADR 233 §1 | A destructive action asks with a timed second click on the same button | A stable confirmation with the safe choice focused, re-checking identity and count | Amended | FC |
| ADR 210, editor `CLAUDE.md` design system | Violet primary, ring and selection. Dark default. Mono values | DL-D1, DL-D3, DL-D4 | Amended. `theme-tokens.json` takes additions only | VS |
| ADR 1217 §5, 256, 295, 298, 1215 §6 | More… jumps into Properties. X/Y are the left and top edge. Each tool keeps its own pivot. Contributed groups come after the host segment. The bar is one row | More is an in-bar popover and ↗ opens the inspector. One reference point for bar, inspector, keys and drag. Host-owned slots and collapse metadata. A 76 px two-row bar whose trail can fold | Amended | CB |
| ADR 207 | Planned tools render dimmed in the rail | Planned tools stay out of the working rail; "View available tools" lists them | Amended | CB |
| ADR 1218 §5, 1242 §3, 232, 249 | One home per command. The eight verbs lead every context menu. A press on empty canvas keeps the selection. Shift+F10 opens at the selection's centre | One command with several named routes. Target-typed context menus. Page and pasteboard targets ignore the selection. Shift+F10 opens at a text range | Amended. The verbs stay a group of every object menu | MN |
| ADR 230, 287, 1204 | Save is the default answer. Guides and grid preferences apply at once. Discarding recovery is one step | Cancel is focused on risky prompts. Preferences preview and revert. Discard takes two explicit steps | Amended | ST, DG |
| ADR 1203, ADR 1221 | A failed file write downloads and clears dirty. A started download reports "exported to" | A failed write is a stated conflict with Save a copy. A download is "download started", never "file written" | Amended | DG |
| ADR 1209, 1212, 1219 | "Professional". "Eight aids". "Problems" | "Standard". Ten aids. "Activity and errors" | Amended (labels; stored values kept) | ST |
| Save writes back over an opened `.idml` (no record) | Save overwrites the imported source with `.paged` bytes | The imported file stays unchanged | The first save of an imported source asks for a `.paged` destination | PP |
| ADR 266, 1223, 1236 | Health leads with the Print PDF pill. The last export's findings join the issues without job or date. The badge reads "Ready" without a checked revision | Issues first. Results tied to a job and a revision. "Changed since check" | Amended. One check-result store for layout, PDF and file claims | PN |
| ADR 288, 309, 285, 1238 §5, 1241, 1230, 1235 | Name clashes are renumbered silently. Transparency is object level only. Undo depth lives in the History panel. A preview may widen to the whole story. Deterministic checks live in the assistant. Tree rows fall back to ids. Variants say "saved or not" | Collisions flagged. Transparency per target. History grouped, with depth in Settings. Scope never widened silently. Checks are publication issues. One tree, no raw ids. Variants need a library document | Amended | PN |
| E6 (comment in `registries/panel.ts`) | Developer panels stay reachable from the palette and restored layouts | Developer surfaces stay out of search and restore | Developer panels are gated by profile at registration | PP, PN |
| ADR 1240 amendment 1 | A recorded canvas gesture is a `paged.object.transformSelection` step that every run replays; typing is counted as uncaptured | Only the width edit and the fit replay on a second frame; a drag and typed text are skipped edits | Amended (ADR 1240 amendment 2, 2026-12-18). Recording keeps the gesture step, skipped by default and listed with typed text under Skipped edits; "Include in replay" makes a drag's step part of the run; typing is never replayed | PN |
| ADR 219, 231 | One document at a time | DL-D2 | Superseded (219's exclusion) and amended (231) | MD |
| ADR 274, 276, 1225, 294 | An unknown profile starts the full editor. Preview as filler switches the role on the live document. Progress counts every field. One 720 px breakpoint | An unknown profile is a restricted error. The preview runs on a disposable copy. Only required fields count. Four width bands | Amended. Lenient profile resolution stays for development URLs | EM |
| ADR 023, 024, 1214, extensions ADR 316, image ADR 462, draw ADR 368, doc ADR 630, ADR 1245, the sheet grid's draft rule | Panels are claimed by host ids. Panels of an inactive context are hidden. Every module commits on exit, and a failed commit is invisible. Entry arms a tool. Dimming is saved as opacity. Story map is its own panel. The data steps are tabs. A cell switch discards the draft | Host-owned home slots. Visible with a reason. Apply / Save a copy / Discard, where a failed apply keeps the draft. Entry starts in inspection. Dimming affects only the preview. Story map folds into Stories. The steps sit in the bar. The draft survives | Amended | MC |

## Consequences

- Each amended record gets a dated note pointing here when its track lands the change.
- Every rename of a public id (`menu:`, `panel:`, region) is a `deprecated-ids.json` entry.
- The editor's `CLAUDE.md` design-system section is rewritten when VS lands.

## Amendment 2026-12-19: the frame's tone and the pasteboard

- **The frame.** The header, the rail, the document row, the rulers and the shelf share one tone,
  the new role `--pg-frame`, between the dock bed and the bar. The theme switch leaves the header:
  Settings ▸ Appearance and Edit ▸ Settings ▸ Appearance have it.
- **The pasteboard has a setting of its own** (the brief, §04: its brightness is independent of
  contrast, density, scale and proof). `paged.pasteboard` is As the interface (the default), Light,
  Mid grey or Dark. `data-pasteboard` on the editor's root re-points `--canvas-surround`, which a
  host may set too, and the page captions' `--canvas-surround-fg`. The canvas reads the color there
  and hands it to the renderer, which draws it on both paths: `WorkerRenderer.setBackground` on the
  CPU, the engine's `setPasteboard` on the GPU (until now one fixed grey each, and not the same).
  No page, snapshot, proof or export has it.

## Amendment 2026-12-24: names and words

- **One name for one thing.** The document's settings dialog reads Document setup… on every route
  (File, Layout, Edit ▸ Settings, the page's context menu, its own title); it was Publication
  setup… in two of them. Window's finder row reads All panels…, as the picker's title and the
  shelf do (the brief's Find panel…). Also Export IDML copy…, Keyboard shortcuts, and master page
  instead of parent page. A menu row's address, its public `menu:` id, keeps its spelling: the
  words are messages (`menu.<segment>`), and search finds the former names.
- **No word about the engine, and no control that cannot work.** A panel says what a person can do
  here. Usage counts of swatches and gradients, the anchor destination of a hyperlink, the CMYK
  readout of Info, "Remove local overrides" and Pathfinder's Convert section return when the engine
  serves them; until then they are left out (DL-D6), not explained.
- **A refusal without a reason of its own has one wording**, and an exception's own text stands
  behind Details (`Refusal`, `LoadFailed`), never in the sentence.
- **Buttons name their action** (Transform, Reflect, Fill, Apply), never OK. Visible English is
  American; German writes a space before an ellipsis that stands for left-out words.
