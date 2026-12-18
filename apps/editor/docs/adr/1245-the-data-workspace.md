# ADR 1245 — The data workspace

- **Status:** Accepted 2026-12-14. Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  amends [ADR 002](002-cockpit-over-dockview.md) (Data layout's slots and toolbar) and data
  [ADR 566](../../../../modules/data/docs/adr/566-the-variable-data-workflow-is-legible.md)
  (the six steps are the workspace's tabs).
- **Scope:** paged.data's `src/panels/workspace-panel.tsx` (the workspace), `src/workspace.ts`
  (the step a command asks for), the `step` of `panels/bindings-panel.tsx` and
  `panels/dataset-panel.tsx` and the `go` of `panels/templates-panel.tsx` and
  `panels/pagination-panel.tsx`, `panels/data-workflow.tsx` (the steps as tabs), `activate.ts`,
  `merge-command.ts`, `object-model.ts`; this editor's `apps/canvas/src/cockpit-modes.ts` (Data
  layout's slots, the panel rail), `cockpit/toolbars.tsx` (`DataToolbar`), `solo/profiles.ts`
  (the paged.data profile), `insert-commands.ts` (the Data menu's host row). Tests: the
  bundle's `test/panels.dom.test.tsx` (the workspace), its command and conformance scenarios;
  `tests/cockpit-panels.spec.ts`, `tests/workflow-mode.spec.ts`,
  `tests/plugin-surface/menus-data.spec.ts`, `tests/plugin-surface/data-doc-publish.spec.ts`,
  `tests/e2e/insert-menu.spec.ts`.

## Context

Data layout showed paged.data's sources on the left and its Bindings and Dataset preview panels
as tabs on the right; the Data query, Record templates, Record flow pagination and Data objects
panels opened from the Window menu, seven panels in all. The Bindings panel alone held the
binding builders, the field mapping, Data Merge, Repeat with data, the refresh and its review,
the record scrubber and the outlier finder. The six steps of data ADR 566 (connect source, choose
records, bind fields, preview variants, validate, publish) sat at its top as buttons that raised
other panels or scrolled this one. The work had an order the screen did not show, and the toolbar's
three pills, the Data menu's three rows and the panel rail each raised a different panel for it.
The owner decided (2026-12-14): one data workspace; the docked data panels fold into it.

## Decision

1. **One panel, its tabs the six steps.** paged.data contributes `media.paged.data.panel.workspace`
   ("Data workspace"). Its tabs are the steps of data ADR 566, each with its state (done, the
   current one, to do, or done with something to look at); they are WAI-ARIA tabs, moved between
   with the arrow keys, Home and End. Each step shows the parts of the data panels that do it:

   | Step | What it shows |
   | --- | --- |
   | Connect source | Data sources (import, sheets, refresh policy, remote consent); a source to re-link |
   | Choose records | Data query (SQL, builders, preview grid); the formatting locale, the rows and the catalogue |
   | Bind fields | A "Bind to data…" draft, the binding builders, the field mapping, the bindings and a record flow's preview, the template's fields, Record templates |
   | Preview variants | The record navigator (data ADR 569's scrubber and Place this record), the variables and data sets |
   | Validate | Refresh data, What changed?, Update document, Review refresh (data ADR 570); the outliers; the change report |
   | Publish | Data Merge, Repeat with data (data ADR 571), the batch plan and its runs, Record flow pagination |

   With no source yet the workspace opens at Connect source, else at Bind fields. A step whose
   parts need a query and has none says so and leads to Connect source.

2. **One Bindings and one Dataset instance across the steps.** The workspace mounts the Bindings
   and Dataset panel components once and passes them the step (`step`): a step change keeps the
   record shown, the outliers found and the rows read. The Bindings component reports the facts
   the step states are read from (`onFacts`). A part's own "go to" button changes the step (`go`)
   rather than opening a panel. Without a step, the same components are the docked panels,
   unchanged.

3. **A command asks for a step.** Every command, menu row and import that raised a data panel now
   opens the workspace at that panel's step: Data ▸ Data sources… and an import at Connect source;
   Data ▸ Data query… at Choose records; Object ▸ Insert data binding… and "Bind to data…" at
   Bind fields; Apply a data set without a name at Preview variants; Merge records with no query
   and Repeat with data with no group at Publish. The Data menu has one owner per row: the host's
   one row, Data ▸ Data workspace…, shows the workspace (the panel-show command the shell mints
   for every panel); paged.data files the steps' rows itself (Data sources…, Data query…), and the
   binding verb once, under Object.
   The request lives in one store per activation (`stepRequests`), so two editors on a page never
   steer each other's workspace. The data-binding edit context names the workspace.

4. **Data layout.** Its right dock is the workspace, its left the Pages panel (the pages the data
   fills). Its toolbar carries one pill, Data workspace, which raises it; the three pills that
   raised three panels are gone. The panel rail's Data entry and the solo paged.data profile open
   the workspace.

5. **The panels stay registered for now.** The six React panels and the Data objects schema panel
   keep their ids (the Window menu, embedders' layouts, the journeys that open them by id) until
   the workspace holds every part still to come: the output scope with its two counts (Choose
   records), the record navigator as PM-0023 names it (Preview variants), the binding inspector
   that replaces Data objects (Bind fields), the review list (Validate) and the output dialog with
   sign-off (Publish). Then their ids go, and the specs that open them move to the workspace.

## Consequences

- One surface for variable-data work: the toolbar, the Data menu, the rail, the commands and the
  edit context all lead to it, and the step they lead to is the panel they used to raise.
- The docked panels and the workspace are the same components; a part changes in one place.
- Activation registers one panel more (the boot budget's host calls: +1).
- The bundle's tests name the workspace where a command opened a panel; the step a command asks
  for is asserted where the workspace renders (`test/panels.dom.test.tsx`).

## Amendment (2026-12-15): the output scope

Choose records opens with the output scope (`panels/output-scope.tsx`): the query the output
reads, a query or a view of one (data ADR 568, "lighting — a view of products"), and two counts,
the records of what it is drawn from and the records in the output ("8 records in products · 2 in
the output"; a query that is no view: "8 records, all in the output"). The choice is the
session's (`setOutput`, `outputQuery`, `src/output.ts`), kept in memory like the stepper's record:
the Bindings panel's "Records from" and the Dataset panel's query show it and set it, and Data
Merge, Repeat with data, the batch plan and their typed commands read it when no query is named
(the first query until one is chosen). A production run names its own records.

## Amendment (2026-12-15): the binding inspector

Bind fields opens with the binding inspector (`panels/binding-inspector.tsx`): the bindings placed
in the selected frames, found through the session's `placements` (the labels and facts, then a
property binding's selector), each with its kind and query, its sync state, and its value at the
record Preview variants shows (`evaluateAt`, a read). It edits what a binding reads (the
expression; a rule's condition), a property binding's missing policy (keep the last value, clear,
the default, an error), pins, unpins and accepts the source, and removes the binding. Every edit
goes through the object model (`host.objects`, `plugin:media.paged.data/binding/<id>`), the path
the Data overview panel, scripts and the command line take, so it is one undo step and a refusal
is shown with its reason. With nothing selected it says so; a selection with no binding points to
the builders below and to Bind to data… on a property.

What the Data overview panel still holds beyond the workspace is the object model's raw rows of
each kind (a query's SQL and shape, a binding's target, path, coercion and definition): it stays
registered as the object model's view until the old panel ids go.

## Amendment (2026-12-15): the review list

Validate opens with the review list (`panels/review-list.tsx`): what a refresh would change (data
ADR 570, `reviewRefresh`, a read) and what the placed content may get wrong (data ADR 564, the
data door's `issues`), in one list grouped by cause, record, field or page (a page item's page
from one read of the scene tree). Show goes to the frame's page and selects the frame. The
workspace keeps the grouping and the item last shown while the user leaves Validate to fix it, so
the list comes back where they were, read afresh. The list decides nothing: accepting, keeping or
deferring a change stays in the refresh review below it.

## Amendment (2026-12-15): the output check; sign-off waits for a door

Publish opens with the output check (`panels/output-check.tsx`): the records the output reads
(the output scope, with a way back to Choose records) and the publication contract as the engine
checks it (`doc.preflight({ profile: "contract" })` through `host.model`, engine ADR 1384, the
check `paged preflight` and a data run make): no contract, its approval (approved, in review and
by whom, changes requested, not approved), and the problems that block the output. Without a
contract nothing blocks it but the problems. Approving is the publication contract panel's (editor
ADR 1236): the check opens that panel (`host.shell.openPanel`) rather than approve a second way.

Sign-off as PM-0023 D7 and the owner's decision of 2026-12-14 have it (approval per contract,
self-approval recorded as such, a second person where the contract asks for one, the approved
state kept as a library release with the run's inputs) is not reachable from a module today: the
public contract has no door to write the publication contract or to make a release, and no
identity of the person approving. It comes with that door (an extensions record and a plugin-sdk
version), implemented by the editor over the one approval and release it already has.

## Amendment (2026-12-15): the inspector binds with a field, rules, a map or an expression

The binding inspector's form (`panels/bind-form.tsx`) offers what the shell's bind popover offers
(editor ADR 292): a field of the query, rules (first match wins, else a value), a map of the
field's values, or an expression, each compiled by the one compiler both now share
(`platform/shared/helpers` `bind-expr.ts`) and written as the binding's expression through the
object model. A rule's condition is an expression only.

The inspector shows a variable binding's display format with the editor the Bindings panel's list
uses (`panels/format-editor.tsx`, one component for both): the pattern and the binding's locale,
applied through the session and previewed at the first record.

With one item selected, the inspector shows what of it a binding can reach (`panels/bind-targets.tsx`,
the object model's schema of the item): the properties a binding can set, one of which Bind…
starts as the draft Bind to data… starts (finished by the Bindings part below), and the others with
why not: read only, computed from other properties, or not open to data.

## Amendment (2026-12-15): the six panel ids go

Decision 5 kept the six React panels registered until the workspace held every part still to
come. Every part those panels held is now a part of a step, and what is still to come (sign-off at
Publish) was never in any of them; keeping the ids only showed the same parts twice, the workspace
and the old panel side by side, once a command had opened the workspace. So the six ids go:
`media.paged.data.panel.sources`, `.bindings`, `.dataset`, `.query`, `.templates` and
`.pagination`. paged.data registers the workspace and the Data overview.

- Each old id is deprecated with the workspace as its replacement (`deprecated-ids.json`, 0.91.0 to
  0.93.0, PM-0013 amendment 2): a host's profile or feature set that names one is read as the
  workspace, and a user's saved dock layout (`paged.cockpit.v1`) opens the workspace in place of
  the old tab (the shell's `PANEL_RENAMES`, filled from the deprecations), never an "unavailable"
  tab. The Data menu's Bindings… and Dataset preview… rows leave the same way.
- The Data overview's rows open the workspace at the step where each kind is made, through
  paged.data's command for it (sources at Connect source, queries at Choose records, bindings at
  Bind fields, data sets and variables at Preview variants); the editor's Data panel's first two
  steps do the same.
- A part's "go to" buttons go to a step only; mounted on its own (a test) a part shows every part
  and steers nowhere.
- The workspace mounts several parts at once, which made two engine boots overlap (the dataset
  part asking for its locales while an import booted the engine): the session now boots one engine
  at a time, a caller during a boot waiting for that engine.
- The Data overview stays registered as the object model's view of every data object (a query's
  SQL and shape, a binding's target, path, coercion and definition). Whether it folds into the
  workspace as well is open.

## Amendment (2026-12-16): Publish signs off; the Data overview stays a panel of its own

The door the output check waited for is there (extensions ADR 1114). Once the contract is met and
not yet approved, the check shows Sign off instead of the way to the contract panel: the host asks
the person ([ADR 1246](1246-signing-off-is-one-question.md)) with the number of issues the data
still has, and the check says who signed and what was released, or why not. Setting a contract up
and reading what blocks it stay the contract panel's.

The open question above is decided: the Data overview does not fold into the workspace. The
workspace is the order of the work, the overview the list of everything the document's data holds.

Bind fields has a second part that follows the selection, **Text for one record**
(`panels/kept-text-section.tsx`, data ADR 571 as amended 2026-12-16): what the selected copy,
catalogue page, table or record flow shows of one record, field by field, with Keep and Use the
data's. The binding inspector says what is bound; this part says what one record reads.

## Amendment (2026-12-18): one step selector in a narrow dock (Direct Layout 30.01, see ADR 1248)

Six tabs wrap into three rows in a narrow dock. Below 560 px the workspace shows one step selector
in their place (`panels/step-selector.tsx`): the step and its place ("Step · 2 of 6"), Previous and
Next naming their steps, and a list of every step with its state; a wider workspace keeps the six
tabs. The step a command asks for is the same either way.

Open, and the reason 30.01 is not claimed: the brief's filter that recalculates at once and the one
record selection that preview, validation and merge share need the query result as a reference
(`QueryResultRef {query, revision, keys[]}`, Direct Layout R06) from data-js, and overrides that
survive a reordering of the source rows need the engine's record keys. The six steps in the wide
control bar (the Data mode's toolbar) wait for that sequence too.

## Amendment (2026-12-18): the way back to the overview (Direct Layout 30.02)

An Open row action of the Data overview passes its object's address with the step command
(Import data, Edit query, Define binding, Apply data set). The step it opens names that object at
the top of the workspace (`panels/overview-return.tsx`); for a binding it says what it reads ("Reads
unit_price from in_stock") and the frame it is placed in with its page, and **Show frame** goes to
that page and selects the frame, so the binding inspector shows the mapping. **Back to overview**
selects the row again and opens the overview with the focus on it (`openPanel(id, { focus })`,
extensions ADR 348 amendment 4): the dock kept the overview's search and scroll, and the focus
lands on the row the user left even when the search shows another binding of the same field. The
overview's five lists each have a search ("Find a binding").

The step a menu row or the palette opens shows no way back: only an overview row passes an
address. Claim: `DL-30.02` in `apps/canvas/test/data/overview-return.dom.test.tsx`.
