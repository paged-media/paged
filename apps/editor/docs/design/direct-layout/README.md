# Paged 1.0 · Direct Layout

**Illustrated design and implementation brief**

Professional desktop publishing in a browser · Editor, modules and embedded experiences

**Design decision** — Keep the full-width control bar, stable tool positions and simultaneous docks. Make the active target visible in each place a designer can change it. Give people a way to see the consequences of an edit before it affects the rest of the publication.

The headline on page 6 is the test. A designer should be able to tighten the lines of *The shape of paper*, see that this is a local change, inspect the eleven other uses of the same style, preview an update and return to the exact four words. The tools for doing all of this should stay within reach while the spread remains visible.

## 01 · The reference workspace

### Light · Direct Layout

> Screen `direct-layout-light.png` (design archive): Light Direct Layout with Pages, Layers, Styles, Paragraph and Swatches around the selected four-word headline. The bar shows local leading of 106 pt.

### Dark · Direct Layout

> Screen `direct-layout-dark.png` (design archive): Dark Direct Layout with identical artwork, selection and geometry. The document whites and red paper sculpture are unchanged.

**What is fixed** — These two renders are the visual reference for the main workspace. Use the same geometry, panels, fields and document in both. The light image matches the approved refined reference exactly. Each file is 3360 × 2100 pixels for a 1680 × 1050 CSS pixel viewport. Measure in CSS pixels. Do not double the dimensions of the editor.

**What is proposed** — The rest of the book specifies interactions and detailed component views derived from that reference. A full-height specimen shows how a panel works when expanded. Its footer, title and focus treatment depend on the task. The five groups in the reference remain the default dock composition. Do not add a large confirmation button to every live inspector. A compact specimen of a long dialog or grid represents its control column. Give comparisons, tables and previews the width they require.

**Evidence** — The inventory is pinned to [paged-media/paged at 41efd74](https://github.com/paged-media/paged/tree/41efd746a602ed4b99b078126197eb816d9a477e). It includes 103 Window destinations from the earlier editor inspection, five developer registrations and 45 further panels from eight modules. A separate set of studies covers the shell, menus, toolbars, tools, reusable controls, settings, dialogs and embedded states. Each study has its own interaction rule and acceptance test. These are browser screenshots of proposed interfaces. The examples, names, page counts, proof results and publication data are illustrative. The tests are for the implementation team to run.

### Reading routes

- **Design review** — Compare the two workspaces. Read the five tasks in section 02. Then look at the narrow workspace and the proofing rules before discussing decoration.
- **Editor implementation** — Start with the shared editing rules and the implementation sequence. Take a single feature all the way through bar, inspector, keyboard, search and undo. Use the source link and acceptance test on each sheet.
- **Panel owner** — Find the current name in the catalogue. The proposed home explains where a user would find the feature. Retain the old name as a searchable alias.
- **QA or accessibility** — Begin with the release gates. Repeat each relevant study with keyboard, long localized labels, reduced motion and a restricted host. Record failures separately from untested cases.

| Section | Contents | Studies |
|---|---|---|
| 02 | [Five tasks that define the experience](#02--five-tasks-that-define-the-experience) | Overview |
| 03 | [Layout, navigation and space](#03--layout-navigation-and-space) | Overview |
| 04 | [Visual system and reusable controls](#04--visual-system-and-reusable-controls) | Overview |
| 05 | [How capabilities enter the workspace](#05--how-capabilities-enter-the-workspace) | Overview |
| 06 | [Delivery and release gates](#06--delivery-and-release-gates) | Overview |
| 07 | [Workspace interactions](#07--workspace-interactions) | 12 |
| 08 | [Menus and contextual actions](#08--menus-and-contextual-actions) | 18 |
| 09 | [Contextual toolbars](#09--contextual-toolbars) | 77 |
| 10 | [Tool rail and flyouts](#10--tool-rail-and-flyouts) | 21 |
| 11 | [Shared controls](#11--shared-controls) | 38 |
| 12 | [Settings and stored choices](#12--settings-and-stored-choices) | 32 |
| 13 | [Dialogs and recovery](#13--dialogs-and-recovery) | 25 |
| 14 | [Embedded editors](#14--embedded-editors) | 12 |
| 15 | [Workspace panels](#15--workspace-panels) | 8 |
| 16 | [Styles and shared definitions](#16--styles-and-shared-definitions) | 7 |
| 17 | [Type and tables](#17--type-and-tables) | 17 |
| 18 | [Object and layout](#18--object-and-layout) | 24 |
| 19 | [Color and swatches](#19--color-and-swatches) | 11 |
| 20 | [Interactive and reading order](#20--interactive-and-reading-order) | 4 |
| 21 | [Preflight and output](#21--preflight-and-output) | 11 |
| 22 | [Utilities and diagnostics](#22--utilities-and-diagnostics) | 21 |
| 23 | [Developer surfaces](#23--developer-surfaces) | 5 |
| 24 | [Draw module](#24--draw-module) | 13 |
| 25 | [Image module](#25--image-module) | 5 |
| 26 | [Doc module](#26--doc-module) | 6 |
| 27 | [Web module](#27--web-module) | 2 |
| 28 | [Slide module](#28--slide-module) | 12 |
| 29 | [Publish module](#29--publish-module) | 1 |
| 30 | [Data module](#30--data-module) | 2 |
| 31 | [Sheet module](#31--sheet-module) | 4 |
| 32 | [Interaction state matrix](#32--interaction-state-matrix) | Appendix |
| 33 | [Command migration](#33--command-migration) | Appendix |
| 34 | [Configuration inventory](#34--configuration-inventory) | Appendix |

## 02 · Five tasks that define the experience

### Tighten one headline, then change the style

1. Click the headline frame. Show frame handles, dimensions, the current reference point and **Frame** as the target. A second action enters text. A text caret and a selected range must have different labels.
2. Select the four words. Show a text highlight, **Headline · 4 words**, paragraph style **Feature title** and a stable group for size, leading, tracking and kerning. Hide frame resize handles.
3. Scrub leading from 112 pt to 106 pt. Show a temporary baseline bracket. Keep the text readable at all times. Update the bar, the relevant inspector and the local override row from the same draft. Escape restores 112 pt. Release creates one undo entry.
4. Keep **Local** visible. **Reset leading** removes only this property. If tracking is also locally set to −20, leave it in place. A caret change must say whether it affects inserted text or the paragraph.
5. Choose **Edit style…**. Count uses and overridden properties separately. In the worked example, 12 uses on eight pages include one preserved override. The set of changed pages can extend along a thread. Compute it from composition. During calculation show **Checking affected pages…**.
6. Review page 18, then cancel. Restore the original document, page, zoom, selected words, dock tabs, scroll and pending field. On commit, update the shared definition atomically. One Undo restores the previous definition and dependent layout.

> Screen `in-context-impact-light.png` (design archive): Style impact review on the light workspace. Eleven uses follow the definition and the headline retains its local leading.

> Screen `in-context-impact-dark.png` (design archive): Dark style impact review with the affected-page action and preserved override.

**Engineering detail** — Track a selected range by document, story and resolvable character positions. Store its revision with the preview. If another edit invalidates the range, stop the pending action and offer **Review selection**. Never apply the draft to whichever object happens to be selected when a response arrives.

### Find a feature by its publishing name

The designer needs fractions. They may know the typographic term and have no reason to know its location. Search menus, panel names, fields, aliases, relevant document targets and help locally. Keep explicit AI requests separate. Search should remain useful offline.

> Screen `in-context-find-light.png` (design archive): Light workspace command search for fractions, showing a control, a shared style, a glyph and a help result.

> Screen `in-context-find-dark.png` (design archive): Dark workspace command search with a distinct secondary action to pin the field to the text bar.

- **Reveal control** opens Character → OpenType, expands the correct section, scrolls it into view and moves focus to Fractions. It leaves the characters unchanged. **Pin to text bar** stores a preference for this context.
- When the font lacks the feature, explain that at the result. Offer the glyph browser when the font contains suitable glyphs. Do not silently substitute a font or insert a different character.
- Show a command's destination, shortcut and disabled reason when the user is allowed to see it. Remove commands excluded by the host from search, recents and pins. Return to the previous selection on Escape.
- When the designer invokes the field repeatedly, keep its position stable. Offer a pin after an explicit action. Do not rearrange controls based on frequency.

### Move through a long publication without making edits

The designer loads a text out-port on page 6, visits page 11 and continues the story. While loaded, the bar reads **Continue story from p. 6**. The status area says **Click a frame or draw one · Esc to cancel**. Page thumbnails, rulers, zoom controls, dock headers, menus and host chrome can navigate safely. Only a valid canvas target may complete the thread. After placement, highlight the destination and report remaining overset.

Use three independent concepts. The **viewed spread** follows the camera. The **page selection** governs duplicate, reorder and delete. The **object selection** governs edits on the page. A different symbol and accessible name identify each. A page range selected for deletion must remain visible in the confirmation even if the user has scrolled elsewhere.

For a finding on page 47, provide **Back to headline · p. 6**. Store the location before each deliberate jump. A trail includes document, page identity, zoom strategy, viewport anchor, active editing scope, caret or object selection and the originating query. Exclude incidental scrolling. If a location was deleted, go to the closest surviving context and say what changed.

### Edit the contents of a frame

A photograph has at least three meaningful targets. **Frame** changes page bounds. **Placement** moves, fits or crops the linked content within those bounds. **Edit image** enters pixel editing with a named layer, mask and dirty state. Give each a distinct cursor, handle shape and breadcrumb. Retain the exact zoom of the parent spread.

A vector frame follows the same entry and return pattern. Enter Draw, adjust the stroke and keep Layers visible. If Stroke already exists in a pinned group, reveal it there. Add a contextual group only when needed. On exit, remove only temporary groups the user never pinned. Keep their saved arrangement available on the next visit.

| Situation | User-facing action | Recovery |
|---|---|---|
| A linked image has moved | Locate the file and preview the match, effective resolution and affected uses | Cancel leaves the link and crop unchanged |
| A layer is locked | Show the owner of the lock and **Reveal layer** | An authorized user can unlock it explicitly |
| A module has a draft | Name the frame and distinguish **Apply to document**, **Save a copy** and **Discard** | A failed apply retains the draft and original link |
| A module is absent | Explain which capability is missing and which operations remain available | Preserve its raw content and layout when saving |
| An asynchronous preview returns late | Check document, frame, target, request and revision | Ignore superseded results without changing the active tool |

### Approve a publication for output

**Layout checked**, **PDF checked** and **File written** are different claims. The status strip may show *No layout issues* after layout checks. An export job must name its format, profile, range, data set, link state and document revision. A stale check becomes **Changed since check** immediately. A worker finishing an older job cannot turn the new state green.

The export decision fits above the fold. Show **PDF/X-4 · All 96 pages · 3 mm bleed · PSO Coated v3** with the actual current values. Let the user expand marks, images, fonts, profiles and accessibility settings. Each warning offers a location and a next step. Disable only actions that cannot safely proceed. Explain who can override a policy and record the reason.

After export, report the actual file or download action, page count, checked revision and remaining warnings. Browser download initiation alone cannot confirm that a file was written. Preserve the editable document destination when writing PDF, IDML, SVG, image or presentation copies.

## 03 · Layout, navigation and space

### The working arrangement

| Region | Fixed responsibility | What can adapt |
|---|---|---|
| Main header · 48 px | Paged identity, ten menus in familiar order, search, workspace and Export | Consolidate low-priority menu roots into a visible More menu before clipping |
| Control bar · 76 px | Target first, then style or preset, values, operations and Customize | Collapse whole groups in a stable order. Keep the focused edit available |
| Tool rail · 54 px | Select, direct select, page, type, frame, geometric and drawing families, navigation, paint and settings | Offer a second column and named tool groups as preferences |
| Left dock · about 246 px | Pages above Layers. Masters, Stories and document navigation close by | Each group owns its tabs, height and scroll. A split remains available while editing |
| Middle | Document tabs, save state, Undo, Redo, Proof, rulers, page and pasteboard | Fit the selection on request. Preserve a manual zoom and page anchor |
| Right dock · about 314 px | Styles, Paragraph and Swatches. Reveal task-specific detail in the matching group | Allow side-by-side inspection or a wider view for comparisons |
| Bottom shelf · about 40 px closed | Preflight, Links, Data, Find results, navigation, zoom and fit | Open long lists and comparison results above it without replacing the spread |

A panel's title is a drag handle and a tab. Its **+** control always means **Add panel to group**. In the content area, use a named creation action such as **New paragraph style**. The pin keeps a panel open. A separate action, **Lock to this object**, stores a target identity and displays a lock beside its name. If the object disappears, show **Target removed** with **Follow selection**. Never quietly edit another object.

**Docking** — Start dragging only after movement clears a small threshold. Preview valid targets with an insertion line and a label such as *Right · below Styles*. Escape restores the original position. Support the same destinations from **Move panel…** and the keyboard. Resizing uses a separator with an accessible value and arrow steps. Respect minimum sizes. A closed panel returns to its last group. A reset previews the exact layout changes, preserves documents and offers recovery.

**Persistence** — Store active tabs, sizes, panel order, pins, collapsed sections, tool groups and optional density by workspace and profile. Scope document-specific selections and locks to the open file. Separate temporary width collapse from a user's intentional closure. When the original width returns, restore only the groups hidden automatically. A missing plugin must not erase the user's configuration for next time.

### What changes on a laptop

| Tested CSS viewport | Inside rulers | Fitted spread | Visible adjustment in the reference study |
|---|---|---|---|
| 1680 × 1050 | 1043 × 821 | 964 × 681 | All five groups and the full type bar |
| 1440 × 900 | 852 × 691 | 774 × 547 | Kerning and OpenType move into More |
| 1366 × 768 | 778 × 567 | 723 × 511 | Swatches collapses to a labeled row |
| 1280 × 720 | 715 × 519 | 658 × 465 | Fill joins More and the file switcher condenses |

> Screen `laptop-light.png` (design archive): Laptop layout at 1366 × 768, light, with compact document controls and collapsed Swatches.

> Screen `laptop-dark.png` (design archive): Laptop layout at 1366 × 768, dark, showing the same editing scope.

Measure the available editor root with its real fonts, locale and zoom. Treat the table as reference measurements of one English mockup. A width-only rule misses short windows and large interface text. Work from required control widths. First remove optional samples and secondary readouts. Next move complete low-priority groups to More. Then collapse the least essential unpinned panel, leaving a named entry. Preserve the active edit, target, Undo, navigation and a route to every displaced action.

For sustained copy editing on a laptop, offer **Fit selection** and **Return to previous view**. Fit-spread mode can recompute scale as the docks resize. In manual zoom, keep the same point on the page under the same point in the remaining canvas. If a dock would obscure a drag destination, show a transient open destination and close it when the drag ends.

### Check the interface against a quiet page

> Screen `text-spread-light.png` (design archive): Light workspace around a text-led publication. The neutral dock edges and restrained toolbar leave the page visually dominant.

> Screen `text-spread-dark.png` (design archive): Dark workspace around the same text-led spread.

Use this quieter spread alongside the red paper image when assessing contrast. The page's visual weight varies far more than that of any toolbar. Use the same family of surfaces for bar and panels. Reserve a stronger dark surround for an explicit proofing choice. Keep paper, placed imagery, channel previews, swatches and print values independent of the interface palette.

## 04 · Visual system and reusable controls

### Depth and color

Use one contact shadow on a docked group, no bevel on inputs, and a distinct higher shadow for floating windows. A group must still read as a unit with shadows disabled. The main separation comes from the gap and perimeter. The active tab uses a short two-pixel underline. A focus ring belongs to one control. A light row tint can appear simultaneously in Pages, Layers and Styles.

| Semantic role | Light | Dark | Application |
|---|---|---|---|
| Dock bed | `#E5E7EA` | `#191A1D` | 6 px gutters between groups |
| Panel | `#FFFFFF` | `#2B2C31` | Body and lists |
| Header | `#F7F8FA` | `#26272B` | Dock tab row and quiet footer |
| Control bar | `#ECEEF1` | `#303136` | Continuous strip with group separators |
| Primary text | `#1B1D22` | `#F2F3F6` | Titles, values and active tabs |
| Secondary text | `#505863` | `#C1C6D0` | Labels, units, count and source |
| Field | `#FFFFFF` | `#202125` | Editable surface |
| Field outline | `#85858E` | `#848891` | Actionable boundary, distinct from decoration |
| Group perimeter | `#C4C8CE` | `#414349` | Structural separator |
| Focus and links | `#2149D8` | `#A7BFFF` | Keyboard ring and navigation |
| Selected reference | `#EAF0FF` | `#344A76` | Linked rows across the workspace |
| Selected tool | `#244CD7` | `#315FDF` | Filled target with white text |
| Warning text and bed | `#953912` on `#FFF2DF` | `#FFCC98` on `#462D1F` | Include an icon and recovery instruction |
| Verified text and bed | `#086E53` on `#E6F4EF` | `#94E6CE` on `#1B3E38` | Show revision and verification scope |

Apply these roles through the [existing theme system](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/styles/theme.css). Preserve saved Light or Dark choices. Introduce System as an explicit setting. Keep high contrast, density, UI scale, pasteboard brightness and proof rendering independent. For a selected dark row use pale text such as `#E3EBFF`. At rest a blue label is a link or a meaningful value state. Avoid accent-colored section headings.

### Type, geometry and icon grammar

| Element | Specification for the reference density |
|---|---|
| Interface | IBM Plex Sans, 400 for description, 500 for controls and 600 for hierarchy. Use a localized fallback with matching metrics |
| Menu or primary value | 14–15 px, 18–20 px line height. Keep the unit, minus sign and decimal together |
| Field label or count | 13 px, 17 px line height. Use 12 px only for secondary annotations |
| Panel heading | 14–15 px semibold, 38 px row, 12 px horizontal inset |
| Numeric fields | Tabular numerals, 32 px control height, 4 px radius, 8 px inside padding |
| Panel | 5 px corner, 1 px perimeter, 12 px inner margin, 8 px vertical gap, 10 px between paired fields |
| Menus and detached surfaces | 6–10 px corners and one external shadow. No nested raised cards |
| Icons | Lucide-style outline, 16–18 px in panels and about 20 px in the rail, consistent optical weight. Keep the glyph inside a larger hit area |
| Artwork and samples | Newsreader for this publication, actual document fonts for style previews, Plex Mono for code. Never force document fonts into the UI |
| Pointer and touch | Aim for a 28–32 px pointer target in dense areas. Aim for 44 px on touch layouts. Increase space for close, delete and resize controls |

Redraw DTP-specific icons as a family. A frame crosses the interior, a shape is solid or edged, a content target has an inner outline, and a text selection includes a caret. Distinguish frame and content paint, linked and embedded assets, overset and missing links, parent page and page instance. Use a corner triangle only for a tool family, a down chevron for a chooser, a diagonal arrow for opening more detail and an ellipsis for additional commands. Every icon-only action needs a stable accessible name and its actual shortcut in the tooltip.

### Numeric and selection behavior

| Input | Processing | Visible result |
|---|---|---|
| `12 mm` typed in a point field | Convert once to canonical document units. Preserve precision beyond the displayed value | Show the converted value and retain the user's chosen display unit |
| `+2 mm` on mixed widths | Apply a relative delta to each eligible original width | Preserve the differences. State how many objects change |
| An absolute value on a mixed property | Replace that property for all eligible targets | Leave unrelated properties intact and name skipped locked objects |
| A negative coordinate | Treat an explicitly signed coordinate according to the visible entry mode | Give a preview for ambiguous absolute versus relative expressions |
| A comma decimal in German | Parse using the active locale. Arrow stepping starts from canonical data | Keep scale and signs correct through blur, copy, reopen and undo |
| An invalid expression or value | Retain the draft and identify the problem beside the field | Leave the publication at the last valid value. Escape restores it |
| Dragging a label | Capture the pointer, preview continuously and allow fine adjustment | One history entry on release. Cancel on Escape or a lost target |

A mixed value has a named state. Blank, zero, inherited, unavailable and mixed each have a separate representation. Display the source of inherited and bound values and the consequence of detaching a link. When multiple targets are involved, state whether the edit affects the group bounds, each object or the contents of each frame. Keep the same transform origin in the bar, inspector, keyboard and drag operations.

### Keyboard, accessibility and feedback

- Keep F10 entry, arrow navigation, typeahead, submenu return and Escape. Restore the exact invoking control. Let Tab traverse groups and the active field. Provide a configurable panel-hide shortcut outside text entry. Never consume a typed letter while composing text or entering a formula.
- In a list or tree, distinguish focus from selection. Arrow keys move the active row. A separate action edits, applies or navigates. Space toggles a checkbox. Shift extends a range. Supply menu equivalents for drag, resize, reorder and color picking.
- Use visible focus on every surface, explicit names for range sliders and spin buttons, and concise announcements for saves, failed validation and page changes. Avoid announcing every intermediate scrub position. An invalid field keeps its instruction available after a toast disappears.
- Target at least 4.5 to 1 contrast for normal interface text and 3 to 1 for essential control boundaries. Verify combinations in actual states, with forced colors, browser zoom and low-contrast art. Use a dual light/dark outline for handles on the page.
- Animate a small disclosure for roughly 100 ms and a deliberate page jump for up to 180 ms. Locate the destination without animating every page in between. Under reduced motion show the final state and a persistent locator. Direct manipulation should follow the pointer immediately.


## 05 · How capabilities enter the workspace

### One route to each decision

Keep the ten menu roots and their order. Group actions by what happens to the publication. File handles opening, saving and delivery. Insert starts content. Object handles the selected item. Type acts on text and stories. Layout manages the publication and guides. View controls rendering and navigation aids. Plugins remains the permanent directory for additional modules. Window manages panels and workspaces. Help makes commands and learning searchable. Edit owns history, clipboard, selection and find. The command appendix maps each captured first-level label.

Opening a different kind of frame changes the available tools within the same surrounding layout. Leave the parent publication visible in the breadcrumb. Use a short contextual menu for the current editing surface. Keep unavailable actions visible with an explanation when a suitable target would enable them. Hide actions that a host or release profile forbids. A developer-only entry should never leak into a customer's recent items.

| Work in progress | Persistent context | Controls that may change | Exit condition |
|---|---|---|---|
| Direct Layout | Pages, Layers, current spread | Type, geometry, placement, fill and effects | Stay on the publication |
| Story or Doc | Originating story, selection and fit | Paragraph, change tracking, fields, references | Restore the same insertion point and identify import limits |
| Draw | Original frame, object tree and zoom | Nodes, shape operations, brush, repeat, appearance | Resolve any outstanding preview and return to the frame |
| Image | Frame, media source and original placement | Layer, selection, mask, brush, adjustments | Resolve the pixel draft separately from exporting a copy |
| Web | Frame and named source draft | Code, inputs, media, overflow and rendering checks | Confirm which draft was saved to the publication |
| Sheet and Data | Workbook, table, range or saved query | Cell formula, schema, binding, record scope, output | Confirm source, record IDs, placed range and result revision |
| Slide | Deck, slide identity, notes and masters | Shapes, layouts, animations and timing | Undo at deck scope and preserve the original selection |
| Publish and prepress | Job, range, profile and revision | Placement, validation, conversion, output and report | Report exactly what was checked, changed or delivered |

### Decide where a capability lives

| Question to ask | Primary interface | Example |
|---|---|---|
| Does the next pointer gesture depend on it? | Tool family with a visible active variant | Pen, Add point, Convert point |
| Is the value changed many times while looking at the page? | Contextual bar with a matching inspector field | Leading, tracking, stroke, fitting |
| Is it a collection people consult throughout the session? | Persistent dock tab | Pages, Styles, Swatches, Links |
| Does the action configure one selected definition? | Details beside that definition and a return path | Gradient stops, condition options |
| Does the change need comparison across many items? | Wide editor or resizable shelf | Style impact, relinking, query results |
| Is it a reversible personal choice? | Searchable Settings with visible scope | Density, units, shortcut or tool defaults |
| Could it replace data, create cost or change shared output? | Staged decision with explicit target and recovery | Replace, merge, approve, send to host |

### How to keep an advanced bar predictable

Fill the bar from a deterministic order. Resolve the host's available capabilities, then the active document, edit context and target. Add intentional user pins for this context. Reserve space for the active field and its controls. Allocate remaining slots by stable task priority. Keep displaced controls in More in the same order, with a count and a path to the full group. Freeze the arrangement while a pointer is down, a value is being typed or a picker is open.

Each contributed control should declare its stable identity, label, icon, permitted contexts, group, canonical property or command, type, unit policy, availability reason, minimum useful width, priority, expanded surface and search aliases. Let a module provide a specialized editor for a curve, image mask or range without taking ownership of the entire shell. A contribution that fails should disable just that surface, retain the document and expose a retry or diagnostic route.

### The left rail and contextual menus

Primary click uses the displayed variant. The family corner, a hold or a keyboard action opens alternatives. Show the selected tool's name and shortcut. Escape closes without changing the tool. A temporary hand tool should resume the prior tool when released. Space inside text entry inserts a space. Unavailable variants cannot become the last-used tool.

A right-click acts on the hit target. If that target belongs to a selection, keep the full selection and state the count. If the target is distinct, make the prospective target clear before any command runs. Include **Select object here** for overlap. A text range, a table cell, a photograph, a page and the pasteboard require different first actions. Keyboard invocation should use the current target and return focus on dismissal.

### Embedded editors

[Embeddable Paged](https://paged.media/embeddable-editor/) needs the same typography, input behavior, validation and preview fidelity. The host chooses the task, role and final handoff. The customer should see product language. A template author needs **Preview as customer** against the exact resolved capabilities and a disposable copy. The form, proof, price and receipt must all identify the same job.

| Available editor width | Customer experience |
|---|---|
| At least 960 px | Proof with a 320–360 px form when both remain legible. Let the host own product navigation and totals |
| 720–959 px | Prefer the active task. Keep proof and form adjacent only where actual translated labels fit |
| 480–719 px | One surface at a time with Show preview, review and a route back to the field |
| Under 480 px or very short | Form first. Open proof at fit, allow accessible zoom and preserve the active field above the software keyboard |

**Integration rules**

1. Resolve the profile and role before showing tools. An unknown profile must open a restricted error state. Apply the same permissions to shortcuts, context menus, drops, API requests, pins and search.
2. Keep the requested job distinct from the active document. Validate each initial field and show rejected values. Ignore late replies from the previous job. Confirm readiness only when the intended document and inputs agree.
3. The editor owns field validation, typography, overflow, crop and proof. The host owns authentication, allowed storage, quantity, localized price, basket, navigation and delivery. Only the owner of the actual save may claim success.
4. Associate the proof with a specific document, input revision, page set and product. Recheck after edits. Use one primary completion action. On an uncertain response, verify the existing request before resubmitting. A confirmed receipt must identify the accepted quantity, price and proof.
5. Test two sibling embeds. Keyboard actions, undo, focus and data belong to the correct instance. Closing a panel must leave the parent dialog open. Validate message origin, source and shape against the configured host. Provide a visible recovery path for missing handlers and denied storage.

## 06 · Delivery and release gates

### Build in vertical slices

| Order | Work to land | Evidence required before widening rollout |
|---|---|---|
| 1 · Protect the publication | File identity, selection, locale, transform origin, draft transactions, output revision | Pass the release gates below on the existing and redesigned surfaces |
| 2 · Establish common controls | Theme roles, field semantics, icon names, focus, keyboard and read-only state | Compare a number field in toolbar, inspector, dialog and embed. All reach the same document operation |
| 3 · Deliver the reference scene | Enable the shell, docks and contextual bar for text and frame selection first | Match both reference workspaces. Complete local edit, shared preview, reflow visit, cancel and undo |
| 4 · Migrate live surfaces | Move individual fields and panels by stable ID, preserving aliases, menus, pins and keyboard routes | Each migrated capability passes its sheet and a cross-surface test. Missing plugins retain their state |
| 5 · Extend to modules and hosts | Apply entry, draft, exit, job and host contracts to all eight modules and customer profiles | Switch contexts under load, retry failure and return. Restricted operations remain unreachable |
| 6 · Release candidate | Compare real documents at multiple sizes, themes and locales, then run comparative usability sessions | No lost work, unintended writes, hidden required action, false clean state or inaccessible completion route |

Keep the previous saved layout readable during rollout. Migrate by ID on a copy, retain unknown fields for inactive modules and record a layout schema version. A failed migration falls back to a recoverable default layout. A rollback must reopen the document and previous arrangement. Keep preference migration separate from the publication format.

Use the [shell](https://github.com/paged-media/paged/tree/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src) for chrome, responsive layout and focus. Connect the [canvas registrations](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/built-in-panels.tsx) to the same selection and command resolution. Extend [panel-kit](https://github.com/paged-media/paged/tree/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src) and [input components](https://github.com/paged-media/paged/tree/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs) before building panel-specific variants. A direct designer-to-developer handoff includes the exact screen, named target, proposed home, component family, source anchor, failure case and test.

### Stop-release tests

These cases translate risks from the earlier review into testable requirements. Run them against the candidate build. They are separate from screenshot geometry checks.

| ID | Reproduction | Required result |
|---|---|---|
| R01 | Make file A dirty. Pick B, then cancel, fail the load or save A from the replacement prompt | A remains the active destination. A test file handle for B sees zero writes. Only successful replacement commits B's identity |
| R02 | Load a story out-port, then navigate using Pages, the filmstrip, a scrollbar and the host | Zero inserted frames and links. The loaded story survives until valid placement or explicit cancellation |
| R03 | In de-AT, open A4 and switch to inches. Step width once. Repeat in en-US and with a pasted comma decimal | The canonical width changes by one step. Neither 8.268 nor 8,268 becomes a thousands value |
| R04 | Resize a 6.8 in frame to 4.8 in with center origin and left edge 3.555 in. Repeat via inspector and bar | Both produce left edge 4.555 in. Repeat for all nine origins, rotation, mirroring and linked proportions |
| R05 | Validate a clean file. Introduce overset while the previous check is completing. Change profile and range | The prior result is immediately stale. Late results cannot clear the new problem. The failed page is navigable |
| R06 | Merge records A, B and C with quantities 0, 2 and 5, using quantity above zero. Repeat through visual filtering, SQL, proof and output | The same query revision and IDs B and C appear throughout. Undo removes just the two new pages from a one-page-per-record merge |
| R07 | Start a customer proof for A, switch to B, reject one field, then deliver a late proof or host reply for A | B never inherits A's approval. Unrecognized permissions cannot enlarge the editor. Retry creates at most one basket line |
| R08 | Enter Draw with Layers and Stroke pinned. Open an image draft, simulate a failed commit, then return | The original selection and zoom survive. Pinned groups stay available. Failed work remains recoverable |
| R09 | Change theme, density, interface locale, browser zoom and host accent on a press document | The layout, pagination, swatch values and output appearance remain equivalent. Compare deterministic output separately from variable metadata |
| R10 | Type a formula or complex-script text, open search and change focus between two editor instances | Composition finishes in the correct field. Enter never invokes a stray command and shortcuts affect only the intended instance |

### Evaluate with designers

Use a magazine, a long threaded book, a price-driven catalogue and a customer template. Include experienced layout artists, occasional editors and people using keyboard navigation. Counterbalance which interface participants encounter first. Ask them to predict which objects or pages will change before confirming. Record the first correct edit, accidental scope changes, reopened panels, wrong-target actions, recovery time and success without help. Review mistakes separately from aesthetic preference.

Run the reference path at 1680 × 1050, 1440 × 900, 1366 × 768 and 1280 × 720, plus a short split window, 125% and 200% browser zoom, a coarse pointer, forced colors and reduced motion. Check English, German, a script with taller marks and a right-to-left locale. Verify the actual localized shortcuts. Test very long names, thousands of objects, missing fonts, offline operation, overset, an unavailable plugin, a stale result and an empty file.

### Boundaries of this handoff

The visual studies cover one designed state per listed entry or family, with additional compositions for high-risk actions. Other states are specified in text and acceptance cases. Use the approved full workspace to resolve hierarchy questions, then the individual study for its internal detail. The source link points to the audited implementation or a related integration point. It does not imply the suggested feature has shipped. A screenshot cannot demonstrate accurate composition, working keyboard behavior, permissions or successful export.

## 07 · Workspace interactions

Keep the spread stable while people find, move, pin and recover panels. Treat a pinned surface and a fixed object target as independent settings.

[All panels](#0701--all-panels) · [Move a panel](#0702--move-a-panel) · [Keep a panel open](#0703--keep-a-panel-open) · [Save workspace](#0704--save-workspace) · [More controls](#0705--more-controls) · [Customize the toolbar](#0706--customize-the-toolbar) · [Customize tools](#0707--customize-tools) · [Edit inside a frame](#0708--edit-inside-a-frame) · [Select object here](#0709--select-object-here) · [Locations](#0710--locations) · [Check status](#0711--check-status) · [Focus workspace](#0712--focus-workspace)

### 07.01 · All panels

[Source · PanelRail.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/PanelRail.tsx#L62)

> Screen `shell-all-panels.png` (design archive): Shell · All panels — Direct Layout · Window

**Interaction** — Open the same picker from Window, All panels and a group’s Add tab control. Show each panel’s owner and existing location. Filter by the host profile before ranking local names, aliases and related settings. Reopening an existing tab gives it focus.

**Acceptance test** — Collapse the right dock, put the caret in the headline and find Stroke twice. The original tab must reopen once, with its width and settings intact and the text selection preserved.

<details><summary>Visible labels and values</summary>

- Find panel · stroke
- Matches · Pinned · Recent
- Open now
- Stroke · Layout · Right dock with Swatches
- Related panels
- Appearance · Draw · Inspect the stroke stack
- Object styles · Layout · Style settings for strokes
- Enter reveals the open tab. Use Add to group to choose another dock.
- Add to group…
- Show Stroke

</details>

### 07.02 · Move a panel

[Source · RightDock.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/RightDock.tsx#L72)

> Screen `shell-move-a-panel.png` (design archive): Shell · Move a panel — Stroke · Right dock · Group 3

**Interaction** — A drag previews the exact insertion edge or tab gap, with a shadow only on the moving panel. The panel menu offers the same destinations and ordering without drag. After moving, put focus on Stroke and offer Undo for the workspace change.

**Acceptance test** — Using the keyboard, move Stroke after Text wrap. Confirm the original group retains Swatches, the new group has one Stroke tab and workspace Undo restores its position without undoing a document edit.

<details><summary>Visible labels and values</summary>

- Dock · Float · Bottom
- Move to
- Left · Pages · 2 tabs
- Left · Layers · 2 tabs
- Right · Styles · 2 tabs
- Right · Paragraph · 2 tabs
- Position · After Text wrap
- Keep Stroke visible · On
- Swatches stays open below. You can undo this move from Window.
- Cancel
- Move Stroke

</details>

### 07.03 · Keep a panel open

[Source · properties-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/properties-panel.tsx#L273)

> Screen `shell-keep-a-panel-open.png` (design archive): Shell · Keep a panel open — Properties · Direct Layout

**Interaction** — Keep panel open controls visibility. Lock to this object controls what edits affect. Follow selection becomes available again once the draft is resolved. If Headline is deleted, identify the unavailable target, preserve the draft and offer to copy the value.

**Acceptance test** — Type 108 pt on Headline and select Paper fold before committing. Apply the edit and resume following selection. Only Headline may receive 108 pt and the panel must stay open.

<details><summary>Visible labels and values</summary>

- Keep panel open · On
- Editing target
- Locked to Headline · Text frame · Page 6
- Current canvas selection · Paper fold · Image frame · Page 7
- Locate target · On canvas
- Unfinished edit
- Saved leading 106 pt · Draft leading 108 pt
- Apply this change to Headline or discard it before following Paper fold.
- Discard
- Apply to Headline

</details>

### 07.04 · Save workspace

[Source · cockpit-persistence.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/cockpit-persistence.ts#L199)

> Screen `shell-save-workspace.png` (design archive): Shell · Save workspace — Direct Layout · Modified

**Interaction** — Save a named copy from Window → Workspace. A duplicate name offers Rename or Replace with a preview of the old configuration. Never save a temporary narrow-window collapse as a closed group. Report storage failure and keep the arrangement available for this session.

**Acceptance test** — Save while the left dock is temporarily a drawer. Open a different document in a wide window and choose Long-form features. The full left dock and custom pins must return without the first document’s selected object.

<details><summary>Visible labels and values</summary>

- Workspace name · Long-form features
- Include in this workspace
- Panel groups, order and widths · On
- Open sections by selection type · On
- Tool pins and family choices · On
- Context toolbar order · On
- Saved to · This browser
- Publications, selected objects, temporary drafts and proof settings stay separate.
- Cancel
- Save workspace

</details>

### 07.05 · More controls

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L559)

> Screen `shell-more-controls.png` (design archive): Shell · More controls — Headline · 4 words · Text toolbar

**Interaction** — On narrow windows retain target, style, a primary measurement and urgent warnings. Move complete remaining groups into More controls. The same field and draft move with focus on resize. Keep the overflow visible while a value is invalid.

**Acceptance test** — Start editing tracking on the bar, narrow the window until that field moves into More controls and press Escape. Its draft must revert to −20, the four words must remain selected and no undo step should appear.

<details><summary>Visible labels and values</summary>

- Find a text control
- Type details
- Tracking −20 · Kerning Optical
- Text fill · Black
- OpenType
- Standard ligatures ﬁ · On
- Fractions ½ · Off
- Ordinals 1ˢᵗ · Off
- Open Character · OpenType
- These controls apply to the four selected words.
- Customize…
- Done

</details>

### 07.06 · Customize the toolbar

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L206)

> Screen `shell-customize-the-toolbar.png` (design archive): Shell · Customize the toolbar — Direct Layout · Control bar

**Interaction** — A field search for fractions can reveal OpenType, apply the feature or pin the field. Label these actions separately. Support drag and Move up or down. Preserve the target and urgent warning area. At limited widths, explicit order determines what stays visible.

**Acceptance test** — Pin Fractions from search and move it up by keyboard. Confirm no text changes, the control appears for text only and resetting the text bar leaves the frame toolbar and tool rail unchanged.

<details><summary>Visible labels and values</summary>

- When · Text is selected
- Visible on the bar
- Headline · Text · Target stays first in every layout
- Paragraph style · 1
- Font family and face · 2
- Size and leading · 3
- Fractions ½ · 4
- More controls
- Tracking and kerning · 5
- Pinning Fractions adds the control without applying it to the text.
- Reset text bar
- Save order

</details>

### 07.07 · Customize tools

[Source · ToolRail.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ToolRail.tsx#L324)

> Screen `shell-customize-tools.png` (design archive): Shell · Customize tools — Direct Layout · Left rail

**Interaction** — Offer a stable default or the last used tool per family. Preserve previous two-column preferences under Expanded. A specialist chosen from All tools gets a temporary slot, leaving pins in their chosen order. Never choose a hidden or unavailable sibling as the family icon.

**Acceptance test** — Choose Ellipse Frame and shrink the editor to 640 × 400. Confirm the active tool remains accessible. Return to full height and verify the pin order. Remove Ellipse Frame from the profile and check that Rectangle Frame remains available.

<details><summary>Visible labels and values</summary>

- Single column · Expanded
- Find a tool to pin
- Pinned tools
- Selection · V
- Direct Selection · A
- Type · T
- Rectangle Frame · F
- Frame family opens with · Last used tool
- More pins · Shape · Pen
- Short windows keep Selection, the active tool, Insert and All tools within reach.
- Reset rail
- Save pins

</details>

### 07.08 · Edit inside a frame

[Source · FrameLevelControl.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FrameLevelControl.tsx#L60)

> Screen `shell-edit-inside-a-frame.png` (design archive): Shell · Edit inside a frame — Issue 04 → Page 7 → Paper fold

**Interaction** — Click once to select the frame. Enter moves to picture placement. Edit image opens the installed image editor with the current layer identified and a visible Return to layout. Ordinary entry starts with inspection. An explicit brush request arms the brush immediately.

**Acceptance test** — From Paper fold, enter picture placement and cancel a crop. Then choose Edit image and return without editing. Check that the selected frame, zoom, links, panel positions and prior tool are restored.

<details><summary>Visible labels and values</summary>

- Choose what to change
- Frame · Page position, size and stroke
- Picture placement · Scale and crop inside the frame
- Edit image · Pixels, masks and adjustment layers
- Original link · paper-fold.tif
- Opening Image keeps the publication and the selected frame in place.
- Adjust crop
- Edit image

</details>

### 07.09 · Select object here

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx#L117)

> Screen `shell-select-object-here.png` (design archive): Shell · Select object here — Page 6 · 4 objects under pointer

**Interaction** — Place the local chooser at the pointer or focused object. Use semantic names, layer and lock state. Hover or keyboard movement previews one outline without changing selection. Keep the existing group intact unless the designer explicitly enters it. Discard outdated hit-test results.

**Acceptance test** — Open the chooser, move focus to Red fold detail and delete that object from a second view. Enter must never select the object that moved into its former row. Return focus to the chooser with updated results.

<details><summary>Visible labels and values</summary>

- Front to back
- Headline · Type · Text frame
- Red fold detail · Artwork · Vector path
- Page number · Folio · Locked
- Paper texture · Background · Locked
- Open Layers · 4 matches
- Move through the list to outline each object on the page. Enter selects it.
- Cancel
- Select Headline

</details>

### 07.10 · Locations

[Source · navigation-history.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/navigation-history.ts#L87)

> Screen `shell-locations.png` (design archive): Shell · Locations — Navigation history · Issue 04

**Interaction** — Use one navigation history for page jumps, review findings, styles and stories. Store the object anchor and region, with the original page as a fallback. Camera drags and zoom ticks should create a single return point. Keep document Undo separate.

**Acceptance test** — From the table visit the last overset frame and then spread 6–7. Back twice must restore B3 at 180%. Forward must reveal the same last frame without altering the document or opening an extra tab.

<details><summary>Visible labels and values</summary>

- Recent locations · Saved views
- Current view
- The shape of paper · pp. 6–7 · Fit spread · 61%
- Back to
- Overflowing story · p. 9 · Final frame · 125%
- Paper weights · p. 8 · Cell B3 · 180%
- Contents · pp. 2–3 · Fit spread
- Return to the object, selection and view you left.
- Save view…
- Back to p. 9

</details>

### 07.11 · Check status

[Source · ReadinessBadge.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ReadinessBadge.tsx#L39)

> Screen `shell-check-status.png` (design archive): Shell · Check status — Issue 04 · Layout checks

**Interaction** — The footer states precisely what was checked, against which job and when. A relevant edit invalidates the success indicator immediately. Opening a finding preserves the active output job, previous location and expansion. A stale report remains available with a clear label.

**Acceptance test** — Run the layout check, edit the headline and inspect the footer before recomposition finishes. It must lose its current result immediately. Complete a fresh check and verify that no claim about the exported PDF appears.

<details><summary>Visible labels and values</summary>

- Last completed check
- Profile · Press PDF
- Coverage · 96 pages
- Checked · 2 minutes ago
- The headline changed after this check. Results need updating.
- Previous results
- Overset stories · 0
- Missing links · 0
- Image resolution · 1 warning
- The exported PDF still needs its own verification.
- View warning
- Check again

</details>

### 07.12 · Focus workspace

[Source · focus-workspace.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/focus-workspace.ts#L47)

> Screen `shell-focus-workspace.png` (design archive): Shell · Focus workspace — Temporary view · Pages 6–7

**Interaction** — Focus temporarily clears interface regions. Preview controls authoring marks, Simulate print controls color and Fit controls scale. Keep all four independent. Show the effective platform shortcut beside a visible exit, and restore the prior focus owner when leaving.

**Acceptance test** — Enable print simulation with paper white, enter Focus and press W. Exit Focus and verify the docks and original widths return while Preview, paper simulation and the selected proof profile stay enabled.

<details><summary>Visible labels and values</summary>

- Visible while focused
- Context toolbar · On
- Left tools · Off
- Panel docks · Off
- Page and zoom controls · On
- Preview · Off · W
- Simulate print · PSO Coated v3
- Return to Direct Layout · Ctrl+.
- The return control stays visible. Your saved workspace keeps its arrangement.
- Cancel
- Enter focus

</details>

## 08 · Menus and contextual actions

The first ten are permanent roots. Draw and Image are contextual. The final six are target-specific right-click examples. A chevron opens a submenu. An ellipsis indicates another decision. The examples use captured desktop shortcuts. Resolve platform and personal bindings when rendering.

[File](#0801--file) · [Edit](#0802--edit) · [Insert](#0803--insert) · [Object](#0804--object) · [Type](#0805--type) · [Layout](#0806--layout) · [View](#0807--view) · [Plugins](#0808--plugins) · [Window](#0809--window) · [Help](#0810--help) · [Draw](#0811--draw) · [Image](#0812--image) · [Text selection](#0813--text-selection) · [Placed photograph](#0814--placed-photograph) · [Selected objects](#0815--selected-objects) · [Table cell](#0816--table-cell) · [Empty page](#0817--empty-page) · [Pasteboard](#0818--pasteboard)

### 08.01 · File

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-file.png` (design archive): Menus · File — proposed command order

**Interaction** — Save identifies the working destination. Open by format offers distinct PDF and PowerPoint import choices. Other formats distinguishes SVG page, SVG selection and assets. A deck adds Export presentation and Save as presentation template. Automate contains Batch and Run document command.

**Acceptance test** — Open a publication and a deck in turn. Confirm that PDF and IDML exports identify their format and the deck alone offers Export presentation. Exporting a copy must leave the working destination unchanged.

<details><summary>Visible labels and values</summary>

- New document…
- New from a brief…
- Open…
- Open recent…
- Open as template…
- Open by format ›
- Save · Ctrl+S
- Save a .paged copy…
- Close
- Place image… · Ctrl+D
- Import artwork ›
- Export PDF…
- Export IDML copy… · Ctrl+Shift+S
- Other formats ›
- Export center
- Automate ›

</details>

### 08.02 · Edit

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-edit.png` (design archive): Menus · Edit — proposed command order

**Interaction** — Undo names the affected operation and switches to image history while editing pixels. Keep the clipboard, selection and find groups in fixed order. Settings separates application preferences, workspace controls and document setup.

**Acceptance test** — With Image installed, move down from Duplicate. Select all must be next. After leaving a photo, confirm the Undo label identifies the document step again.

<details><summary>Visible labels and values</summary>

- Undo leading change · Ctrl+Z
- Redo · Ctrl+Shift+Z
- History
- Cut · Ctrl+X
- Copy · Ctrl+C
- Paste · Ctrl+V
- Paste in place · Ctrl+Alt+Shift+V
- Duplicate · Ctrl+Alt+Shift+D
- Select all · Ctrl+A
- Select same ›
- Find… · Ctrl+F
- Find and replace… · Ctrl+H
- Find next
- Find previous
- Edit colors ›
- Settings ›

</details>

### 08.03 · Insert

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-insert.png` (design archive): Menus · Insert — proposed command order

**Interaction** — Story elements collects anchored frames and notes. Links and references includes the index entry alongside hyperlinks, bookmarks and cross-references. Place and File share a command. Offer Slide media only in a presentation.

**Acceptance test** — Place an image from each route and compare command IDs. At a text caret, add an index entry. With the caret gone, the same row must explain where to click.

<details><summary>Visible labels and values</summary>

- Text frame
- Place image… · Ctrl+D
- Table…
- Rectangle
- Ellipse
- Line
- More shapes ›
- Story elements ›
- Links and references ›
- Fields and data ›
- Documents and embeds ›
- Slide media ›

</details>

### 08.04 · Object

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-object.png` (design archive): Menus · Object — proposed command order

**Interaction** — Transform holds nudges and Step and repeat. Arrange holds all four stacking actions. The frame’s own context menu keeps them one click away. Masks separates clipping and opacity actions under distinct headings. Place specialist vector operations in Draw.

**Acceptance test** — Group two frames, send the group backward and open Text wrap. Verify that every route targets the group and the four arrow shortcuts remain discoverable under Transform.

<details><summary>Visible labels and values</summary>

- Transform ›
- Arrange ›
- Align
- Group · Ctrl+G
- Ungroup · Ctrl+Shift+G
- Select ›
- Frame fitting
- Text wrap
- Lock · Ctrl+L
- Unlock all on spread
- Hide
- Show all on spread
- Appearance ›
- Effects ›
- Masks ›
- Paths ›
- Constraints ›
- Collect for export
- Delete · ⌫

</details>

### 08.05 · Type

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-type.png` (design archive): Menus · Type — proposed command order

**Interaction** — Character formatting contains emphasis, case, position, size and tracking. Paragraph formatting contains alignment, indents, spacing and leading. Use a dash for mixed states. Stories opens Story view, Story map and the next overset story.

**Acceptance test** — Select two words with different emphasis and one leading override. Verify that the emphasis state reads mixed. Clear local overrides and confirm the inherited 112 pt leading returns.

<details><summary>Visible labels and values</summary>

- Character
- Paragraph
- Tabs
- Bullets and numbering
- Paragraph styles
- Character styles
- Clear local overrides
- Character formatting ›
- Paragraph formatting ›
- Table formatting ›
- Glyphs
- Text variables
- Set field value…
- Stories ›

</details>

### 08.06 · Layout

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-layout.png` (design archive): Menus · Layout — proposed command order

**Interaction** — Separate page navigation from camera history. Resolve page operations against the highlighted pages and show their actual folios before committing. Keep Edit › Go to page as a search alias.

**Acceptance test** — Highlight pages 6 and 7, pan to page 12 and open Delete. Verify the confirmation names only pages 6 and 7. Cancel and go back to the prior camera position.

<details><summary>Visible labels and values</summary>

- Go to page… · Super+G
- Previous page · Page Up
- Next page · Page Down
- First page · Home
- Last page · End
- Back to previous view · Ctrl+Page Up
- Forward to next view · Ctrl+Page Down
- Add page
- Move pages…
- Delete pages 6–7…
- Master pages
- New master…
- Numbering and sections
- Document setup
- Margins and columns
- Ruler guides

</details>

### 08.07 · View

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-view.png` (design archive): Menus · View — proposed command order

**Interaction** — Keep all four fit commands visible. Distinguish normal zoom, CSS physical size and calibrated size. Editing aids includes heading anchors and issue markers. Diagnostics offers X-Ray and line-break inspection. Show how to exit before entering Focus workspace.

**Acceptance test** — At 1280 × 720, switch to German and increase browser zoom. Reach the final row with F10 and arrows, enter Focus workspace and restore the same view. No image deletion command belongs here.

<details><summary>Visible labels and values</summary>

- Proof view · W
- Preview options ›
- Fit page · Ctrl+0
- Fit spread · Ctrl+Alt+0
- Fit selection · Ctrl+Alt+=
- Fit document · Ctrl+Alt+Shift+0
- Zoom in · Ctrl+=
- Zoom out · Ctrl+-
- Zoom to 100% · Ctrl+1
- Physical size ›
- Rotate view ›
- Editing aids ›
- Grids and snapping ›
- Diagnostics ›
- Go to object tree · Alt+Shift+O
- Focus workspace · Ctrl+.

</details>

### 08.08 · Plugins

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-plugins.png` (design archive): Menus · Plugins — proposed command order

**Interaction** — Use one stable entry per installed module. Presentations collects slide editing, themes, animations and presenting. Keep previous module names as search aliases. The active editor gets one extra shortcut outside the directory.

**Acceptance test** — Load the full module set in a different order. Search for Slide Show and Design and verify both lead to Presentations. A profile that excludes Image must omit it from the directory and search.

<details><summary>Visible labels and values</summary>

- Data ›
- Documents ›
- Draw ›
- Image ›
- PDF ›
- Presentations ›
- Spreadsheets ›
- Web ›

</details>

### 08.09 · Window

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-window.png` (design archive): Menus · Window — proposed command order

**Interaction** — Keep all eight direct panels in a stable order. Put pins and recents in the finder. Results name their owner and current dock. Focus the existing tab and expand its dock when needed. Reset previews positions and widths for this workspace only.

**Acceptance test** — Search for Stroke and open both Page and Draw results. Collapse the dock, reopen one and verify that no duplicate tab appears. Undo a workspace reset and confirm pins and widths return.

<details><summary>Visible labels and values</summary>

- Find panel…
- Workspace ›
- Comments
- Document map
- Layers
- Library
- Links
- Pages
- Properties
- Stories
- Color ›
- Styles ›
- Type and tables ›
- Pages and layout ›
- Objects and images ›
- Interactive ›
- Data and automation ›
- Output and review ›
- Diagnostics ›
- Reset current workspace…

</details>

### 08.10 · Help

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts)

> Screen `menus-help.png` (design archive): Menus · Help — proposed command order

**Interaction** — Search shows the localized menu path, shortcut and any reason the action is unavailable. Show in menu reveals the result without invoking it. Open support destinations explicitly and let the user review anything they choose to send.

**Acceptance test** — Search for text threads and choose Show in menu. View › Editing aids › Text threads should receive focus without changing its check state or the canvas.

<details><summary>Visible labels and values</summary>

- Search commands… · Ctrl+K
- Guides ›
- Keyboard shortcuts
- Documentation · ↗
- IDML format reference · ↗
- Diagnostics ›
- Report an issue… · ↗
- Copy version details
- About Paged…

</details>

### 08.11 · Draw

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/activate.ts)

> Screen `menus-draw.png` (design archive): Menus · Draw — proposed command order

**Interaction** — Use Draw for vector tasks. Distort and warp collects envelope and puppet controls. Perspective includes the drawing grid. A placed picture offers a separate Edit frame path route. Convert a placed PDF to vectors only when that object is eligible.

**Acceptance test** — Select two paths, then a path and an incompatible frame. The contextual shortcut must follow eligibility while Plugins › Draw remains available and explains any unavailable operation.

<details><summary>Visible labels and values</summary>

- Path ›
- Compound path ›
- Stroke ›
- Type on a path ›
- Graphic style ›
- Blend ›
- Repeat ›
- Pattern ›
- Symbol ›
- Live paint ›
- Objects on path ›
- Distort and warp ›
- Perspective ›
- Expand appearance
- Trace image…
- Rasterize…
- Text to vector…
- Update linked recipes

</details>

### 08.12 · Image

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts)

> Screen `menus-image.png` (design archive): Menus · Image — proposed command order

**Interaction** — Lead with the way out and show what happens to pending pixel edits. Keep selection conversion, warp and content-aware operations inside the image. Scope destructive actions to image guides, slices and notes. Image history identifies the active layer and image.

**Acceptance test** — Make an uncommitted edit, open Image guides and clear only the image guides. Choose Back to frame and cancel. The edited layer, unsaved pixel changes and page guides must survive.

<details><summary>Visible labels and values</summary>

- Back to frame
- Commit image edits
- Image history ›
- Adjust…
- Auto-enhance
- Layers ›
- Selection ›
- Transform pixels ›
- Size and crop ›
- Rotate and flip ›
- Filters ›
- Brushes and fill ›
- Paths and type ›
- Generate ›
- Color mode and proof ›
- Image guides and rulers ›
- Slices, notes and counts ›
- Export image ›

</details>

### 08.13 · Text selection

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-text-selection.png` (design archive): Menus · Text selection — proposed command order

**Interaction** — Shift+F10 anchors to the active range. A story frame instead starts with Edit text, Continue story and Reveal overset. Why this break targets one paragraph. Limit template changes to authorized authors.

**Acceptance test** — Select the headline and inspect its 106 pt leading. Return from the responsible style and verify all four words remain selected. A customer profile must lack Make text editable.

<details><summary>Visible labels and values</summary>

- Explain formatting
- Why this break?
- Comment on this text…
- Cut · Ctrl+X
- Copy · Ctrl+C
- Paste · Ctrl+V
- Select all · Ctrl+A
- Character
- Paragraph
- Apply style ›
- Clear local overrides
- Insert reference ›
- Make text editable…

</details>

### 08.14 · Placed photograph

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-placed-photograph.png` (design archive): Menus · Placed photograph — proposed command order

**Interaction** — Make picture content, frame geometry and editable pixels distinct targets. Fit and Crop keep the user on the spread. Edit image enters the pixel editor. The final actions explicitly distinguish an empty surviving frame from deleting it.

**Acceptance test** — Crop Paper fold, enter the image, return to its frame and remove the picture. The empty frame retains bounds and wrap. Undo must restore the cropped picture.

<details><summary>Visible labels and values</summary>

- Fit image
- Fill frame
- Crop picture…
- Replace picture…
- Edit image
- Explain this picture
- Edit frame path
- Text wrap
- Picture adjustments
- Show in Links
- Cut · Ctrl+X
- Copy · Ctrl+C
- Arrange ›
- Lock frame · Ctrl+L
- Remove picture
- Delete frame · ⌫

</details>

### 08.15 · Selected objects

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-selected-objects.png` (design archive): Menus · Selected objects — proposed command order

**Interaction** — Keep repeated stacking commands direct. Select object here highlights each candidate with a preview, name, layer and lock state. Right-clicking a selected object preserves the complete set and names its count.

**Acceptance test** — Select three overlapping frames and right-click the middle one. Send backward must operate on all three. If one disappears while the menu is open, close the stale action before dispatch.

<details><summary>Visible labels and values</summary>

- Explain selection
- Select object here ›
- Cut · Ctrl+X
- Copy · Ctrl+C
- Duplicate · Ctrl+Alt+Shift+D
- Bring to front · Ctrl+Shift+]
- Bring forward · Ctrl+]
- Send backward · Ctrl+[
- Send to back · Ctrl+Shift+[
- Group · Ctrl+G
- Align
- Add constraint…
- Lock · Ctrl+L
- Hide
- Delete 3 objects · ⌫

</details>

### 08.16 · Table cell

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-table-cell.png` (design archive): Menus · Table cell — proposed command order

**Interaction** — While the caret is in a cell, show operations for the cell, row and column. Keep Insert › Table reserved for creating a table. Name the row and column on destructive actions and return to the parent story on exit.

**Acceptance test** — Open the context menu on B3, insert a row below and undo. Exit cell editing and verify the previous story caret returns and cell-only actions disappear.

<details><summary>Visible labels and values</summary>

- Edit cell text
- Select ›
- Cell options
- Table formatting
- Insert row above
- Insert row below
- Insert column left
- Insert column right
- Apply cell style ›
- Fit row to content
- Distribute columns
- Delete row 3…
- Delete column B…

</details>

### 08.17 · Empty page

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-empty-page.png` (design archive): Menus · Empty page — proposed command order

**Interaction** — Resolve the page from the point under the pointer. Thumbnail selections have their own page commands. A right-click on empty paper offers setup and placement without exposing destructive operations for offscreen objects.

**Acceptance test** — Leave a frame selected on page 6, then right-click blank paper on page 7. Check the target folio and verify that Delete frame is absent.

<details><summary>Visible labels and values</summary>

- Document setup
- Margins and columns
- Ruler guides
- Apply master…
- Paste in place · Ctrl+Alt+Shift+V
- Place image… · Ctrl+D
- Insert ›
- Add page after 7…
- Comment on page 7…
- Fit page · Ctrl+0

</details>

### 08.18 · Pasteboard

[Source · CanvasContextMenu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CanvasContextMenu.tsx)

> Screen `menus-pasteboard.png` (design archive): Menus · Pasteboard — proposed command order

**Interaction** — A pointer on the pasteboard offers view controls for this editor. Rebuild the menu for the current keyboard target after Shift+F10. Neither menu inherits a previous hit test from another editor.

**Acceptance test** — In two adjacent embeds, open a picture menu on the left and a pasteboard menu on the right. Focus text on the left and press Shift+F10. Only the left editor opens the text menu.

<details><summary>Visible labels and values</summary>

- Fit spread · Ctrl+Alt+0
- Fit document · Ctrl+Alt+Shift+0
- Zoom in · Ctrl+=
- Zoom out · Ctrl+-
- Zoom to 100% · Ctrl+1
- Rotate view ›
- Editing aids ›
- Grids and snapping ›
- Focus workspace · Ctrl+.

</details>

## 09 · Contextual toolbars

77 proposed arrangements with 563 labeled control groups. In each pair, light appears above dark. The first field identifies the target. These strips document the available groups at a common comparison width. Use the reference workspace for actual responsive placement and the Frame or Text switch.

[Empty editor](#0901--empty-editor) · [Opening a publication](#0902--opening-a-publication) · [Page overview](#0903--page-overview) · [Page tool](#0904--page-tool) · [Artboard tool](#0905--artboard-tool) · [Shape selection](#0906--shape-selection) · [Rotated selection](#0907--rotated-selection) · [Multiple selection](#0908--multiple-selection) · [Group selected](#0909--group-selected) · [Nested selection](#0910--nested-selection) · [Free transform](#0911--free-transform) · [Locked object](#0912--locked-object) · [Text frame](#0913--text-frame) · [Overset frame](#0914--overset-frame) · [Loaded thread](#0915--loaded-thread) · [Next text](#0916--next-text) · [Text range](#0917--text-range) · [Mixed text](#0918--mixed-text) · [Missing font](#0919--missing-font) · [Shared style preview](#0920--shared-style-preview) · [Table text](#0921--table-text) · [Cell range](#0922--cell-range) · [Placed picture frame](#0923--placed-picture-frame) · [Picture placement](#0924--picture-placement) · [Place a picture](#0925--place-a-picture) · [New object defaults](#0926--new-object-defaults) · [Fill target](#0927--fill-target) · [Type tool](#0928--type-tool) · [Frame tool](#0929--frame-tool) · [Polygon tool](#0930--polygon-tool) · [Pencil tool](#0931--pencil-tool) · [Gradient tool](#0932--gradient-tool) · [Eyedropper](#0933--eyedropper) · [Measure tool](#0934--measure-tool) · [Temporary pan](#0935--temporary-pan) · [Zoom and proof](#0936--zoom-and-proof) · [Draw inspection](#0937--draw-inspection) · [Anchor editing](#0938--anchor-editing) · [Pen tool](#0939--pen-tool) · [Vector brush](#0940--vector-brush) · [Variable width](#0941--variable-width) · [Region editing](#0942--region-editing) · [Type on a path](#0943--type-on-a-path) · [Repeat editing](#0944--repeat-editing) · [Distortion preset](#0945--distortion-preset) · [Symbol brush](#0946--symbol-brush) · [Image inspection](#0947--image-inspection) · [Image selection](#0948--image-selection) · [Pixel movement](#0949--pixel-movement) · [Perspective crop](#0950--perspective-crop) · [Raster brush preset](#0951--raster-brush-preset) · [Layer mask brush](#0952--layer-mask-brush) · [Adjustment layer](#0953--adjustment-layer) · [Clone source](#0954--clone-source) · [Retouching preset](#0955--retouching-preset) · [Image path](#0956--image-path) · [Image text](#0957--image-text) · [Content without a caret](#0958--content-without-a-caret) · [Content with a range](#0959--content-with-a-range) · [Word editing](#0960--word-editing) · [Word review](#0961--word-review) · [Comments on a page](#0962--comments-on-a-page) · [Spreadsheet cell](#0963--spreadsheet-cell) · [Spreadsheet range](#0964--spreadsheet-range) · [Connect data](#0965--connect-data) · [Record preview](#0966--record-preview) · [Presentation editing](#0967--presentation-editing) · [Slide placeholder](#0968--slide-placeholder) · [Web frame](#0969--web-frame) · [PDF vector placement](#0970--pdf-vector-placement) · [Prepress check](#0971--prepress-check) · [Outdated check](#0972--outdated-check) · [Export PDF](#0973--export-pdf) · [Export page images](#0974--export-page-images) · [Compact text controls](#0975--compact-text-controls) · [Embedded copy editor](#0976--embedded-copy-editor) · [Editing scope recovery](#0977--editing-scope-recovery)

### 09.01 · Empty editor

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L253-L270)

> Screen `toolbars-empty-editor.png` (design archive): Toolbars · Empty editor — No document

**Interaction** — Show entry actions immediately. Offer a recent file only if this profile has access to it. Keep page tools and proofing out of the empty editor.

**Acceptance test** — Cancel the open dialog. Focus returns to Open and no page, zoom or proof action appears.

<details><summary>Visible labels and values</summary>

- Create — New document
- Open — Choose file…
- Library — Browse…
- Recent — Fieldwork
- Import — Drop IDML
- Help — Shortcuts

</details>

### 09.02 · Opening a publication

[Source · LoadingStatus.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/canvas-frame/LoadingStatus.tsx#L65-L138)

> Screen `toolbars-opening-a-publication.png` (design archive): Toolbars · Opening a publication — Fieldwork · Issue 04.idml

**Interaction** — Label the actual stage and use a page count only when known. Keep edit controls inactive until the underlying page is addressable.

**Acceptance test** — Cancel during composition. Reopening the file clears the old count and alerts, even if a late progress event arrives.

<details><summary>Visible labels and values</summary>

- File — Fieldwork
- Stage — Composing
- Pages — 18 of 96
- Preview — First spread
- Details — 2 font alerts
- Open — Cancel

</details>

### 09.03 · Page overview

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L271-L340)

> Screen `toolbars-page-overview.png` (design archive): Toolbars · Page overview — No selection · Page 7 of 96

**Interaction** — Follow the page under the camera. Enter a printed folio or an ordinal to navigate. Open page setup from the size readout. Show bleed toggles an overlay.

**Acceptance test** — Type iv to reach page 4 in Roman front matter. Toggling bleed leaves the 3 mm document bleed unchanged.

<details><summary>Visible labels and values</summary>

- Page — Chevron Left / Chevron Right
- Go to — 7 of 96
- Folio — 7
- Page setup — 210 × 297 mm
- Bleed — 3 mm
- View — Normal
- Proof — Off
- Focus — Maximize2 / Ellipsis

</details>

### 09.04 · Page tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L123-L139)

> Screen `toolbars-page-tool.png` (design archive): Toolbars · Page tool — Page 7 · Right side

**Interaction** — Highlight the physical page before resizing. Alt-click previews insertion after that page. Keep the affected page visible while a number is being entered.

**Acceptance test** — Resize page 7 only. The facing page retains its size. Alt-click inserts one new page immediately after 7.

<details><summary>Visible labels and values</summary>

- Tool — Page
- Page — 7 of 96
- Preset — A4
- Width — 210 mm
- Height — 297 mm
- Master — B · Feature
- Alt-click — Insert after
- Options — Margins

</details>

### 09.05 · Artboard tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L140-L155)

> Screen `toolbars-artboard-tool.png` (design archive): Toolbars · Artboard tool — Fold study · Page 7

**Interaction** — Distinguish movement from resizing by highlighting the edge or handle beneath the pointer. Alt-drag previews a new board before placement.

**Acceptance test** — Move the board until its top aligns with its neighbor. Escape cancels the gesture without creating another page.

<details><summary>Visible labels and values</summary>

- Tool — Artboard
- Board — Fold study
- X — 12 mm
- Y — 18 mm
- Size — 210 × 297 mm
- Snap — To boards
- Alt-drag — Duplicate

</details>

### 09.06 · Shape selection

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L366-L488)

> Screen `toolbars-shape-selection.png` (design archive): Toolbars · Shape selection — Folio badge · Rectangle

**Interaction** — The nine-point origin and units belong to the selection. Toolbar and Properties share the same resize operation. A drag on a numeric label previews both bounds and creates one undo step.

**Acceptance test** — Increase width to 50 mm around the center. The left edge moves to 33 mm and the right edge to 83 mm through either surface.

<details><summary>Visible labels and values</summary>

- Origin — Center
- X — 58 mm
- Y — 42 mm
- Width — 40 mm
- Height — 20 mm
- Fill — #23252B
- Stroke — 2 pt
- Transform — 0°

</details>

### 09.07 · Rotated selection

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L432-L459)

> Screen `toolbars-rotated-selection.png` (design archive): Toolbars · Rotated selection — Folio badge · Rectangle

**Interaction** — Name both coordinate spaces. If direct resizing cannot preserve the transform, present bounds as a readout and open Transform with this object selected.

**Acceptance test** — Rotate the badge from 0° to 90°. Only page bounds swap. Activating Transform retains the center pivot.

<details><summary>Visible labels and values</summary>

- Origin — Center
- X — 58 mm
- Y — 42 mm
- Local size — 40 × 20 mm
- Page bounds — 20 × 40 mm
- Rotate — 90°
- Resize — Transform…

</details>

### 09.08 · Multiple selection

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L490-L553)

> Screen `toolbars-multiple-selection.png` (design archive): Toolbars · Multiple selection — 3 frames · Page 7

**Interaction** — Focus outlines the reference and previews the destination of every movable frame. If the key leaves the selection, pause the operation until another reference is chosen.

**Acceptance test** — Pick Paper fold as the key. Center the three frames vertically and verify the key has exactly the same page coordinates.

<details><summary>Visible labels and values</summary>

- Align to — Key object
- Key — Paper fold
- Horizontal — Align Start Vertical / Align Center Vertical / Align End Vertical
- Vertical — Align Start Horizontal / Align Center Horizontal / Align End Horizontal
- Spacing — 6 mm
- Distribute — Align Horizontal Distribute Center / Align Vertical Distribute Center
- Structure — Group

</details>

### 09.09 · Group selected

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L512-L553)

> Screen `toolbars-group-selected.png` (design archive): Toolbars · Group selected — Feature opener · 5 objects

**Interaction** — Enter changes the editing scope while Ungroup changes the document. Their labels and keyboard hints stay distinct.

**Acceptance test** — Enter the group, select a child and step back out. Its five objects still form one group and no undo entry was added.

<details><summary>Visible labels and values</summary>

- Group — Feature opener
- Members — 5 objects
- Bounds — 168 × 116 mm
- Size — Transform…
- Editing — Enter group
- Structure — Ungroup
- Arrange — Arrow Up / Arrow Down

</details>

### 09.10 · Nested selection

[Source · ContextToolbar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ContextToolbar.tsx#L81-L111)

> Screen `toolbars-nested-selection.png` (design archive): Toolbars · Nested selection — Feature opener › Folio › Badge

**Interaction** — Keep the nearest parent and current target visible. Fold earlier ancestors into the trail. Reveal whether the displayed coordinates refer to the page or the enclosing group.

**Acceptance test** — Narrow the window with the badge selected. Step up once to Folio, then return to the original page selection without ungrouping.

<details><summary>Visible labels and values</summary>

- Parent — Up to Folio
- Target — Badge
- X — 18 mm
- Y — 36 mm
- Origin — Top left
- Fill — #E9432F
- Stroke — 2 pt
- Exit — Layout

</details>

### 09.11 · Free transform

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L593-L680)

> Screen `toolbars-free-transform.png` (design archive): Toolbars · Free transform — Fold detail · Live preview

**Interaction** — Show the transform pivot on the page. A relative shear applies once and then resets to zero. Announce the completed amount next to the reset field.

**Acceptance test** — Apply a 5° shear and confirm the field resets to zero. Reopening the tool does not shear a second time.

<details><summary>Visible labels and values</summary>

- Mode — Free transform
- Pivot — Center
- Proportions — Locked
- Scale — 110%
- Rotate — 5°
- Shear by — 5°
- Preview — Check / X

</details>

### 09.12 · Locked object

[Source · layers-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/layers-panel.tsx#L595-L621)

> Screen `toolbars-locked-object.png` (design archive): Toolbars · Locked object — Headline · Typography layer

**Interaction** — Explain the source of the lock before offering an unlock action. If the host forbids changes, replace the action with the permitted review route.

**Acceptance test** — With the layer locked, dragging a numeric control cannot move the frame. Unlocking the layer preserves independent object locks.

<details><summary>Visible labels and values</summary>

- Target — Headline
- Status — Layer locked
- Layer — Typography
- Owner — Document
- Reveal — Layers
- Action — Unlock layer

</details>

### 09.13 · Text frame

[Source · properties-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/properties-panel.tsx#L244-L278)

> Screen `toolbars-text-frame.png` (design archive): Toolbars · Text frame — Headline · Frame selected

**Interaction** — Show resize handles in frame mode. Enter text places the caret without selecting the whole story. The port action reflects the actual thread state.

**Acceptance test** — Double-click a word, then exit text editing. The same frame regains its handles and the viewport stays still.

<details><summary>Visible labels and values</summary>

- Level — Frame
- Enter — Edit text
- Origin — Top left
- X — 18 mm
- Y — 32 mm
- Size — 174 × 86 mm
- Columns — 1
- Thread — Story ends

</details>

### 09.14 · Overset frame

[Source · properties-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/properties-panel.tsx#L517-L543)

> Screen `toolbars-overset-frame.png` (design archive): Toolbars · Overset frame — Main story · Last frame on page 7

**Interaction** — Select the overset count to show the hidden lines. Continue story loads the out-port. A locked template offers only permitted repairs.

**Acceptance test** — Inspect three hidden lines and dismiss the preview. Neither copy, font size nor frame geometry changes.

<details><summary>Visible labels and values</summary>

- Level — Frame
- Story — Main story
- Columns — 2
- Gutter — 4 mm
- Overset — 3 lines
- Inspect — Show text
- Flow — Continue story

</details>

### 09.15 · Loaded thread

[Source · ThreadingController.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/canvas-frame/ThreadingController.tsx#L280-L356)

> Screen `toolbars-loaded-thread.png` (design archive): Toolbars · Loaded thread — Main story · From page 7

**Interaction** — Keep Pages available with the thread loaded. Preview eligible destinations and explain why a locked or already-linked frame cannot accept this story.

**Acceptance test** — Navigate to page 8 while loaded, hover an ineligible frame and press Escape. The page 7 text and thread remain unchanged.

<details><summary>Visible labels and values</summary>

- From — Page 7
- Remaining — 3 lines
- Go to — Page 8
- Destination — Empty frame
- Action — Link here
- Alternative — Draw frame
- Escape — Cancel

</details>

### 09.16 · Next text

[Source · useTextEditing.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/ui/useTextEditing.ts#L781-L802)

> Screen `toolbars-next-text.png` (design archive): Toolbars · Next text — Headline · Caret after “paper”

**Interaction** — Separate pending character formatting from the current paragraph. Show the next insertion style before typing and preserve the caret while navigating a picker.

**Acceptance test** — Choose Emphasis at the caret and type one character. Only the inserted character is italic and the paragraph retains Feature title.

<details><summary>Visible labels and values</summary>

- Paragraph — Feature title
- Next text — Emphasis
- Font — Newsreader
- Face — Italic
- Size — 112 pt
- Leading · Local — 106 pt
- This paragraph — Align Left / Align Center / Align Right / Align Justify

</details>

### 09.17 · Text range

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L686-L784)

> Screen `toolbars-text-range.png` (design archive): Toolbars · Text range — Headline · 4 words

**Interaction** — Replace frame handles with the actual highlighted words. While adjusting leading, show a baseline bracket and the inherited 112 pt. Clear just that change from the Local indicator.

**Acceptance test** — Reset 106 pt to the inherited 112 pt. Tracking and italic exceptions survive, along with the exact four-word selection.

<details><summary>Visible labels and values</summary>

- Style — Feature title
- Character — None
- Font — Newsreader
- Face — Regular
- Size — 112 pt
- Leading · Local — 106 pt
- Align — Align Left / Align Center / Align Right / Align Justify
- Ink — #161619

</details>

### 09.18 · Mixed text

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L824-L882)

> Screen `toolbars-mixed-text.png` (design archive): Toolbars · Mixed text — Main story · 2 paragraphs

**Interaction** — Distinguish Mixed, Auto and unresolved values. Leaving an untouched mixed field preserves every original run. An explicit size replaces only size.

**Acceptance test** — Set size to 12 pt across two font families and a single italic run. Both families and the italic run remain intact.

<details><summary>Visible labels and values</summary>

- Style — Mixed
- Character — Mixed
- Font — Mixed
- Face — Mixed
- Size — 11 pt
- Leading — Auto
- Align — Align Left / Align Center / Align Right / Align Justify
- Ink — #161619

</details>

### 09.19 · Missing font

[Source · fonts-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/fonts-panel.tsx#L61)

> Screen `toolbars-missing-font.png` (design archive): Toolbars · Missing font — Headline · Imported text

**Interaction** — Distinguish requested type from the temporary rendering face. Preview replacements and identify affected stories before permitting a global substitution.

**Acceptance test** — Open replacement review, then cancel. The original font reference remains in the document and the warning persists.

<details><summary>Visible labels and values</summary>

- Style — Feature title
- Requested — Newsreader
- Face — Regular
- Status — Missing font
- Preview — Fallback
- Find — Locate font
- Replace — Review uses

</details>

### 09.20 · Shared style preview

[Source · style-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/style-options-panel.tsx#L587)

> Screen `toolbars-shared-style-preview.png` (design archive): Toolbars · Shared style preview — Feature title · 12 uses on 8 pages

**Interaction** — Keep shared editing visibly separate from editing selected words. During composition show progress, then report changed pages and new overset separately from style usage.

**Acceptance test** — Preview new leading while the headline has a local 106 pt override. The preview retains that exception and cancelling changes no definition.

<details><summary>Visible labels and values</summary>

- Editing — Feature title
- Size — 112 pt
- Leading — 112 pt
- Uses — 12 on 8 pages
- Local changes — Preserve
- Reflow — Checking…
- Draft — Check / X

</details>

### 09.21 · Table text

[Source · table-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/table-panel.tsx#L291-L352)

> Screen `toolbars-table-text.png` (design archive): Toolbars · Table text — Stock list · Text in B3

**Interaction** — Keep text attributes and a path back to the cell. Show pending character formatting only when the table insertion path can honor it.

**Acceptance test** — Select one word in B3 and change its size. Returning to cell selection reveals the original borders, fill and neighboring text.

<details><summary>Visible labels and values</summary>

- Level — Cell text
- Cell — B3
- Style — Table body
- Font — Newsreader
- Size — 10 pt
- Leading — 12 pt
- Align — Align Left / Align Center / Align Right
- Up — Select cell

</details>

### 09.22 · Cell range

[Source · table-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/table-panel.tsx#L312-L400)

> Screen `toolbars-cell-range.png` (design archive): Toolbars · Cell range — Stock list · B3–D4 · 6 cells

**Interaction** — Selecting cells replaces character controls with cell appearance. Preview affected edges and disclose the content order before merging multiple populated cells.

**Acceptance test** — Apply an outside border to B3–D4. Internal rules, text attributes and adjacent cells retain their previous appearance.

<details><summary>Visible labels and values</summary>

- Cells — B3–D4
- Style — Table body
- Fill — #F2EFE8
- Borders — All edges
- Weight — 0.5 pt
- Vertical — Align Start Horizontal / Align Center Horizontal / Align End Horizontal
- Merge — 6 cells

</details>

### 09.23 · Placed picture frame

[Source · FrameLevelControl.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FrameLevelControl.tsx#L55-L87)

> Screen `toolbars-placed-picture-frame.png` (design archive): Toolbars · Placed picture frame — Paper fold · Page 7

**Interaction** — The frame path, its placement and its pixel data are distinct targets. Compare crop previews before fitting. Effective resolution opens details for this occurrence.

**Acceptance test** — Select Fit image in the fixed frame. All image edges become visible, the frame stays 120 × 90 mm and other placements remain untouched.

<details><summary>Visible labels and values</summary>

- Level — Frame
- Enter — Placement
- Origin — Top left
- Size — 120 × 90 mm
- Fit — Fit image
- Crop — Fill frame
- Resolution — 168 ppi
- Image — Edit pixels

</details>

### 09.24 · Picture placement

[Source · FrameLevelControl.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FrameLevelControl.tsx#L86-L160)

> Screen `toolbars-picture-placement.png` (design archive): Toolbars · Picture placement — Paper fold · Inside frame

**Interaction** — Drag the picture beneath the stationary frame. Label scale and crop offsets in content space. Replacing a single placement keeps the other links and reports the resulting resolution.

**Acceptance test** — Shift the image by 6 mm and return to Frame. Its path and page coordinates are unchanged while the crop visibly moves.

<details><summary>Visible labels and values</summary>

- Back — Frame
- Level — Placement
- Scale — 120%
- Offset X — −6 mm
- Offset Y — 0 mm
- Focal point — Right center
- Resolution — 168 ppi
- Replace — This placement

</details>

### 09.25 · Place a picture

[Source · insert-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/insert-commands.ts#L886-L975)

> Screen `toolbars-place-a-picture.png` (design archive): Toolbars · Place a picture — Loaded file · fold-detail.tif

**Interaction** — Name the destination as the pointer moves. Entering an occupied frame changes the verb to Replace and requires an explicit choice.

**Acceptance test** — Load a file, hover an occupied picture and cancel. The previous tool, selection and artwork return unchanged.

<details><summary>Visible labels and values</summary>

- File — fold-detail.tif
- Destination — Empty frame
- Page — 7
- Fit — Fill and crop
- Alternative — New frame
- Preview — Crop / Maximize2
- Escape — Cancel

</details>

### 09.26 · New object defaults

[Source · FillStrokeCluster.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FillStrokeCluster.tsx#L60-L87)

> Screen `toolbars-new-object-defaults.png` (design archive): Toolbars · New object defaults — No selection · Future shapes

**Interaction** — Label default edits before changing the wells. Keep None, Mixed and zero weight distinct. Offer Restore previous defaults when document undo cannot restore the change.

**Acceptance test** — Swap defaults, draw one shape, then restore the defaults. The drawn shape keeps its swapped colors and subsequent shapes use the old defaults.

<details><summary>Visible labels and values</summary>

- Scope — New objects
- Fill — #E9432F
- Stroke — #161619
- Weight — 1 pt
- Paint — Arrow Right Left / Palette / Ban
- Previous — Restore

</details>

### 09.27 · Fill target

[Source · FillStrokeCluster.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FillStrokeCluster.tsx#L123-L155)

> Screen `toolbars-fill-target.png` (design archive): Toolbars · Fill target — Caption · Text inside a frame

**Interaction** — Name which paint will change. In layout, J switches the fill target. Retain the frame stroke separately. In raster editing J must retain its Healing tool meaning.

**Acceptance test** — Change the caption text fill, switch to the frame and swap its paints. The original text change remains and no text stroke is introduced.

<details><summary>Visible labels and values</summary>

- Apply to — Text fill
- Text — #161619
- Frame — #F2EFE8
- Stroke — #E9432F
- Tint — 100%
- Switch — J · Frame fill
- Swatches — Open

</details>

### 09.28 · Type tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L198-L222)

> Screen `toolbars-type-tool.png` (design archive): Toolbars · Type tool — New text · No frame selected

**Interaction** — Show both gestures before the pointer lands. Moving over a story previews the insertion point. Drawing in open space uses the shown frame defaults.

**Acceptance test** — Leave the Type tool active after linking a story. A click places the caret in that story and dragging in blank space creates a separate frame.

<details><summary>Visible labels and values</summary>

- Tool — Type
- Click — Place caret
- Drag — New frame
- Style — Body
- Font — Newsreader
- Size — 11 pt
- Leading — Auto
- Columns — 1

</details>

### 09.29 · Frame tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L313-L357)

> Screen `toolbars-frame-tool.png` (design archive): Toolbars · Frame tool — New empty frame

**Interaction** — Use hollow geometry previews for placeholders and painted previews for shapes. Frame fitting is a rule for a future placement, so drawing a placeholder alone loads no picture.

**Acceptance test** — Choose an elliptical frame, draw it and place a photograph. The crop follows the selected rule and the path stays elliptical.

<details><summary>Visible labels and values</summary>

- Preset — Picture frame
- Shape — Square / Circle / Pentagon
- Content — Empty
- Ratio — 4∶3
- Fitting — Fill and crop
- Stroke — None
- Options — Frame settings

</details>

### 09.30 · Polygon tool

[Source · polygon-tool.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/handlers/polygon-tool.ts#L93-L122)

> Screen `toolbars-polygon-tool.png` (design archive): Toolbars · Polygon tool — New shape · Star preset

**Interaction** — Changing sides or star inset previews the outline at the pointer. The inline fields and tool options dialog share their values. Hide inset when star mode is off.

**Acceptance test** — Set eight sides and 35% inset, toggle Star off and on, then draw. The drawn star has eight tips and the same inset.

<details><summary>Visible labels and values</summary>

- Preset — Star
- Sides — 8
- Star — On
- Inset — 35%
- Fill — #E9432F
- Stroke — 1 pt
- Settings — Reset

</details>

### 09.31 · Pencil tool

[Source · pencil-tool.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/handlers/pencil-tool.ts#L76-L108)

> Screen `toolbars-pencil-tool.png` (design archive): Toolbars · Pencil tool — Page path · Freehand preset

**Interaction** — Show the proposed closing segment when the pointer enters the closing radius. Preview changes to fidelity on a small sample before saving the preset.

**Acceptance test** — Set Close within to 6 px. Finish one stroke 5 px from its start and another 7 px away. Only the first closes.

<details><summary>Visible labels and values</summary>

- Preset — Pencil
- Fidelity — 2 px
- Smoothing — Curves
- Close within — 6 px
- Stroke — #161619
- Weight — 1 pt
- Settings — Reset

</details>

### 09.32 · Gradient tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L485-L536)

> Screen `toolbars-gradient-tool.png` (design archive): Toolbars · Gradient tool — Fold accent · Frame fill

**Interaction** — Paint controls use solid stop colors. Gradient Feather switches to an opacity ramp. Mesh switches to editable nodes and exposes the selected node color.

**Acceptance test** — Adjust the angle of the fill, then drag a feather across it. Undoing the feather leaves the 32° paint angle intact.

<details><summary>Visible labels and values</summary>

- Target — Frame fill
- Mode — Linear
- Start — #E9432F
- End — #75241B
- Angle — 32°
- Length — 46 mm
- Edit — Stops…

</details>

### 09.33 · Eyedropper

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L570-L587)

> Screen `toolbars-eyedropper.png` (design archive): Toolbars · Eyedropper — Folio badge · Frame fill

**Interaction** — Label the sampling mode beside the cursor. Object appearance explicitly includes fill, stroke, weight, opacity and effects. A pixel sample changes just the selected paint.

**Acceptance test** — Sample the red fold in Pixel mode. Badge stroke, effects and opacity stay unchanged. Switch to Appearance and review the extra properties before applying.

<details><summary>Visible labels and values</summary>

- Sample — Pixel
- From — Page 7
- Preview — #E9432F
- Apply to — Frame fill
- Opacity — Keep
- Effects — Keep
- Alternative — Appearance

</details>

### 09.34 · Measure tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L591-L601)

> Screen `toolbars-measure-tool.png` (design archive): Toolbars · Measure tool — Caption bottom to rule

**Interaction** — Label both reference edges on the page. Display signed deltas next to the unsigned distance. Temporary pan keeps the start point in document coordinates.

**Acceptance test** — Measure vertically from Y 346 pt to Y 358 pt. Reverse the drag. Distance remains 12 pt while the vertical delta changes sign.

<details><summary>Visible labels and values</summary>

- From — Caption
- To — Rule
- Across — 0 pt
- Down — 12 pt
- Distance — 12 pt
- Angle — 90°
- Shift — Snap 45°

</details>

### 09.35 · Temporary pan

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L603-L614)

> Screen `toolbars-temporary-pan.png` (design archive): Toolbars · Temporary pan — Space held · Pencil suspended

**Interaction** — Holding Space temporarily changes the cursor and modifier hint. Keep the active tool family, pending path points and selection intact through the pan.

**Acceptance test** — Hold Space in the middle of drawing a path, pan, then release it. Pencil and its previous preset return with the same unfinished path.

<details><summary>Visible labels and values</summary>

- View — Hand
- Page — 7 of 96
- Zoom — 175%
- Pan — Drag canvas
- Release — Resume Pencil
- Fit — File / Book Open / Scan

</details>

### 09.36 · Zoom and proof

[Source · SoftProofToggle.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/SoftProofToggle.tsx#L66-L79)

> Screen `toolbars-zoom-and-proof.png` (design archive): Toolbars · Zoom and proof — Spread 6–7 · Soft proof

**Interaction** — Keep screen mode separate from soft proofing. Offer Normal, Preview, Bleed, Slug and Presentation in a viewport-aware menu. Restore the last paper simulation and rendering intent when proofing resumes.

**Acceptance test** — Turn proof off and on. Paper simulation and relative colorimetric intent remain selected. Escape closes the screen menu and restores focus.

<details><summary>Visible labels and values</summary>

- Zoom — 125%
- Fit — File / Book Open / Scan
- Alt-click — Zoom out
- View — Preview
- Profile — PSO Coated v3
- Paper — Simulate
- Intent — Relative
- Proof — On

</details>

### 09.37 · Draw inspection

[Source · edit-context.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/edit-context.ts#L51-L62)

> Screen `toolbars-draw-inspection.png` (design archive): Toolbars · Draw inspection — Fold diagram · Page 7

**Interaction** — Ordinary entry starts in inspection. An explicit tool request activates that tool directly. Keep Layers open beside Stroke and identify the edited page path.

**Acceptance test** — Enter Draw with Layers pinned. The first click selects a path without adding a point. Both Layers and Stroke remain visible.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Module — Draw
- Mode — Inspect
- Artwork — 3 paths
- Panels — Layers + Stroke
- Edit — Select anchors
- View — 175%

</details>

### 09.38 · Anchor editing

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L241-L293)

> Screen `toolbars-anchor-editing.png` (design archive): Toolbars · Anchor editing — Fold diagram · Anchor 4 of 9

**Interaction** — Identify the anchor before any mutation. Offer Add on a segment, Delete on a point and Convert with a tangent preview. Direction handles share the selection highlight.

**Acceptance test** — Convert the fourth corner to a smooth point, then undo. Its former tangents return and the other eight anchors remain unchanged.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Direct select
- X — 42 mm
- Y — 63 mm
- Point — Corner
- Handles — Split
- Anchor — Plus / Minus / Spline

</details>

### 09.39 · Pen tool

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L237-L258)

> Screen `toolbars-pen-tool.png` (design archive): Toolbars · Pen tool — Draw · Open page path

**Interaction** — Label the result of Enter and Escape during construction. The first point shows a closing segment on hover or keyboard focus. Keep page and image paths clearly named.

**Acceptance test** — Add five anchors and press Enter. The finished path has no closing segment. A second draft cancelled before completion adds no object.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Pen
- Path — 5 points
- Stroke — #161619
- Weight — 1 pt
- Enter — Finish open
- First point — Close path
- Escape — Cancel

</details>

### 09.40 · Vector brush

[Source · tool-options.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tool-options.ts#L302-L371)

> Screen `toolbars-vector-brush.png` (design archive): Toolbars · Vector brush — Draw · New stroke

**Interaction** — Preview the actual brush footprint. Label whether the stroke stays adjustable or produces a filled outline. A changed preset is local until explicitly saved.

**Acceptance test** — Draw with Live stroke, then adjust the nib angle. Existing stroke geometry stays editable and changing the tool preset alone leaves it untouched.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Preset — Ink nib
- Result — Live stroke
- Size — 6 pt
- Angle — 25°
- Roundness — 45%
- Fidelity — 2 px
- Ink — #161619

</details>

### 09.41 · Variable width

[Source · tool-options.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tool-options.ts#L390-L435)

> Screen `toolbars-variable-width.png` (design archive): Toolbars · Variable width — Draw · Crease line

**Interaction** — Show both sides of the stroke around the width point. Outline conversion previews the resulting shape and explains the loss of live width editing.

**Acceptance test** — Drag beyond the 8 pt peak and verify the preview and applied stroke both stop at 8 pt. Undo removes only the width change.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Width
- Mode — Live
- Peak — 8 pt
- Gain — 1 pt/pt
- Falloff — 3 anchors
- Edit — Width points

</details>

### 09.42 · Region editing

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L435-L456)

> Screen `toolbars-region-editing.png` (design archive): Toolbars · Region editing — Draw · Fold diagram

**Interaction** — Highlight the eligible face before filling it. Switching to Shape Builder changes the action to merging. Region selection leaves the paint intact.

**Acceptance test** — Select the third face, apply vermilion and undo once. No adjacent region changes and the group stays editable.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Family — Regions
- Tool — Live paint
- Action — Fill face
- Region — 3 of 8
- Paint — #E9432F
- Other — Combine / Mouse Pointer2

</details>

### 09.43 · Type on a path

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L457-L491)

> Screen `toolbars-type-on-a-path.png` (design archive): Toolbars · Type on a path — Draw · Caption and arc

**Interaction** — Name both source and destination and show the proposed reading direction. An ineligible path explains what must change. Escape leaves the source story available.

**Acceptance test** — Preview the attachment on Arc 2, then cancel. The original caption remains editable in its frame and Arc 2 keeps its path.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Type on path
- Story — Fold caption
- Destination — Arc 2
- Text — 9 words
- Position — Above
- Action — Attach story

</details>

### 09.44 · Repeat editing

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L530-L552)

> Screen `toolbars-repeat-editing.png` (design archive): Toolbars · Repeat editing — Draw · Fold fins

**Interaction** — Expose repeat controls only for an existing repeat. Dragging its handle previews the spacing. Entering the source distinguishes one definition from its instances.

**Acceptance test** — Change the radius to 24 mm and undo. The original radius returns without expanding or duplicating the eight instances.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Repeat
- Mode — Radial
- Copies — 8
- Radius — 24 mm
- Sweep — 360°
- Edit — Source
- More — Repeat options

</details>

### 09.45 · Distortion preset

[Source · tool-options.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tool-options.ts#L503-L596)

> Screen `toolbars-distortion-preset.png` (design archive): Toolbars · Distortion preset — Draw · Fold silhouette

**Interaction** — Preview the footprint and direction. Keep shared width, height and strength positions stable across all seven distortion tools. Reserve the next slot for the active tool’s own parameter.

**Acceptance test** — Switch from Twirl to Warp and back. The twirl rate returns to 12° and no path changes until a gesture starts.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Twirl
- Width — 48 pt
- Height — 36 pt
- Angle — 15°
- Intensity — 40%
- Rate — 12°
- Settings — Detail…

</details>

### 09.46 · Symbol brush

[Source · tool-options.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tool-options.ts#L692-L785)

> Screen `toolbars-symbol-brush.png` (design archive): Toolbars · Symbol brush — Draw · Registration marks

**Interaction** — Keep the chosen definition and current instance count visible across the symbol family. Staining an instance and changing the shared definition use separate actions.

**Acceptance test** — Spray a group, switch to Spinner and rotate one instance. The symbol definition and the count of instances remain unchanged.

<details><summary>Visible labels and values</summary>

- Back — Layout
- Tool — Sprayer
- Symbol — Fold tick
- Instances — 18
- Diameter — 100 pt
- Intensity — 8
- Density — 5
- Orientation — Fixed

</details>

### 09.47 · Image inspection

[Source · edit-context-controller.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/edit-context-controller.tsx#L331-L352)

> Screen `toolbars-image-inspection.png` (design archive): Toolbars · Image inspection — Paper fold · Page 7

**Interaction** — Ordinary entry selects the image without arming a destructive brush. Identify the layer and target first. The exit states whether pending image edits will commit.

**Acceptance test** — Enter Image from Placement and pan. The image history stays empty. Exiting restores the original frame and crop.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Module — Image
- Mode — Inspect
- Layer — Paper
- Target — Pixels
- Image — 1200 × 1600 px
- Action — Edit layer

</details>

### 09.48 · Image selection

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L834-L871)

> Screen `toolbars-image-selection.png` (design archive): Toolbars · Image selection — Image · Paper layer

**Interaction** — Keep Replace, Add, Subtract and Intersect in one selector. Derive family membership from registration so a variant cannot silently exit the image.

**Acceptance test** — Open Polygonal Lasso from the flyout, close a five-point selection and choose Refine Edge. The layer, pending edits and Image menu survive each switch.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Tool — Polygonal lasso
- Combine — Replace
- Feather — 2 px
- Points — 5
- Path — Close path
- Edge — Refine…
- Exit — Done

</details>

### 09.49 · Pixel movement

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L608-L616)

> Screen `toolbars-pixel-movement.png` (design archive): Toolbars · Pixel movement — Image · Selected pixels

**Interaction** — Show pixel offsets on the image grid. A label beside the pointer distinguishes moving selected pixels from moving a layer or a page frame.

**Acceptance test** — Move selected pixels right by 12 px and up by 4 px. Image undo returns those pixels and the page frame never moves.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Tool — Move pixels
- Target — Selection
- Layer — Paper
- ΔX — 12 px
- ΔY — −4 px
- Transform — Rotate Ccw / Flip Horizontal
- Exit — Done

</details>

### 09.50 · Perspective crop

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L750-L772)

> Screen `toolbars-perspective-crop.png` (design archive): Toolbars · Perspective crop — Image · Paper fold

**Interaction** — Use a four-corner overlay and a corrected preview. Confirming changes the image crop. Cancelling returns to the previous crop with the layer selection intact.

**Acceptance test** — Move the fourth corner, inspect the corrected preview and cancel. The original pixel dimensions and frame placement are unchanged.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Tool — Perspective crop
- Corners — 4 points
- Width — 960 px
- Height — 1280 px
- Ratio — 3∶4
- Preview — Check / X

</details>

### 09.51 · Raster brush preset

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L892-L924)

> Screen `toolbars-raster-brush-preset.png` (design archive): Toolbars · Raster brush preset — Image · Paper layer · Pixels

**Interaction** — Keep the layer target ahead of brush controls. Changing a preset updates the tip preview without painting. Done commits the pending image edits to the document and returns to placement.

**Acceptance test** — Choose Soft round, change opacity and paint one stroke. Undo inside Image removes the stroke without reverting the document layout.

<details><summary>Visible labels and values</summary>

- Target — Pixels
- Preset — Soft round
- Size — 48 px
- Hardness — 20%
- Opacity — 80%
- Flow — 45%
- Paint — #E9432F
- Exit — Done

</details>

### 09.52 · Layer mask brush

[Source · edit-kind.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/edit-kind.ts#L113-L137)

> Screen `toolbars-layer-mask-brush.png` (design archive): Toolbars · Layer mask brush — Image · Paper layer · Mask

**Interaction** — Mask editing keeps the brush positions fixed while the paint selector becomes grayscale. Label whether a stroke reveals or conceals. Keep the active mask outlined in Layers.

**Acceptance test** — Paint black on the mask, undo and redo in Image, then choose Done. Document undo restores the prior mask and the source pixels remain unchanged.

<details><summary>Visible labels and values</summary>

- Target — Mask
- Preset — Soft round
- Size — 48 px
- Hardness — 20%
- Opacity — 80%
- Effect — Conceal
- Gray — #000000
- Exit — Done

</details>

### 09.53 · Adjustment layer

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L1617-L1640)

> Screen `toolbars-adjustment-layer.png` (design archive): Toolbars · Adjustment layer — Image · Curves 1

**Interaction** — Expose curve settings in the same position as brush options while the adjustment layer is active. Compare temporarily bypasses this adjustment without rasterizing the result.

**Acceptance test** — Set the midpoint output to 144 and hold Compare. Releasing it restores the adjusted preview and the curve stays editable.

<details><summary>Visible labels and values</summary>

- Target — Adjustment
- Layer — Curves 1
- Channel — RGB
- Input — 128
- Output — 144
- Preview — On
- Compare — Original
- Exit — Done

</details>

### 09.54 · Clone source

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L941-L963)

> Screen `toolbars-clone-source.png` (design archive): Toolbars · Clone source — Image · Paper layer

**Interaction** — Identify the stored source and overlay its sample near the pointer. Without a source, show the sampling gesture and withhold painting until the source exists.

**Acceptance test** — Set a source and drag twice with Aligned on. Both strokes preserve the 24 px horizontal and −8 px vertical offsets.

<details><summary>Visible labels and values</summary>

- Target — Pixels
- Tool — Clone stamp
- Source — Sample 1
- Offset — 24 × −8 px
- Aligned — On
- Size — 32 px
- Opacity — 65%
- Exit — Done

</details>

### 09.55 · Retouching preset

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L964-L1003)

> Screen `toolbars-retouching-preset.png` (design archive): Toolbars · Retouching preset — Image · Paper layer

**Interaction** — Give lightening, darkening, saturation and detail tools distinct names and previews. Only show exposure and tonal range when the actual tool supports them.

**Acceptance test** — Change Dodge to Burn, then to Blur. The pointer and label change with the action and Blur exposes its own strength instead of exposure.

<details><summary>Visible labels and values</summary>

- Target — Pixels
- Tool — Dodge
- Range — Midtones
- Exposure — 15%
- Size — 42 px
- Protect tones — On
- Brush — Soft round
- Exit — Done

</details>

### 09.56 · Image path

[Source · vector-contrib.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/vector-contrib.ts#L323-L392)

> Screen `toolbars-image-path.png` (design archive): Toolbars · Image path — Image · Paper layer

**Interaction** — Identify the image as the path owner. Select a different image pen or shape without leaving the same image. Conversion previews the resulting pixel selection.

**Acceptance test** — Switch from Freeform Pen to image Direct Selection and adjust one point. No page path is created and the document frame stays selected on return.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Tool — Freeform pen
- Destination — Image path
- Path — Fold edge
- Points — 12
- Convert — Selection
- Exit — Done

</details>

### 09.57 · Image text

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L1988-L1995)

> Screen `toolbars-image-text.png` (design archive): Toolbars · Image text — Image · Type layer

**Interaction** — Identify image type before the shared type controls. Keep the editable layer distinct from page copy. Painting text into pixels requires a separate rasterize action.

**Acceptance test** — Edit Label and return to the page. Page story counts are unchanged. Reopening the image restores the editable type layer.

<details><summary>Visible labels and values</summary>

- Target — Image type
- Layer — Label
- Font — Newsreader
- Face — Regular
- Size — 36 px
- Align — Align Left / Align Center / Align Right
- Ink — #161619
- Exit — Done

</details>

### 09.58 · Content without a caret

[Source · toolbars.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/toolbars.tsx#L308-L370)

> Screen `toolbars-content-without-a-caret.png` (design archive): Toolbars · Content without a caret — Content · No story selected

**Interaction** — Bring story choice and style management forward before a caret exists. If a text frame is already selected, offer Edit selected story and name that story.

**Acceptance test** — Switch to Content with a picture selected. Choose story opens the story list and no type setting can overwrite the picture or an unrelated story.

<details><summary>Visible labels and values</summary>

- Mode — Content
- Story — Choose story…
- Browse — 14 stories
- Find — Search text
- Manage — Styles
- Navigation — Chevron Left / Chevron Right
- View — Focus

</details>

### 09.59 · Content with a range

[Source · control-bar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/control-bar.tsx#L686-L784)

> Screen `toolbars-content-with-a-range.png` (design archive): Toolbars · Content with a range — Content · Headline · 4 words

**Interaction** — Use the same type fields, order and scope as Direct Layout. The extra story control identifies the next overflow once composition finishes.

**Acceptance test** — Switch from Direct Layout to Content with the headline highlighted. The four words, local leading, style and active insertion end remain identical.

<details><summary>Visible labels and values</summary>

- Style — Feature title
- Character — None
- Font — Newsreader
- Face — Regular
- Size — 112 pt
- Leading · Local — 106 pt
- Align — Align Left / Align Center / Align Right / Align Justify
- Story — Fits

</details>

### 09.60 · Word editing

[Source · home-group.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/word/home-group.tsx#L119-L354)

> Screen `toolbars-word-editing.png` (design archive): Toolbars · Word editing — Documents · Paper study.docx · Page 6

**Interaction** — Keep core text controls stable. Separate Show hidden text, a view preference, from Hide selected text, a content edit. Explain the supported save route for edited Word content.

**Acceptance test** — Toggle Show hidden text twice. The revision list and file content stay unchanged. Hiding selected text creates a single undoable content edit.

<details><summary>Visible labels and values</summary>

- Style — Heading 2
- Font — Newsreader
- Size — 18 pt
- Emphasis — Bold / Italic / Underline / Strikethrough
- Lists — List / List Ordered
- Paragraph — Align Left / Align Center / Align Right
- Show — Markup
- Return — Layout

</details>

### 09.61 · Word review

[Source · review.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/word/review.tsx#L738-L858)

> Screen `toolbars-word-review.png` (design archive): Toolbars · Word review — Documents · Paper study.docx · Page 6

**Interaction** — Keep document revisions separate from page comments. Scope decisions to the displayed change. A bulk decision first shows the author filter and affected count.

**Acceptance test** — Accept the insertion on page 6 under Mina Cole’s filter. The deletion on page 7 and all other authors’ changes remain undecided.

<details><summary>Visible labels and values</summary>

- Track — On
- Markup — All changes
- Author — Mina Cole
- Change — 1 of 2
- Navigate — Chevron Left / Chevron Right
- Decision — Accept
- Alternative — Reject
- Return — Layout

</details>

### 09.62 · Comments on a page

[Source · toolbars.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/toolbars.tsx#L517-L537)

> Screen `toolbars-comments-on-a-page.png` (design archive): Toolbars · Comments on a page — Layout · Page 7 · Paper fold

**Interaction** — Open comments as a focused review task within layout. Keep the current object visible and avoid presenting approval actions unless the host can store the decision.

**Acceptance test** — Show the second open pin and resolve it. The next open thread receives focus, and undoing the resolution restores the original thread and its history.

<details><summary>Visible labels and values</summary>

- Scope — This spread
- Filter — Open
- Thread — 2 of 4
- Navigate — Chevron Left / Chevron Right
- Locate — Show pin
- Discuss — Reply
- Status — Resolve
- Return — Layout

</details>

### 09.63 · Spreadsheet cell

[Source · grid-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/grid-panel.tsx#L354-L419)

> Screen `toolbars-spreadsheet-cell.png` (design archive): Toolbars · Spreadsheet cell — Spreadsheets · Costs · D2

**Interaction** — Keep the formula visible next to its calculated result. A pending edit stays bound to D2 while the designer expands the grid. Disclose whether the placed table is a snapshot or linked.

**Acceptance test** — Change the formula in D2 and press Escape. The original formula and €72.00 result return and the placed table remains unchanged.

<details><summary>Visible labels and values</summary>

- Back — Page 12
- Sheet — Costs
- Cell — D2
- Formula — =B2\*C2
- Result — €72.00
- Format — EUR
- Input — Check / X
- View — Expand grid

</details>

### 09.64 · Spreadsheet range

[Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/properties-panel.ts#L204-L232)

> Screen `toolbars-spreadsheet-range.png` (design archive): Toolbars · Spreadsheet range — Spreadsheets · Costs · 24 cells

**Interaction** — Scope formatting to the selection and reserve formula edits for one explicit active cell. Replacing values across a range opens a separate review.

**Acceptance test** — Set two decimal places for D2–D25. All 24 formulas and mixed font weights survive the display-format change.

<details><summary>Visible labels and values</summary>

- Back — Page 12
- Range — D2–D25
- Format — Currency
- Currency — EUR
- Decimals — 2
- Weight — Mixed
- Apply — Format range

</details>

### 09.65 · Connect data

[Source · toolbars.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/toolbars.tsx#L492-L513)

> Screen `toolbars-connect-data.png` (design archive): Toolbars · Connect data — Data layout · No source

**Interaction** — Lead with choosing an authorized source. Expose data permissions and storage before connecting. Offer navigation through setup without inventing a record count.

**Acceptance test** — Cancel the source chooser. No dataset, draft mapping or generated page appears, and focus returns to Connect data.

<details><summary>Visible labels and values</summary>

- Source — Connect data…
- Import — File…
- Existing — Datasets
- Destination — This document
- Workflow — 1 of 6
- Help — Field mapping

</details>

### 09.66 · Record preview

[Source · workspace-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/data/packages/data-bundle/src/panels/workspace-panel.tsx#L105-L148)

> Screen `toolbars-record-preview.png` (design archive): Toolbars · Record preview — Data layout · In stock · 24 of 160

**Interaction** — Keep source, query and current record together. Browsing changes only the preview. Reveal overflow on the responsible record and preserve the template’s field mappings.

**Acceptance test** — Visit the longest matching record, inspect its overflow and return to Template. The same 24 records remain selected and no generated pages were written.

<details><summary>Visible labels and values</summary>

- Source — Papers
- Query — In stock
- Record — 17 of 24
- Browse — Chevron Left / Chevron Right
- View — Preview
- Issue — 1 overset
- Inspect — Next issue
- Return — Template

</details>

### 09.67 · Presentation editing

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/activate.ts#L580-L642)

> Screen `toolbars-presentation-editing.png` (design archive): Toolbars · Presentation editing — Presentations · Fieldwork.pptx

**Interaction** — Keep slide operations scoped to the current slide. The transition preview starts on the preceding slide. Starting a presentation uses the selected slide and leaves the editing view recoverable.

**Acceptance test** — Preview the transition into slide 4, then exit. Slide 4 remains selected and the transition on slide 5 is unchanged.

<details><summary>Visible labels and values</summary>

- Slide — 4 of 12
- Layout — Section divider
- Insert — Type / Image / Shapes
- Transition — Push left
- Duration — 0.750 s
- Notes — Open notes
- Show — From slide 4
- Return — Layout

</details>

### 09.68 · Slide placeholder

[Source · placeholder.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/schema/placeholder.json#L1-L65)

> Screen `toolbars-slide-placeholder.png` (design archive): Toolbars · Slide placeholder — Presentations · Slide 4 · Paper fold

**Interaction** — Distinguish a local replacement from the shared slide master. Keep the placeholder outline visible and preview the crop before placement.

**Acceptance test** — Replace the picture in slide 4 and compare another slide using the same layout. Its image and the master definition are unchanged.

<details><summary>Visible labels and values</summary>

- Back — Slide 4
- Target — Picture slot
- Image — Paper fold
- Fit — Fill and crop
- Focus — Center
- Replace — This slide
- Template — View master

</details>

### 09.69 · Web frame

[Source · web-source-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/web-source-panel.tsx#L1463-L1656)

> Screen `toolbars-web-frame.png` (design archive): Toolbars · Web frame — Web · Fold guide · Page 7

**Interaction** — Distinguish the browser preview of a draft from the last saved publication rendering. Exiting offers to preserve the draft. A missing preview font stays visible as a warning.

**Acceptance test** — Change the heading in the draft and return to Frame without saving. The publication retains its previous rendering and reopening restores the draft.

<details><summary>Visible labels and values</summary>

- Back — Frame
- Editing — This frame
- Source — HTML
- Line — 2
- Preview — Browser
- Draft — Unsaved
- Issue — Font missing
- Apply — Save to document

</details>

### 09.70 · PDF vector placement

[Source · import-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/publish/packages/pdf-bundle/src/vectors/import-panel.tsx#L167-L258)

> Screen `toolbars-pdf-vector-placement.png` (design archive): Toolbars · PDF vector placement — PDF · Crease guide.pdf

**Interaction** — Identify the selected source page and destination separately. Preview imported paths at final size. Choosing outlines explains the loss of searchable text before placing.

**Acceptance test** — Select source page 2 and halve its 200 × 280 mm size. Confirm a 100 × 140 mm placement on page 7 and a single undo step.

<details><summary>Visible labels and values</summary>

- Source — 2 of 4
- Page — 7
- Scale — 50%
- Final size — 100 × 140 mm
- Text — Editable frames
- Notes — 1 format note
- Action — Place vectors
- Exit — Cancel

</details>

### 09.71 · Prepress check

[Source · toolbars.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/toolbars.tsx#L374-L489)

> Screen `toolbars-prepress-check.png` (design archive): Toolbars · Prepress check — Press edition · All 96 pages

**Interaction** — Prepress and Export share the job and standard. Selecting the findings count opens the responsible frame. Distinguish the configured bleed from checked artwork coverage.

**Acceptance test** — Run the press check with three hidden lines on page 7. The findings count opens that frame and the export summary identifies the same error.

<details><summary>Visible labels and values</summary>

- Job — Press edition
- Standard — PDF/X-4
- Profile — PSO Coated v3
- Bleed — 3 mm
- Scope — 1–96
- Findings — 1 error
- Action — Recheck

</details>

### 09.72 · Outdated check

[Source · preflight-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/preflight-panel.tsx#L83)

> Screen `toolbars-outdated-check.png` (design archive): Toolbars · Outdated check — Press edition · Revision 49

**Interaction** — Invalidate the result on a relevant edit. Retain the old report with its revision and scope. If the next check fails, display failure and Retry without restoring an earlier success.

**Acceptance test** — After a successful check, change the standard and force the next check to fail. Neither toolbar nor footer presents the earlier pass as current.

<details><summary>Visible labels and values</summary>

- Job — Press edition
- Standard — PDF/X-4
- Last run — Revision 48
- Status — Outdated
- History — 1 old finding
- Action — Recheck

</details>

### 09.73 · Export PDF

[Source · toolbars.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit/toolbars.tsx#L542-L580)

> Screen `toolbars-export-pdf.png` (design archive): Toolbars · Export PDF — Export · Fieldwork · Issue 04

**Interaction** — The main action names the actual next step. Review issue returns to the affected content with an explicit way back to this job. Changing a picker never writes a file.

**Acceptance test** — Switch to page images and back. The PDF/X-4 draft, 96-page range and unresolved issue are still present, with no files created.

<details><summary>Visible labels and values</summary>

- Format — PDF
- Preset — Press edition
- Standard — PDF/X-4
- Pages — All 96
- Profile — PSO Coated v3
- Status — 1 issue
- Action — Review issue

</details>

### 09.74 · Export page images

[Source · export-views.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-views.tsx#L125)

> Screen `toolbars-export-page-images.png` (design archive): Toolbars · Export page images — Export · Pages 6–17

**Interaction** — Show the selected source, exact output count and per-page pixel dimensions before enabling export. Detect duplicate names before starting a batch.

**Acceptance test** — Choose pages 6–17 and confirm twelve unique file names. A conflicting naming pattern disables the batch and identifies the collision.

<details><summary>Visible labels and values</summary>

- Source — Whole pages
- Format — PNG
- Range — 6–17
- Resolution — 300 ppi
- Page size — 2480 × 3508 px
- Names — 12 unique
- Action — Export 12 PNGs

</details>

### 09.75 · Compact text controls

[Source · ContextToolbar.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ContextToolbar.tsx#L346-L371)

> Screen `toolbars-compact-text-controls.png` (design archive): Toolbars · Compact text controls — Headline · 4 words · Narrow workspace

**Interaction** — Collapse complete groups in a stable order. Keep the active target and local change readable. More contains the same controls and keyboard order as the wide bar, with the current values intact.

**Acceptance test** — At 640 px with enlarged German labels, open More by keyboard and change tracking. The four-word selection survives and the canvas does not move.

<details><summary>Visible labels and values</summary>

- Target — Text
- Style — Feature title
- Size / Lead — 112 / 106 pt
- Align — Left
- Change — Local lead
- More — Controls…

</details>

### 09.76 · Embedded copy editor

[Source · types.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/profile/types.ts#L140-L166)

> Screen `toolbars-embedded-copy-editor.png` (design archive): Toolbars · Embedded copy editor — Host template · Headline

**Interaction** — Expose only edits granted by the host. A style can be a readout. Apply the same restrictions to menus, search, pins and shortcuts and provide a permitted route to repair overflow.

**Acceptance test** — Open a copy-only embed with a previously pinned Transform control. Neither the pin nor a shortcut permits resizing the locked frame.

<details><summary>Visible labels and values</summary>

- Field — Headline
- Style — Feature title
- Limit — 32 characters
- Used — 18 of 32
- Fit — Fits
- Next — Caption

</details>

### 09.77 · Editing scope recovery

[Source · ContributedBarItems.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ContributedBarItems.tsx#L44-L90)

> Screen `toolbars-editing-scope-recovery.png` (design archive): Toolbars · Editing scope recovery — Image · Pending changes

**Interaction** — The shell owns the return route even when a module toolbar fails. Preserve the active image session and pending edits. Offer retry and a safe exit that names the effect of leaving.

**Acceptance test** — Force the contributed strip to fail during a mask edit. Reload the controls and confirm the same layer, mask and pending stroke return exactly once.

<details><summary>Visible labels and values</summary>

- Back — Placement
- Target — Paper mask
- Controls — Unavailable
- Edits — Retained
- Recovery — Reload controls
- Exit — Review changes

</details>

## 10 · Tool rail and flyouts

123 tool definitions grouped into 21 families. The inventory includes 31 core definitions, 39 Draw tools and 53 Image tools. Four core definitions are planned. An empty shortcut cell means no shortcut is shown here. Each key must resolve within the focused context.

**Check the Image manifest before release.** The current edit-context list includes 41 of 53 registered tools. Verify Polygonal lasso, Quick selection, Perspective crop, Freeform pen, Direct selection, Ellipse, Polygon, Line, Custom shape, Magnetic lasso, Refine edge brush and Object selection individually. Where a tool is intentionally unavailable, suppress its shortcut and pin in the same context.

[Core · Selection](#1001--core--selection) · [Core · Type and paths](#1002--core--type-and-paths) · [Core · Frames and shapes](#1003--core--frames-and-shapes) · [Core · Transform and cut](#1004--core--transform-and-cut) · [Core · Color and view](#1005--core--color-and-view) · [Core · Planned tools](#1006--core--planned-tools) · [Draw · Anchors and paths](#1007--draw--anchors-and-paths) · [Draw · Vector brushes](#1008--draw--vector-brushes) · [Draw · Regions and cuts](#1009--draw--regions-and-cuts) · [Draw · Liquify](#1010--draw--liquify) · [Draw · Repeat and space](#1011--draw--repeat-and-space) · [Draw · Symbols](#1012--draw--symbols) · [Image · Selections](#1013--image--selections) · [Image · Pixels and crop](#1014--image--pixels-and-crop) · [Image · Brushes and history](#1015--image--brushes-and-history) · [Image · Erasers and fills](#1016--image--erasers-and-fills) · [Image · Repair](#1017--image--repair) · [Image · Tone and detail](#1018--image--tone-and-detail) · [Image · Image paths](#1019--image--image-paths) · [Image · Shapes and type](#1020--image--shapes-and-type) · [Image · Inspect and slice](#1021--image--inspect-and-slice)

### 10.01 · Core · Selection

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L91)

> Screen `tools-core-selection.png` (design archive): Tools · Core · Selection — Core · 4 tools

**Interaction** — Keep the two pointers in fixed slots. Preview a bounding box for Selection and a point for Direct Selection. Show the folio, dimensions and insertion edge before page changes. Inside Image, Selection returns to layout while Direct Selection targets a page path.

**Acceptance test** — On page 6, press A over a path and move one anchor. Undo, press V and drag. The entire object must move. Shift+P must then identify page 6 before an insertion.

<details><summary>Visible labels and values</summary>

- Selection · V
- Direct Selection · A
- Pages and artboards
- Page · Shift+P
- Artboard · Shift+O
- Alt-click a page to insert after it. Alt-drag an artboard to duplicate it.
- Edit tools…

</details>

### 10.02 · Core · Type and paths

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L199)

> Screen `tools-core-type-and-paths.png` (design archive): Tools · Core · Type and paths — Core · 5 tools

**Interaction** — Keep Type in its own stable slot. When drawing a page path, show the next segment, the close-point marker and a live finish or cancel hint. Smooth exposes tolerance and highlights the affected portion before a drag.

**Acceptance test** — Place a caret and type the letters T, P and N. None may change the active tool. Leave text editing, press P and verify that the next click starts a page path.

<details><summary>Visible labels and values</summary>

- Type · T
- Draw on the page
- Line · \
- Pen · P
- Pencil · N
- Smooth
- Type places a caret on click and draws a text frame on drag.
- Edit tools…

</details>

### 10.03 · Core · Frames and shapes

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L317)

> Screen `tools-core-frames-and-shapes.png` (design archive): Tools · Core · Frames and shapes — Core · 6 tools

**Interaction** — Preview an empty frame with a crossing line and a painted shape with current defaults. Share polygon side count and star inset, and label which geometry the next drag creates. A placement must state whether it replaces existing content.

**Acceptance test** — Draw a polygon frame and a polygon with six sides. Place a picture into the frame and confirm that the painted polygon and its defaults remain unchanged.

<details><summary>Visible labels and values</summary>

- Rectangle Frame · F
- Ellipse Frame
- Polygon Frame
- Painted shapes
- Rectangle · M
- Ellipse · L
- Polygon
- Frames accept placed content. Shapes use the current fill and stroke.
- Edit tools…

</details>

### 10.04 · Core · Transform and cut

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L408)

> Screen `tools-core-transform-and-cut.png` (design archive): Tools · Core · Transform and cut — Core · 5 tools

**Interaction** — Show before and after angle, size or skew directly at the pivot. In an image context, label the target as the page frame. Scissors previews a single point cut and links to Draw’s Knife for a drawn cut when installed.

**Acceptance test** — Rotate the Paper fold frame from a corner pivot and cancel. Its geometry and image crop must remain unchanged. A subsequent Scissors cut on a path must create one split at the previewed point.

<details><summary>Visible labels and values</summary>

- Free Transform · E
- Rotate · R
- Scale · S
- Shear · O
- Cut a path
- Scissors · C
- The pivot stays visible as you rotate, scale or shear a frame.
- Edit tools…

</details>

### 10.05 · Core · Color and view

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L485)

> Screen `tools-core-color-and-view.png` (design archive): Tools · Core · Color and view — Core · 7 tools

**Interaction** — Show a paint ramp for Gradient Swatch, a transparency ramp for Gradient Feather and a node grid for Mesh. Name the Eyedropper sample scope before clicking. Keep Measure by the rulers and Hand and Zoom by the view controls.

**Acceptance test** — Activate Gradient Feather and temporarily pan with Space. Releasing Space must restore Gradient Feather and the prior opacity settings without changing the remembered family member.

<details><summary>Visible labels and values</summary>

- Gradient Swatch · G
- Mesh
- Gradient Feather · Shift+G
- Eyedropper · I
- Inspect and navigate
- Measure · Shift+M
- Hand · H
- Zoom · Z
- Hold Space to pan temporarily. Alt-click with Zoom to zoom out.
- Edit tools…

</details>

### 10.06 · Core · Planned tools

[Source · built-in-tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/built-in-tools.ts#L157)

> Screen `tools-core-planned-tools.png` (design archive): Tools · Core · Planned tools — Core · 4 planned tools

**Interaction** — Treat this card as a release inventory. U for Gap and B for Content Collector are reserved identifiers only. Show neither as a usable shortcut. Keep the separately implemented Image Note available inside Image.

**Acceptance test** — In the production layout, search for each planned tool and press U and B on the canvas. No placeholder should activate. In Image, Note must remain usable.

<details><summary>Visible labels and values</summary>

- Unavailable in this build
- Gap
- Content Collector
- Content Placer
- Note
- These four definitions have no activation command. Keep them out of the working rail.
- View available tools

</details>

### 10.07 · Draw · Anchors and paths

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L243)

> Screen `tools-draw-anchors-and-paths.png` (design archive): Tools · Draw · Anchors and paths — Draw · 7 tools

**Interaction** — Show a hollow point for a proposed addition and highlight an existing point before removal or conversion. A plain entry into Draw should inspect the artwork until the designer chooses a tool. Retain the source story when cancelling a path attachment.

**Acceptance test** — Open Draw without a tool request and click an existing curve. Confirm that no anchor was inserted. Choose Type on a Path, preview a selected story and cancel. Its original frame must still contain the story.

<details><summary>Visible labels and values</summary>

- Add Anchor Point · =
- Delete Anchor Point · -
- Convert Direction Point · Shift+C
- Curvature · Shift+U
- Selection and reshaping
- Lasso Select · Shift+Q
- Reshape
- Type on a Path · Shift+H
- Type on a Path attaches a story. Preview the text and the destination path first.
- Edit tools…

</details>

### 10.08 · Draw · Vector brushes

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L319)

> Screen `tools-draw-vector-brushes.png` (design archive): Tools · Draw · Vector brushes — Draw · 4 tools

**Interaction** — Keep the brush family separate from anchor editing. Preview the swept outline for a paint stroke and the affected region for Eraser. Share nib size, angle, roundness and fidelity between the options popover and the toolbar wherever the brush supports them.

**Acceptance test** — Set Paintbrush size to 6 pt and angle to 45°. Open settings from the rail and confirm both values. Switch to Eraser and back and verify the brush retains its own settings.

<details><summary>Visible labels and values</summary>

- Paintbrush · Shift+J
- Blob Brush · Shift+K
- Eraser · Shift+I
- Width · Shift+S
- Nib size 6 pt · Angle 45°
- Preview the nib at the current zoom. The Width tool acts on a stroke.
- Edit tools…

</details>

### 10.09 · Draw · Regions and cuts

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L294)

> Screen `tools-draw-regions-and-cuts.png` (design archive): Tools · Draw · Regions and cuts — Draw · 7 tools

**Interaction** — Display a face highlight for Live Paint and a distinct merge preview for Shape Builder. Keep Shaper, Join and Path Eraser alongside path repair. Knife previews the cut across the artwork and links to the core Scissors for a single point.

**Acceptance test** — On two overlapping shapes, use Shift+V to select a Live Paint face and K to color it. Only that face may change. Undo and verify that the underlying outlines are still separate.

<details><summary>Visible labels and values</summary>

- Shape Builder · Shift+B
- Live Paint Bucket · K
- Live Paint Selection · Shift+V
- Shape and cut
- Shaper
- Join
- Knife
- Path Eraser
- The highlighted region shows what will merge, fill or be selected.
- Edit tools…

</details>

### 10.10 · Draw · Liquify

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L633)

> Screen `tools-draw-liquify.png` (design archive): Tools · Draw · Liquify — Draw · 7 tools

**Interaction** — Give each member a distinct before and after sample, even without a shortcut. Keep each brush’s intensity and dimensions with that tool and allow a specific brush to be pinned. Escape discards any uncommitted deformation.

**Acceptance test** — Set different intensities for Twirl and Wrinkle. Switch between them using the keyboard and verify each recalls its own value. Cancel a preview and compare the path coordinates with the original.

<details><summary>Visible labels and values</summary>

- Warp
- Twirl
- Pucker
- Bloat
- Scallop
- Crystallize
- Wrinkle
- Preview the distortion inside the brush footprint before touching the artwork.
- Edit tools…

</details>

### 10.11 · Draw · Repeat and space

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L530)

> Screen `tools-draw-repeat-and-space.png` (design archive): Tools · Draw · Repeat and space — Draw · 6 tools

**Interaction** — Show the compatible target before arming a specialist. Puppet Warp exposes pins, Envelope Mesh shows the existing envelope and perspective tools identify the active plane. Keep grid visibility independent of object selection and let users return to their previous view.

**Acceptance test** — With a flat rectangle selected, request Repeat and verify the guidance says what to select. Choose an existing repeat, drag a handle and undo once. Its count and spacing must both return.

<details><summary>Visible labels and values</summary>

- Repeat
- Flare
- Puppet Warp
- Envelope Mesh
- Perspective
- Perspective Grid
- Perspective Selection
- Repeat steers a selected repeat. Select a repeat to show its handles.
- Edit tools…

</details>

### 10.12 · Draw · Symbols

[Source · tools.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/tools.ts#L709)

> Screen `tools-draw-symbols.png` (design archive): Tools · Draw · Symbols — Draw · 8 tools

**Interaction** — Keep the family searchable by name and detachable. Explain whether a change affects instances or a shared definition. Place 9-Slice Guides both here and on the selected instance. The Width shortcut Shift+S remains reserved for Width.

**Acceptance test** — At 800 × 600, open the family by keyboard, reach 9-Slice Guides and close the flyout with Escape. Focus must return to the opener and the selected instance must remain unchanged.

<details><summary>Visible labels and values</summary>

- Symbol Sprayer
- Symbol Shifter
- Symbol Scruncher
- Symbol Sizer
- Symbol Spinner
- Symbol Stainer
- Symbol Screener
- Selected instance
- 9-Slice Guides
- Show the active symbol definition and instance count before a brush gesture.
- Edit tools…

</details>

### 10.13 · Image · Selections

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L795)

> Screen `tools-image-selections.png` (design archive): Tools · Image · Selections — Image · 9 tools

**Interaction** — Place Replace, Add, Subtract and Intersect above the preview. Keep all selection variants inside the current image and layer. A missing model must explain how to enable Object selection and offer an available manual alternative.

**Acceptance test** — With an unsaved stroke, invoke Polygonal lasso, Magnetic lasso, Quick selection, Refine edge brush and Object selection from the flyout and search. Every available choice must preserve the image session, layer and stroke.

<details><summary>Visible labels and values</summary>

- Marquee (rectangle) · Y
- Marquee (ellipse) · Shift+Y
- Lasso · Shift+L
- Polygonal lasso
- Magnetic lasso
- Selection by content
- Magic wand · Shift+W
- Quick selection
- Object selection
- Refine edge brush
- Close a polygon with Enter. Escape cancels the outline and keeps the image open.
- Edit tools…

</details>

### 10.14 · Image · Pixels and crop

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L593)

> Screen `tools-image-pixels-and-crop.png` (design archive): Tools · Image · Pixels and crop — Image · 4 tools

**Interaction** — Promote Move pixels out of the crop flyout. Show the layer, selected bounds and output dimensions at the top. Free transform acts on image content. The E shortcut belongs to the page frame’s Free Transform. Perspective crop previews the four corners before applying.

**Acceptance test** — Select pixels and move them, then open Perspective crop and cancel. Confirm the moved selection remains, the outer page frame has the same bounds and the image editor stays active.

<details><summary>Visible labels and values</summary>

- Move pixels
- Free transform
- Crop the image
- Crop · Shift+X
- Perspective crop
- Output width 2480 px · Output height 3508 px
- Move pixels affects the current image selection or layer. V returns to the layout.
- Edit tools…

</details>

### 10.15 · Image · Brushes and history

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L893)

> Screen `tools-image-brushes-and-history.png` (design archive): Tools · Image · Brushes and history — Image · 6 tools

**Interaction** — Lead with the active layer and whether the brush targets pixels or a mask. Show size inline, then the main tool-specific setting. History brushes name their source state and preview the recoverable region. Keep previous brush settings when returning from temporary Hand.

**Acceptance test** — Paint on a layer mask, hold Space to pan and release. Verify that the exact brush, mask and size resume. Undo once inside Image and check that the mask stroke disappears without moving the frame.

<details><summary>Visible labels and values</summary>

- Brush (raster) · Q
- Pencil (raster) · Shift+F
- Mixer brush
- Color replacement
- Restore from history
- History brush
- Art history brush
- History brushes need a source state. Choose it before painting.
- Edit tools…

</details>

### 10.16 · Image · Erasers and fills

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L915)

> Screen `tools-image-erasers-and-fills.png` (design archive): Tools · Image · Erasers and fills — Image · 5 tools

**Interaction** — Show hardness or tolerance appropriate to the eraser. Preview affected pixels at boundaries, reveal locked transparency and state the current mask or layer before a fill. Keep image gradients distinct from the page’s Gradient Swatch tool.

**Acceptance test** — With a locked layer, request Magic eraser and confirm the reason appears without changing pixels. Unlock and apply a gradient to a selection. Check that pixels outside the selection and the page frame fill stay unchanged.

<details><summary>Visible labels and values</summary>

- Eraser (raster) · Shift+E
- Background eraser
- Magic eraser
- Fill a region
- Paint bucket
- Gradient
- A checkerboard previews transparency. Fill tools preview the active image color.
- Edit tools…

</details>

### 10.17 · Image · Repair

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L942)

> Screen `tools-image-repair.png` (design archive): Tools · Image · Repair — Image · 8 tools

**Interaction** — Separate sampled repair from automatic correction. Draw the source point and offset for Clone stamp and Healing brush and preview the region for Patch and Remove. Inside Image, J selects Healing brush. In layout it toggles the fill target.

**Acceptance test** — Press J with the image open and verify Healing brush activates. Exit to layout and press J again. Only the fill target should change. No tool shortcut should fire when these letters are typed into text.

<details><summary>Visible labels and values</summary>

- Clone stamp · Shift+T
- Healing brush · J
- Spot healing brush
- Patch
- Red eye
- Content-aware repair
- Content-aware move
- Remove
- Sampling brush
- Sampling brush marks the source area for content-aware fill.
- Edit tools…

</details>

### 10.18 · Image · Tone and detail

[Source · activate.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/activate.ts#L971)

> Screen `tools-image-tone-and-detail.png` (design archive): Tools · Image · Tone and detail — Image · 6 tools

**Interaction** — Show distinct sample results for lightening, darkening, saturation, blur, edge detail and smearing. Keep exposure, strength or flow next to the cursor size as appropriate. Mark the current pixel or mask target and let the designer inspect the original.

**Acceptance test** — Brush a small area with Dodge, then Burn. Undo twice and verify that the source pixels match their original values. No change should be recorded against a page object.

<details><summary>Visible labels and values</summary>

- Dodge
- Burn
- Sponge
- Detail
- Blur (brush)
- Sharpen (brush)
- Smudge
- Use the same patch of the photograph to compare each effect.
- Edit tools…

</details>

### 10.19 · Image · Image paths

[Source · vector-contrib.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/vector-contrib.ts#L324)

> Screen `tools-image-image-paths.png` (design archive): Tools · Image · Image paths — Image · 4 tools

**Interaction** — Give the work path a name and display the active path operation. Highlight the whole contour for Path selection and the point under the pointer for Direct selection. Switching tools must keep an unsaved work path and the image session intact.

**Acceptance test** — Draw a work path with Freeform pen and move one anchor using Image Direct selection. Verify the page frame has not moved, the path remains editable and undo restores only the anchor.

<details><summary>Visible labels and values</summary>

- Pen
- Freeform pen
- Path selection
- Direct selection
- Path operation · Combine shapes
- These tools edit paths inside the image. P and A target page paths.
- Edit tools…

</details>

### 10.20 · Image · Shapes and type

[Source · vector-contrib.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/vector-contrib.ts#L354)

> Screen `tools-image-shapes-and-type.png` (design archive): Tools · Image · Shapes and type — Image · 6 tools

**Interaction** — Expose output mode for shapes before the drag. The label identifies the image layer, with resolution shown for pixel output. Keep the Shift+Z image text tool distinct from the page Type tool and suppress tool shortcuts while text is being entered.

**Acceptance test** — Choose Ellipse, Polygon, Line and Custom shape from the image family in turn. None may close the image. Choose Shape output, draw an ellipse and verify the resulting layer belongs to the image.

<details><summary>Visible labels and values</summary>

- Rectangle
- Ellipse
- Polygon
- Line
- Custom shape
- Image text
- Type · Shift+Z
- Choose Shape, Path or Pixels before drawing. Image Type edits text within the picture.
- Edit tools…

</details>

### 10.21 · Image · Inspect and slice

[Source · workspace-contrib.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/workspace-contrib.ts#L190)

> Screen `tools-image-inspect-and-slice.png` (design archive): Tools · Image · Inspect and slice — Image · 5 tools

**Interaction** — Color sampler leaves named readings on the image. Ruler reports image units, Count keeps numbered markers and Note belongs to the image. Put Slice with image output and expose names, bounds and a preview before any file is written.

**Acceptance test** — Create an image note and two slices. Switch to Ruler and back. Confirm the annotations and both output areas survive without changing page comments, cropping the image or exporting a file.

<details><summary>Visible labels and values</summary>

- Color sampler
- Ruler
- Count
- Note
- Image output
- Slice
- A slice defines an output region. It leaves the image crop in place.
- Edit tools…

</details>

## 11 · Shared controls

38 studies connect 130 source identifiers to reusable patterns. These include the nine shared UI input components and the exported panel-kit TSX functions. Use each specimen as a behavioral reference wherever that control appears.

[Inspector layout](#1101--inspector-layout) · [Section disclosure](#1102--section-disclosure) · [Field labels](#1103--field-labels) · [Multiline text](#1104--multiline-text) · [Dropdown selection](#1105--dropdown-selection) · [Linked collection](#1106--linked-collection) · [Checkbox states](#1107--checkbox-states) · [Switches](#1108--switches) · [Segmented choices](#1109--segmented-choices) · [Panel tabs](#1110--panel-tabs) · [Choice rows](#1111--choice-rows) · [Action buttons](#1112--action-buttons) · [Precision numbers](#1113--precision-numbers) · [Length and unit entry](#1114--length-and-unit-entry) · [Relative edits](#1115--relative-edits) · [Input errors](#1116--input-errors) · [Drag to adjust](#1117--drag-to-adjust) · [Rotation dial](#1118--rotation-dial) · [Four-sided values](#1119--four-sided-values) · [Linked slider and value](#1120--linked-slider-and-value) · [Inherited and local values](#1121--inherited-and-local-values) · [Read-only and unavailable](#1122--read-only-and-unavailable) · [Bind a property](#1123--bind-a-property) · [Find a setting](#1124--find-a-setting) · [Color value](#1125--color-value) · [Swatch reference](#1126--swatch-reference) · [Color channels](#1127--color-channels) · [Harmony wheel](#1128--harmony-wheel) · [Code and diagnostics](#1129--code-and-diagnostics) · [Large lists and trees](#1130--large-lists-and-trees) · [Structured properties](#1131--structured-properties) · [Action feedback](#1132--action-feedback) · [Refused action](#1133--refused-action) · [Destructive confirmation](#1134--destructive-confirmation) · [Anchored popover](#1135--anchored-popover) · [Menu states](#1136--menu-states) · [Command search](#1137--command-search) · [Modal decisions](#1138--modal-decisions)

### 11.01 · Inspector layout

[Source · leaves.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/leaves.tsx#L394)

> Screen `controls-inspector-layout.png` (design archive): Controls · Inspector layout — Paper fold · Frame · p. 7

**Interaction** — Set labels above related measurements with aligned units and a shared baseline. Stack a pair when either formatted value would clip. Keep section order and keyboard order stable.

**Acceptance test** — Narrow the dock from 328 to 240 px with a negative X coordinate. The minus sign, decimal places and unit stay visible. Tab still moves from X to Y to width to height.

**Components** — `LayoutSectionLeaf`, `LayoutClusterLeaf`, `Separator`

<details><summary>Visible labels and values</summary>

- Position and size
- X −3.125 mm · Y 14.5 mm
- Width 132 mm · Height 198 mm
- Lock proportions · On
- Fitting
- Image fit · Fill frame
- Text wrap · 4 mm
- Appearance · 1 effect
- Show frame
- Edit image

</details>

### 11.02 · Section disclosure

[Source · disclosure.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/disclosure.tsx#L50)

> Screen `controls-section-disclosure.png` (design archive): Controls · Section disclosure — Headline · Paragraph

**Interaction** — Expose the expanded state on the heading button. Summarize the values that matter in each closed section. Save disclosure per inspector type and keep help separate from editing.

**Acceptance test** — Collapse spacing after setting After to 12 pt. Its summary includes 12 pt. Reopen using Enter and verify the focus stays on the heading and values remain intact.

**Components** — `Disclosure`, `About`, `useDisclosure`

<details><summary>Visible labels and values</summary>

- Alignment · Left
- Indents and spacing
- Left indent 0 mm · Right indent 0 mm
- Before 0 pt · After 12 pt
- Hyphenate · Off
- Keep options · 2 lines
- About paragraph spacing · Help
- Show paragraph

</details>

### 11.03 · Field labels

[Source · labels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/labels.tsx#L38)

> Screen `controls-field-labels.png` (design archive): Controls · Field labels — Feature title · Paragraph style

**Interaction** — Use the visible label as the accessible name. For repeated controls add the group or object name to distinguish each field across open panels. Keep labels visible while a value is edited.

**Acceptance test** — Open two inspectors with Before and After fields. A screen reader identifies the correct inspector for each field. Clicking the Name label focuses only the style name input.

**Components** — `LabelledBy`, `NamedAs`, `useFieldName`, `useRowLabelId`, `LabelLeaf`, `FieldInput`, `Input`

<details><summary>Visible labels and values</summary>

- Style name
- Name · Feature title
- Based on · Heading
- Used in · 12 paragraphs
- Spacing
- Before 0 pt · After 12 pt
- Changing the name preserves the links to all 12 paragraphs.
- Cancel
- Rename style

</details>

### 11.04 · Multiline text

[Source · labels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/labels.tsx#L108)

> Screen `controls-multiline-text.png` (design archive): Controls · Multiline text — Paper fold · Alternative text

**Interaction** — Keep the full draft and its line breaks during input composition and after a failed save. Enter inserts a line break in multiline fields. Keep canvas shortcuts inactive while typing.

**Acceptance test** — Type two lines using an input method editor, fail the save and retry. Both lines survive once, the canvas selection stays put and Undo returns to the previous description.

**Components** — `FieldTextarea`, `FieldInput`

<details><summary>Visible labels and values</summary>

- Image · Paper fold
- Description
- Language · English
- Mark as decorative · Off
- Line breaks stay in the description. Use Tab to move to the next control.
- Cancel
- Save text

</details>

### 11.05 · Dropdown selection

[Source · labels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/labels.tsx#L92)

> Screen `controls-dropdown-selection.png` (design archive): Controls · Dropdown selection — Paper fold · Frame fitting

**Interaction** — Give enum values readable labels and preserve the original identifier in details. Use a native select for short lists. An unknown imported value stays visible until explicitly replaced.

**Acceptance test** — Open a file with an unrecognized fitting value, inspect the menu, then dismiss it. The imported setting remains unchanged and the first familiar option stays unselected.

**Components** — `FieldSelect`, `KitSelect`, `SelectLeaf`, `enumMemberLabel`, `humaniseIdentifier`

<details><summary>Visible labels and values</summary>

- Fitting method
- Fit · Fill proportionally
- Fit proportionally · Show the entire image
- Fill proportionally · Fill the frame and crop excess
- Actual size · Use the source dimensions
- Fit again when resized · On
- Alignment point · Center
- Restore
- Preview fit

</details>

### 11.06 · Linked collection

[Source · leaves.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/leaves.tsx#L671)

> Screen `controls-linked-collection.png` (design archive): Controls · Linked collection — Headline · 4 words

**Interaction** — Resolve collection entries by identity and show their group path when names collide. Keep the current value visible if filtering temporarily removes it from the list.

**Acceptance test** — Apply the archived Feature title, then rename it. The selected style follows its identity and the 12 paragraphs linked to the active Headings style keep their formatting.

**Components** — `CollectionSelectLeaf`, `KitSelect`

<details><summary>Visible labels and values</summary>

- Paragraph style
- Find a style or group
- Headings · 4 styles
- Feature title · Headings · 12 uses
- Feature title · Archive · 3 uses
- Section opener · Headings · 7 uses
- Applying affects this paragraph. Editing the definition affects all 12 uses.
- Edit style…
- Apply style

</details>

### 11.07 · Checkbox states

[Source · KitCheckbox.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/KitCheckbox.tsx#L40)

> Screen `controls-checkbox-states.png` (design archive): Controls · Checkbox states — 3 text frames · Paragraphs

**Interaction** — Use an indeterminate mark and announce Mixed when the values differ. The full label is a hit target. A single Space press sets a predictable value for all applicable targets.

**Acceptance test** — Focus the mixed control and press Space. All three frames enable hyphenation in a single undo step. Undo restores the original two enabled and one disabled.

**Components** — `KitCheckbox`

<details><summary>Visible labels and values</summary>

- Selected paragraphs
- Enabled · 2 frames
- Disabled · 1 frame
- Keep with next paragraph · On
- Start on a new page · Off
- Press Space on Hyphenate to enable it for all three frames.
- Show differences

</details>

### 11.08 · Switches

[Source · leaves.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/leaves.tsx#L821)

> Screen `controls-switches.png` (design archive): Controls · Switches — Proof view · This editor

**Interaction** — Use switches when a setting takes effect immediately. Announce both state and label. Keep the switch in place during the change so it can be reversed with the same pointer or keyboard action.

**Acceptance test** — Toggle frame edges from the keyboard. The canvas updates immediately, focus remains on the switch, and the publication’s undo history and output stay unchanged.

**Components** — `TogglePill`, `ToggleSwitchLeaf`

<details><summary>Visible labels and values</summary>

- Display
- Show frame edges · On
- Show hidden characters · Off
- Show baseline grid · On
- Snapping
- Snap to guides · On
- These display options leave the exported pages unchanged.
- Return to page

</details>

### 11.09 · Segmented choices

[Source · controls.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/controls.tsx#L68)

> Screen `controls-segmented-choices.png` (design archive): Controls · Segmented choices — Export range · Issue 04

**Interaction** — Keep each segment’s pressed state distinct from keyboard focus. Preserve the typed range while switching modes. Keep both active and inactive captions legible in high contrast.

**Acceptance test** — Enter the range, switch to All pages, then return to Range. Exactly three pages are selected and the range text is preserved. The active option remains recognizable in grayscale.

**Components** — `Segment`, `ToggleGroupLeaf`

<details><summary>Visible labels and values</summary>

- Which pages
- Range · Current page · All pages
- Pages · 6–7, 12
- Included · 3 of 96
- Page arrangement
- File · Book Open · Columns2
- Individual pages · Selected
- Export will include pages 6, 7 and 12 in document order.
- Review export

</details>

### 11.10 · Panel tabs

[Source · controls.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/controls.tsx#L90)

> Screen `controls-panel-tabs.png` (design archive): Controls · Panel tabs — Styles · Headline

**Interaction** — Use one keyboard entry point for the tab list. Arrow keys move among tabs, Home and End reach the boundaries, and Tab enters the active view. Preserve each view’s query and scroll offset.

**Acceptance test** — Filter Paragraph, visit Character using the keyboard and return. The filter and selection survive. The next Tab reaches the Paragraph search field, never an inactive panel.

**Components** — `Tab`, `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `Segment`

<details><summary>Visible labels and values</summary>

- Paragraph · Character · Object
- Find paragraph styles
- Feature title · 12 uses · local leading
- Standfirst · 4 uses
- Body text · 126 uses
- Local changes · 1 field
- The selected style follows the paragraph under the caret.
- New style
- Edit style…

</details>

### 11.11 · Choice rows

[Source · controls.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/controls.tsx#L109)

> Screen `controls-choice-rows.png` (design archive): Controls · Choice rows — Issue 04 · Output target

**Interaction** — Keep row selection separate from nested actions. Show a check on the chosen row and a distinct focus ring on the row being explored. Name the group for assistive technology.

**Acceptance test** — Move focus to Digital proof with Down, keeping Print selected. Press Space, then open Print settings. The chosen output stays Digital proof until explicitly changed.

**Components** — `ChoiceGroup`, `ChoiceRow`

<details><summary>Visible labels and values</summary>

- Choose one output
- Print settings · Edit…
- Arrow keys move focus. Space chooses the focused output.
- Check print

</details>

### 11.12 · Action buttons

[Source · button.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/button.tsx#L61)

> Screen `controls-action-buttons.png` (design archive): Controls · Action buttons — Pages · Spread 6–7

**Interaction** — Give every icon button a verb and an object in its tooltip and accessible name. Preserve the same graphic across menus, panel actions and toolbars. Reserve a steady hit area as labels appear.

**Acceptance test** — Focus Duplicate spread by keyboard. Its name is announced once and the tooltip describes the two-page scope. Escape dismisses the tooltip without changing the document.

**Components** — `Button`, `IconButton`, `Icon`, `Tooltip`, `TOOL_GLYPHS`, `PANEL_GLYPHS`, `UI_GLYPHS`

<details><summary>Visible labels and values</summary>

- Spread 6–7 · Features · 2 pages
- Plus · Copy · Arrow Right · Trash2 · Ellipsis
- Focused action
- Duplicate spread · 2 pages
- Insert after · p. 7
- Duplicates both pages and their frames. The new spread becomes pages 8–9.
- Cancel
- Duplicate

</details>

### 11.13 · Precision numbers

[Source · NumericField.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/NumericField.tsx#L208)

> Screen `controls-precision-numbers.png` (design archive): Controls · Precision numbers — Headline · 4 words

**Interaction** — Use the same precision and parsing for the inspector, toolbar and inline editor. Show extra digits when a fine increment would otherwise be rounded away. Keep the unit outside the editable number.

**Acceptance test** — Starting at 112 pt with a 0.5 pt step, press Alt + Up. All three views show 112.05 pt. Undo restores 112 pt without changing the leading.

**Components** — `NumericField`, `NumberInput`, `NumericScrubLeaf`

<details><summary>Visible labels and values</summary>

- Type size
- Minimum 0.1 pt · Step 0.5 pt
- Up arrow · 112.5 pt
- Shift + Up · 117 pt
- Alt + Up · 112.05 pt
- Enter commits. Escape restores 112 pt. Shift and Alt modify the arrow step.
- Return to text

</details>

### 11.14 · Length and unit entry

[Source · LengthInput.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/LengthInput.tsx#L66)

> Screen `controls-length-and-unit-entry.png` (design archive): Controls · Length and unit entry — Paper fold · Frame width

**Interaction** — Accept units inside expressions and use full precision until display. Changing a ruler preference reformats geometry, preserving its stored size. Support local decimal separators and pica notation.

**Acceptance test** — Enter 1 in + 12 mm in a millimeter field. Switch the ruler to points and back. The width still reads 37.4 mm. In a point field, 6p3 resolves to 75 pt.

**Components** — `LengthInput`, `LengthLeaf`, `parseNumericExpression`, `convertLength`, `useDocumentUnit`

<details><summary>Visible labels and values</summary>

- Document measurements
- Ruler units · Millimeters
- Width · 1 in + 12 mm
- The new width is 37.4 mm.
- Previous width · 36 mm
- Difference · +1.4 mm
- A bare number uses millimeters. Type size and stroke weight stay in points.
- Cancel
- Use 37.4 mm

</details>

### 11.15 · Relative edits

[Source · NumericField.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/NumericField.tsx#L208)

> Screen `controls-relative-edits.png` (design archive): Controls · Relative edits — 3 paths · Stroke weight

**Interaction** — Show Mixed explicitly and preview relative edits per target. Typing an absolute number replaces only this attribute on each applicable object. Refuse the edit when any result is invalid.

**Acceptance test** — Apply +=0.25 pt to the three weights shown. Verify 0.75, 1.25 and 1.75 pt, with all stroke colors intact. One Undo restores all three weights.

**Components** — `NumericField`, `applyRelative`, `useObjectProperty`

<details><summary>Visible labels and values</summary>

- Current weight · Mixed
- Adjustment · +=0.25 pt
- Each path changes by 0.25 pt
- Path / Before / After · Fold / 0.50 pt / 0.75 pt · Edge / 1.00 pt / 1.25 pt · Trim / 1.50 pt / 1.75 pt
- A relative edit keeps the differences between the three paths.
- Undo steps · 1
- Cancel
- Adjust 3 paths

</details>

### 11.16 · Input errors

[Source · NumericField.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/NumericField.tsx#L208)

> Screen `controls-input-errors.png` (design archive): Controls · Input errors — Paper fold · Opacity

**Interaction** — Show the error beside the field and associate it with the input. Preserve the draft for correction. Failed validation keeps the artwork at its last valid state and creates no history entry.

**Acceptance test** — Submit 80 / 0, listen for a single error announcement and press Escape. The value returns to 80%, the surrounding popover stays open and Undo is unchanged.

**Components** — `NumericField`, `numericErrorText`, `parseNumericExpression`, `decimalSeparator`

<details><summary>Visible labels and values</summary>

- Opacity
- Cannot divide by zero. Enter a value from 0% to 100%.
- Last valid value · 80%
- Applied on page · 80%
- Correct the expression or press Escape to restore the previous value.
- Restore 80%

</details>

### 11.17 · Drag to adjust

[Source · ScrubField.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/ScrubField.tsx#L50)

> Screen `controls-drag-to-adjust.png` (design archive): Controls · Drag to adjust — Headline · Local leading

**Interaction** — Give the label a horizontal scrub cursor and preserve ordinary text selection in the value. Hold pointer capture, defer column reflow during a drag and return the prior cursor on cancel.

**Acceptance test** — Start at 112 pt, drag to 106 pt, leave the panel and press Escape. The page and field return to 112 pt with no undo entry. A completed drag creates one entry.

**Components** — `ScrubField`, `NumericField`, `useScrubGesture`, `GestureEscapeProvider`, `useGestureEscape`, `holdCursor`, `writeCursor`

<details><summary>Visible labels and values</summary>

- Leading
- Start 112 pt · Preview 106 pt
- Change · −6 pt
- Shift drag · Fine
- Alt drag · Coarse
- Release to keep 106 pt. Escape returns to 112 pt without leaving the frame.
- Cancel
- Keep 106 pt

</details>

### 11.18 · Rotation dial

[Source · SmartDialMicro.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/SmartDialMicro.tsx#L76)

> Screen `controls-rotation-dial.png` (design archive): Controls · Rotation dial — Paper fold · Image content

**Interaction** — Make the numeric field a complete keyboard alternative to the dial. Keep the signed value, arc and live preview synchronized. Ignore wheel changes when the user is scrolling past an unfocused dial.

**Acceptance test** — Type −7.25° and confirm. Scroll past the unfocused control. The image angle remains −7.25° and the frame’s angle and dimensions are unchanged.

**Components** — `SmartDialMicro`, `NumericField`

<details><summary>Visible labels and values</summary>

- Rotation about center
- Angle · +12.5°
- Start 0° · Delta +12.5°
- Pivot · Center
- Drag vertically for angle changes. Click the value to enter an exact angle. The frame stays still.
- Reset angle

</details>

### 11.19 · Four-sided values

[Source · BoundsInput.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/BoundsInput.tsx#L51)

> Screen `controls-four-sided-values.png` (design archive): Controls · Four-sided values — Paper fold · Crop insets

**Interaction** — Label the four physical edges in every arrangement. At narrow widths switch the four-across row to two rows without reordering the wire values. Make linking deliberate and reversible.

**Acceptance test** — Enter 2, 3, 4 and 5 mm for top, left, bottom and right. Narrow the dock and switch writing direction. Each value still belongs to the correct physical edge.

**Components** — `BoundsInput`, `BoundsLeaf`, `LayoutClusterLeaf`

<details><summary>Visible labels and values</summary>

- Crop from each edge
- Top 2 mm · Left 3 mm
- Bottom 4 mm · Right 5 mm
- Link all four sides · Off
- These insets trim the visible image inside the frame. The source stays intact.
- Reset crop

</details>

### 11.20 · Linked slider and value

[Source · slider.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/slider.tsx#L25)

> Screen `controls-linked-slider-and-value.png` (design archive): Controls · Linked slider and value — Paper fold · Shadow

**Interaction** — Pair the slider with direct numerical entry. Give both the specific property name and units. Update both from a single draft and commit a drag as one action.

**Acceptance test** — Set 42% by typing, then drag to 68%. Undo once and verify the thumb, number and shadow all return to 42%, with image opacity unchanged.

**Components** — `Slider`, `NumericField`

<details><summary>Visible labels and values</summary>

- Shadow opacity
- Opacity · 42%
- Exact value · 42%
- Minimum 0% · Maximum 100%
- Live preview · On
- Both controls adjust the same shadow. The image opacity remains at 100%.
- Reset opacity

</details>

### 11.21 · Inherited and local values

[Source · property-field.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/property-field.tsx#L653)

> Screen `controls-inherited-and-local-values.png` (design archive): Controls · Inherited and local values — Headline · Feature title

**Interaction** — Show the resolved value and source together. A local reset removes the override instead of writing a copy of the old style value. Preview shared edits with affected counts before commitment.

**Acceptance test** — Reset local leading from 106 pt to the 112 pt style, then change style leading to 114 pt. This headline follows it. Undo twice to recover its original 106 pt override.

**Components** — `PropertyField`, `ObjectFieldFrame`, `Badges`, `useObjectField`

<details><summary>Visible labels and values</summary>

- Feature title · 12 uses across 8 pages
- Text values
- Font family · Newsreader
- Size from style · 112 pt
- Resetting removes this one override. Later style changes will reach this headline.
- Edit style…
- Reset leading

</details>

### 11.22 · Read-only and unavailable

[Source · leaves.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/leaves.tsx#L950)

> Screen `controls-read-only-and-unavailable.png` (design archive): Controls · Read-only and unavailable — Paper fold · Linked image

**Interaction** — Set derived facts as selectable text. Distinguish an unavailable fact from mixed values and from a locked edit. Only show a route to the master when the current editor permits it.

**Acceptance test** — Open the same image in a restricted embed. Resolution remains readable and the lock reason persists. No shortcut, context menu or button opens master editing.

**Components** — `ReadoutLeaf`, `LabelLeaf`, `PropertyField`, `ObjectPropertyField`, `ObjectPropertyFrame`

<details><summary>Visible labels and values</summary>

- Source facts
- Image size · 2400 × 3600 px
- Effective resolution · 300 ppi
- Color profile · Unassigned
- Placement
- Frame position locked · Inherited from Master A
- Source facts update when the image changes. Select the master to edit its position.
- Open source
- Show master

</details>

### 11.23 · Bind a property

[Source · bind-popover.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/bind-popover.tsx#L145)

> Screen `controls-bind-a-property.png` (design archive): Controls · Bind a property — Price caption · p. 7

**Interaction** — Preview the chosen field, rule, map or expression using the same sample record. Explain incompatible types at the target. For a missing data provider, retain the readable value and give a clear reason.

**Acceptance test** — Switch from Field to Rules and back on SKU 0042. The preview stays on that SKU. Bind, select 0083 and confirm the caption reads €5.00 without editing the source.

**Components** — `BindPopover`, `FieldMenu`, `ObjectFieldFrame`, `BindNoticeDialog`, `useBindToData`

<details><summary>Visible labels and values</summary>

- Field · Rules · Map · Expression
- Find a field in Papers
- Unit price · Decimal · EUR
- Current record · 0042 · Ivory
- Formatted preview
- SKU / Value / Result · 0042 / 4.50 / €4.50 · 0083 / 5.00 / €5.00
- Target · Price caption
- This mapping applies to all 24 records in the saved query.
- Cancel
- Bind price

</details>

### 11.24 · Find a setting

[Source · property-search.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/property-search.tsx#L43)

> Screen `controls-find-a-setting.png` (design archive): Controls · Find a setting — Properties · Headline

**Interaction** — Search localized labels, synonyms and technical paths. Expand matching sections temporarily. Cancel obsolete searches on scope changes and restore prior disclosure when the query clears.

**Acceptance test** — Type rapidly, then switch from text to a picture before the delayed query finishes. Character results never appear under the picture. Clearing the query restores its prior sections.

**Components** — `PropertySearchProvider`, `usePropertySearchQuery`, `matchesQuery`, `pathWords`, `useDebouncedValue`, `createDebouncer`

<details><summary>Visible labels and values</summary>

- Search · leading
- 2 matching controls
- Leading · 106 pt · Character · Local override
- Auto leading · 120% · Paragraph · Spacing
- Show in panel · Character
- Escape clears the query and restores the previous section layout.
- Clear
- Focus field

</details>

### 11.25 · Color value

[Source · color-input.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/color-input.tsx#L61)

> Screen `controls-color-value.png` (design archive): Controls · Color value — Review · Comment marker

**Interaction** — Keep the compact chip and expanded picker synchronized through one RGB value. Name the color and give a text alternative. Fall back to the browser’s native picker when the host supplies none.

**Acceptance test** — Enter #2952DF and reopen in a host without the custom picker. The marker still uses RGB 41, 82, 223. The publication’s swatch list remains unchanged.

**Components** — `ColorInput`, `setHostColorPicker`

<details><summary>Visible labels and values</summary>

- Marker color
- #2952DF · #DF4823 · #F4B642 · #6D943D · #0996A3 · #7D50BF · #232830 · #F9FAFB
- Red 41 · Green 82
- Blue · 223
- This marker appears in the editor. It is separate from the publication’s ink swatches.
- Cancel
- Use color

</details>

### 11.26 · Swatch reference

[Source · ColorPicker.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/ColorPicker.tsx#L43)

> Screen `controls-swatch-reference.png` (design archive): Controls · Swatch reference — Headline · Text fill

**Interaction** — A check marks Fill as the active property while the focus ring identifies Stroke. Keep None, Paper and Registration distinct by name and symbol. Preserve the ink type, identity and tint.

**Acceptance test** — Choose an existing spot swatch, then rename it. The headline follows the renamed swatch with the same tint and spot identity. The stroke remains unchanged.

**Components** — `ColorPicker`, `ColorSwatchLeaf`, `Segment`

<details><summary>Visible labels and values</summary>

- Find a document swatch
- #18191E · #FCF7EF · #D9441A · #DC7835 · #9A482E · #1D4BD8 · #547A8C · #494D58
- Black · Process · K 100%
- Registration · All plates
- None · No fill
- Tint · 100%
- Selecting changes the text fill. Editing a swatch updates every linked use.
- Edit swatch…
- Use swatch

</details>

### 11.27 · Color channels

[Source · ColorMixer.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/color/ColorMixer.tsx#L96)

> Screen `controls-color-channels.png` (design archive): Controls · Color channels — Vermilion · Process swatch

**Interaction** — Keep authored channels and tint separate from display RGB. Show preview availability and gamut status from the document’s color engine. Reject late preview results for a prior channel value.

**Acceptance test** — Change magenta twice while the first preview is delayed. Only the newest preview appears. Reopen after saving and check the four authored percentages and tint.

**Components** — `ColorMixer`, `useColorCompute`, `valueToSwatchSpec`

<details><summary>Visible labels and values</summary>

- CMYK · RGB · Lab · HSB
- Ink percentages
- Cyan 0% · Magenta 78%
- Yellow 90% · Black 2%
- Tint · 100%
- Total ink · 170%
- Working space · PSO Coated v3
- Preview calculated with the document’s CMYK profile.
- Cancel
- Save swatch

</details>

### 11.28 · Harmony wheel

[Source · ColorWheel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/color/ColorWheel.tsx#L118)

> Screen `controls-harmony-wheel.png` (design archive): Controls · Harmony wheel — Fieldwork · Palette draft

**Interaction** — Make each handle reachable through its named color field. Keep hue and saturation synchronized as a value is typed. Show the proposed palette count before adding any document colors.

**Acceptance test** — Set the base to #D9441A. Verify the opposite hue and both RGB values, then add the pair. One Undo removes only the two new swatches.

**Components** — `ColorWheel`, `rgbToHsb`, `hsbToRgb`

<details><summary>Visible labels and values</summary>

- Harmony · Complementary
- Base color · #D9441A
- Opposite · #1AAFD9
- New swatches · 2 RGB colors
- The wheel previews screen colors. Check print appearance in the profile-aware mixer.
- Open mixer
- Add 2 colors

</details>

### 11.29 · Code and diagnostics

[Source · CodeEditor.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/code/CodeEditor.tsx#L106)

> Screen `controls-code-and-diagnostics.png` (design archive): Controls · Code and diagnostics — Fold guide · HTML draft

**Interaction** — Keep the text editor, line numbers and highlighting synchronized through scroll and zoom. Surface diagnostics as named, focusable actions. Read-only source may still be selected and copied.

**Acceptance test** — Activate the diagnostic on line 2 at 200% zoom. Focus lands on the incorrect closing tag. In read-only mode the same location is reachable without allowing edits.

**Components** — `CodeEditor`, `highlight`, `escapeHtml`, `tokenizeJs`

<details><summary>Visible labels and values</summary>

- HTML · CSS · Preview
- Line 2 closes h3. The opening heading is h2.
- Go to line 2 · 1 error
- Saved rendering · p. 7
- The draft stays separate from the published frame until saved.
- Revert draft
- Go to error

</details>

### 11.30 · Large lists and trees

[Source · leaves.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/leaves.tsx#L1241)

> Screen `controls-large-lists-and-trees.png` (design archive): Controls · Large lists and trees — Structure · Issue 04

**Interaction** — Keep parentage in the accessible name and support keyboard expansion. Retain the selected node across page loads and filtering. Show malformed or orphaned nodes in an explicit recoverable group.

**Acceptance test** — Navigate past row 500, select a nested figure and collapse its parent. Focus returns to the parent. Expanding restores access to the same figure without duplicate rows.

**Components** — `ListLeaf`, `SchemaPanelRenderer`, `buildSchemaTreeRows`, `visibleSchemaTreeRows`, `flatSchemaTreeRows`

<details><summary>Visible labels and values</summary>

- Find a node or page
- Publication · 96 pages
- Features · 18 nodes
- The shape of paper · Article · pp. 6–7
- Headline · 4 words
- Paper fold · p. 7
- Body text · 9 paragraphs
- Rows visible · 500 of 632
- Reveal
- Load next 132

</details>

### 11.31 · Structured properties

[Source · property-field.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/catalog/property-field.tsx#L653)

> Screen `controls-structured-properties.png` (design archive): Controls · Structured properties — Drop shadow · Paper fold

**Interaction** — Keep repeated values attached to stable item identities. Edit only the addressed member of a structured value. Show mixed states per member and preserve unknown imported members when moving items.

**Acceptance test** — Move Drop shadow below Inner glow and adjust its horizontal offset. The vertical offset, glow visibility and unrecognized imported effect data remain intact.

**Components** — `PropertyField`, `PropertyFieldLeaf`, `ObjectPropertyFrame`, `SchemaPropertyRow`

<details><summary>Visible labels and values</summary>

- Effect stack
- 1 · Drop shadow · Visible · Multiply
- 2 · Inner glow · Hidden
- Plus · Arrow Up · Arrow Down · Trash2
- Shadow offset
- Horizontal 2 mm · Vertical 3 mm
- Blur radius · 4 mm
- Blend mode · Multiply
- Reset offset
- Add effect

</details>

### 11.32 · Action feedback

[Source · feedback.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/feedback.tsx#L55)

> Screen `controls-action-feedback.png` (design archive): Controls · Action feedback — Export proof · Pages 6–7

**Interaction** — Use a polite status announcement for completed actions. Associate progress and results with the exact source revision and destination. Keep the final state readable while focus remains on the original control.

**Acceptance test** — Export two pages from revision 18. Verify one completion announcement, then edit the page. The saved proof remains labeled revision 18 and never reports the later revision as exported.

**Components** — `StatusLine`, `statusLineStyle`, `useActionFeedback`

<details><summary>Visible labels and values</summary>

- Proof generation
- Source · Issue 04 · rev. 18
- Pages rendered · 2 of 2
- Saved Fieldwork-proof.pdf with pages 6 and 7.
- Destination · Downloads
- Export details · 1 note
- Editing the document leaves this revision of the proof unchanged.
- Open proof

</details>

### 11.33 · Refused action

[Source · feedback.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/feedback.tsx#L78)

> Screen `controls-refused-action.png` (design archive): Controls · Refused action — Paper fold · Artwork layer

**Interaction** — Name what failed, what stayed unchanged and where recovery is possible. Keep technical information in Details. Attribute asynchronous failures only to the originating editor and action.

**Acceptance test** — Attempt to move a frame on a locked layer with two editors open. Only that editor reports the failure. Reveal the layer, unlock it and retry once. The warning clears.

**Components** — `Refusal`, `useActionFeedback`, `refusalText`, `humanize`

<details><summary>Visible labels and values</summary>

- Paper fold · Image frame · p. 7
- The Artwork layer is locked. The frame stayed in place.
- Blocked action · Move frame
- Layer · Artwork
- Technical details · 1 message
- Unlock the layer in Layers, then retry with the same selection.
- Dismiss
- Show layer

</details>

### 11.34 · Destructive confirmation

[Source · confirm.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/platform/shared/panel-kit/src/confirm.tsx#L86)

> Screen `controls-destructive-confirmation.png` (design archive): Controls · Destructive confirmation — Custom show · Studio visit

**Interaction** — Replace a timed second click with explicit, stable confirmation for irreversible actions. Name the target, explain surviving content and start focus on the safe choice. Cancel when the target changes.

**Acceptance test** — Open confirmation and wait past four seconds. Cancel with Escape and verify the show remains. Changing the selected show never transfers a pending confirmation to the new target.

**Components** — `ConfirmButton`, `useConfirm`

<details><summary>Visible labels and values</summary>

- Delete this show?
- Studio visit · 4 visits · 3 distinct slides
- Deleting the show removes its playback order. This action cannot be undone.
- Slides kept · 12 of 12
- Other shows kept · 1
- Cancel keeps the show and returns focus to its name.
- Cancel
- Delete show

</details>

### 11.35 · Anchored popover

[Source · popover.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/popover.tsx#L29)

> Screen `controls-anchored-popover.png` (design archive): Controls · Anchored popover — Headline · Local leading

**Interaction** — Anchor the popover to its invoking field and flip it inward near a viewport edge. Keep focus in the correct editor. Close only the uppermost transient surface and discard a preview on cancellation.

**Acceptance test** — Open the popover near the bottom edge in an embedded editor. Escape restores 106 pt and returns focus to the field. An unrelated open popover in the neighboring editor remains visible.

**Components** — `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverAnchor`

<details><summary>Visible labels and values</summary>

- Leading · 106 pt · local
- Compare with Feature title
- Style 112 pt · Local 106 pt
- Difference · −6 pt
- Preview style value · On
- Reset affects only the selected headline. The other 11 uses stay unchanged.
- Cancel
- Reset leading

</details>

### 11.36 · Menu states

[Source · dropdown-menu.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/dropdown-menu.tsx#L32)

> Screen `controls-menu-states.png` (design archive): Controls · Menu states — Pages · View options

**Interaction** — Differentiate one-of-many options, independent checkmarks and commands. Align shortcuts at the trailing edge with the active foreground. Support type-ahead and return to the parent item after closing a submenu.

**Acceptance test** — Open Thumbnail size with the keyboard, choose Large, then toggle page labels. The thumbnail view remains selected and its shortcut column stays legible in dark mode.

**Components** — `DropdownMenu`, `DropdownMenuItem`, `DropdownMenuCheckboxItem`, `DropdownMenuRadioGroup`, `DropdownMenuRadioItem`, `DropdownMenuSub`, `DropdownMenuShortcut`

<details><summary>Visible labels and values</summary>

- Page display
- Thumbnails · Selected
- List
- Show page labels · On
- Show master markers · Off
- Thumbnail size · Medium
- Page actions
- Go to page…
- Done

</details>

### 11.37 · Command search

[Source · command.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/command.tsx#L30)

> Screen `controls-command-search.png` (design archive): Controls · Command search — Direct Layout · Headline

**Interaction** — Rank viable results for the current scope and state the consequence for mutating actions. Show a clear search reset when there are no matches. Exclude commands unavailable to the embedding host.

**Acceptance test** — Search for leading in the full editor and in a restricted embed. Activating the first result focuses the field without changing its value. No result exposes a forbidden style editor.

**Components** — `Command`, `CommandDialog`, `CommandInput`, `CommandList`, `CommandGroup`, `CommandItem`, `CommandEmpty`, `CommandShortcut`, `CommandSeparator`, `PropertySearchProvider`

<details><summary>Visible labels and values</summary>

- Find · leading
- Matching settings
- Leading · 106 pt · Character · selected text
- Auto leading · Paragraph · spacing
- Actions
- Reset local leading · This headline · restore 112 pt
- Arrow keys browse. Enter opens the focused result. Escape returns to the selection.
- Cancel
- Open setting

</details>

### 11.38 · Modal decisions

[Source · dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/ui/dialog.tsx#L35)

> Screen `controls-modal-decisions.png` (design archive): Controls · Modal decisions — Feature title · 12 uses on 8 pages

**Interaction** — Show scope and consequences above the primary action. Keep focus in the modal until resolved and restore it to the invoker. An inner preview handles Escape before the parent dialog.

**Acceptance test** — Open the local-change review, press Escape once and verify the parent dialog remains. A second Escape cancels the shared edit and restores focus without an undo entry.

**Components** — `Dialog`, `ModalDialog`, `ModalDialogTitle`

<details><summary>Visible labels and values</summary>

- Update the shared style?
- Current 112 pt · Proposed 106 pt
- Paragraphs affected · 12
- Pages affected · 8
- Two paragraphs have local leading and will keep their own values.
- Review local changes · 2 uses
- Cancel preserves the headline’s local value and the current shared style.
- Cancel
- Update style

</details>

## 12 · Settings and stored choices

Start with search, recently changed preferences and scope. Separate personal preferences, current workspace, active document, temporary rendering state and host restrictions. The configuration appendix maps every entry in the source inventory.

[Settings directory](#1201--settings-directory) · [Search settings](#1202--search-settings) · [Changed preferences](#1203--changed-preferences) · [Interface appearance](#1204--interface-appearance) · [Density and contrast](#1205--density-and-contrast) · [Workspace behavior](#1206--workspace-behavior) · [Reset workspace](#1207--reset-workspace) · [Interface language](#1208--interface-language) · [Keyboard navigation](#1209--keyboard-navigation) · [Shortcut lookup](#1210--shortcut-lookup) · [Hints and learning](#1211--hints-and-learning) · [Tool options](#1212--tool-options) · [Units and measurement](#1213--units-and-measurement) · [Numeric entry](#1214--numeric-entry) · [View scale](#1215--view-scale) · [Display calibration](#1216--display-calibration) · [Grid spacing](#1217--grid-spacing) · [Smart guides](#1218--smart-guides) · [Snapping](#1219--snapping) · [Pixel preview](#1220--pixel-preview) · [Editing aids](#1221--editing-aids) · [Text and production aids](#1222--text-and-production-aids) · [Page display and proof](#1223--page-display-and-proof) · [Inspect overlays](#1224--inspect-overlays) · [Publication settings](#1225--publication-settings) · [Proof settings](#1226--proof-settings) · [Undo history](#1227--undo-history) · [Shorten history now](#1228--shorten-history-now) · [Models and processing](#1229--models-and-processing) · [Stored choices](#1230--stored-choices) · [Embedded editor settings](#1231--embedded-editor-settings) · [Collaboration](#1232--collaboration)

### 12.01 · Settings directory

[Source · cockpit-menus.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/cockpit-menus.ts#L169-L186)

> Screen `settings-settings-directory.png` (design archive): Settings · Settings directory — Direct Layout · This browser

**Interaction** — Use Edit → Settings and command search as entrances to the same window. Keep search and actions visible. On small screens the navigation becomes a category chooser. Escape and an outside click both revert pending preference previews.

**Acceptance test** — At 200% zoom in German, use only the keyboard to open Appearance, preview a change and leave with Escape. Check focus returns to the command that opened Settings and the prior appearance returns.

<details><summary>Visible labels and values</summary>

- Find settings, tools or document options
- Changed from defaults · 4
- Editor
- Appearance and language · Light
- Workspace and tools · Automatic
- Keyboard and learning · macOS
- Units and measurement · mm
- Guides, grid and snapping · 4 px
- History and storage · 10,000 steps
- Models and collaboration · This device
- In this document · Issue 04 · 96 pages
- Revert changes
- Done

</details>

### 12.02 · Search settings

[Source · Header.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/Header.tsx#L327-L335)

> Screen `settings-search-settings.png` (design archive): Settings · Search settings — 3 matches · Editor and document

**Interaction** — Rank exact control names alongside familiar aliases. Display the current value and owner in each result. A deep link reveals and focuses the actual control. Clear search restores the previous section and scroll offset.

**Acceptance test** — Find theme, choose Theme fonts and return. Clear the query and confirm the previous Settings section and position are restored. Searching for bleed must lead to Document setup.

<details><summary>Visible labels and values</summary>

- Search · theme
- Editor
- Interface appearance · Appearance → Light · This browser
- In this document
- Document theme · Issue 04 → Fieldwork · 6 linked tints
- Theme fonts · Issue 04 → Headings · Newsreader
- Document results open the relevant panel. Changes there belong to Issue 04.
- Clear search
- Open setting

</details>

### 12.03 · Changed preferences

[Source · settings-inventory.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/scripts/settings-inventory.json)

> Screen `settings-changed-preferences.png` (design archive): Settings · Changed preferences — 4 changes · This browser

**Interaction** — Offer a named, keyboard-accessible reset on each changed row. Keep restored rows in place until the user finishes so focus stays stable. Scope section resets to the named group. Explicit file operations have their own confirmation.

**Acceptance test** — Restore only Appearance and choose Done. Reopen Changed preferences. Verify only geometry and modifier hints remain, and the publication has no new undo step.

<details><summary>Visible labels and values</summary>

- Changed · All settings
- Appearance
- Interface appearance · Light · Default · Dark
- Interface text · 15 px · Default · 13 px
- Restore this section · 2 settings
- Editing
- Geometry · Millimeters · Default · Points
- Modifier hints · Always · Default · First five uses
- Changes preview immediately. Revert restores the values from when Settings opened.
- Revert changes
- Done

</details>

### 12.04 · Interface appearance

[Source · theme-context.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/theme-context.tsx#L32-L52)

> Screen `settings-interface-appearance.png` (design archive): Settings · Interface appearance — This browser · Preview

**Interaction** — Always show the effective light or dark choice alongside System. Preview controls on the real editor, including menus, floating panels and focus indicators. The optional header switch updates this same preference.

**Acceptance test** — Select System, change the operating system appearance while Settings is open and verify the preview and header follow immediately. Compare a PDF export before and after the switch.

<details><summary>Visible labels and values</summary>

- Light · Dark · System
- Live sample
- Headline · 4 words
- Size 112 pt · Leading 106 pt
- Page · Paper white
- Pin appearance in the header · Off
- Text size and contrast · 15 px
- Only the interface changes. Page colors and the document theme stay fixed.
- Revert changes
- Done

</details>

### 12.05 · Density and contrast

[Source · theme.css](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/styles/theme.css#L196-L237)

> Screen `settings-density-and-contrast.png` (design archive): Settings · Density and contrast — This browser · Standard spacing

**Interaction** — Rename the former Professional density to Standard while retaining existing choices. The preview demonstrates selection, keyboard focus and unavailable actions on both themes. Scale minimum row height to fit larger labels.

**Acceptance test** — Set Compact, 15 px text and High contrast, then focus every sample field in a 280 px dock at 200% browser zoom in German. Check no label clips and the document still reports 61% zoom.

<details><summary>Visible labels and values</summary>

- Standard · Compact · Comfortable
- Interface text · 15 px · Larger
- Contrast · System · High now
- Inspector preview
- Feature title · Selected
- Left indent 0 mm · Space after 12 pt
- Linked style · Read only
- Restore this section · 2 changes
- Text and row heights grow together. Document zoom stays at 61%.
- Revert changes
- Done

</details>

### 12.06 · Workspace behavior

[Source · workspace-class.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/workspace-class.ts#L20-L72)

> Screen `settings-workspace-behavior.png` (design archive): Settings · Workspace behavior — Direct Layout · 1,280 px window

**Interaction** — Compute the preview from the available editor width. Explain which panels will become drawers. Preserve the chosen widths by workspace, and keep a route back to Automatic in Window even when a fixed workspace is crowded.

**Acceptance test** — Resize from a wide view to 1,280 px, then to 900 px and back. Verify the left rail, right drawer and restored dock widths follow the preview while page 7 stays selected.

<details><summary>Visible labels and values</summary>

- Window layout · Automatic
- At this width
- Pages and Layers · Open from the left rail
- Styles and Paragraph · Stay docked on the right
- Swatches · Right dock
- Saved dock widths
- Left dock 232 px · Right dock 300 px
- Layout recovery · Direct Layout
- Keep panels docked preserves both widths. Automatic returns space to the page.
- Revert changes
- Done

</details>

### 12.07 · Reset workspace

[Source · cockpit-persistence.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/cockpit-persistence.ts#L20-L49)

> Screen `settings-reset-workspace.png` (design archive): Settings · Reset workspace — Direct Layout only

**Interaction** — Before resetting, list exactly which settings belong to Direct Layout and which are shared. Offer an immediate Undo for rearrangement. Focus workspace temporarily hides panels and writes no layout preference.

**Acceptance test** — Customize Direct Layout and Data, reset only Direct Layout and verify Data keeps its tabs. Undo the reset and confirm the original groups, widths, page selection and zoom all return.

<details><summary>Visible labels and values</summary>

- Workspace · Direct Layout
- Restore defaults for
- Panel groups and order · On
- Dock widths and open tabs · On
- Expanded inspector sections · Off
- Last tool in each group · Off
- Keep unchanged
- Other workspaces · All
- Document history · 427 steps
- Resetting this layout leaves your files, saved actions and installed models untouched.
- Cancel
- Reset Direct Layout

</details>

### 12.08 · Interface language

[Source · locale.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app/locale.ts#L20-L69)

> Screen `settings-interface-language.png` (design archive): Settings · Interface language — This browser · Language selection

**Interaction** — Identify the source of the effective language when a host or launch link overrides the saved preference. If a change requires the next launch, say so without reloading the document. Text language remains a separate typography control.

**Acceptance test** — Open an English launch link in a German browser. Choose Deutsch, leave an edit unsaved and confirm the editor stays open. Reopen normally and verify German labels and unchanged paragraph language.

<details><summary>Visible labels and values</summary>

- System · English · Deutsch
- English · Chosen by the launch link
- Browser preference · Deutsch
- Saved preference · System
- Document language
- Headline · English (UK) · Character → Language
- Hyphenation · Paragraph
- This link opens in English. A normal launch follows your saved choice.
- Revert changes
- Done

</details>

### 12.09 · Keyboard navigation

[Source · tab-hides-panels.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/focus/tab-hides-panels.ts#L20-L32)

> Screen `settings-keyboard-navigation.png` (design archive): Settings · Keyboard navigation — This browser · macOS

**Interaction** — Keep focus traversal as the default. Limit the optional hide action to a canvas entered by pointer. Tab still moves focus in forms, and Shift + Tab reverses focus when the canvas was reached by keyboard.

**Acceptance test** — Enable Hide tools and panels. Click the canvas and press Tab, then restore the interface. Enter the canvas by keyboard and press Tab again. Verify focus leaves the canvas.

<details><summary>Visible labels and values</summary>

- Tab after clicking the canvas
- Move focus · Default · Continue through the interface
- Hide tools and panels · Shift + Tab hides panels only
- Keyboard access
- Toggle interface · ⌘ \
- Find a command · ⌘ K
- Keyboard shortcuts · Look up…
- When you reach the canvas by keyboard, Tab continues to the next control.
- Revert changes
- Done

</details>

### 12.10 · Shortcut lookup

[Source · keyboard-shortcuts-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/keyboard-shortcuts-panel.tsx#L129-L224)

> Screen `settings-shortcut-lookup.png` (design archive): Settings · Shortcut lookup — Direct Layout · Canvas focus

**Interaction** — Search the live shortcut registry, including module bindings. Explain differences between contexts and use the platform’s key names. A first Escape stops key capture. A second closes lookup and returns to the original selection.

**Acceptance test** — Capture ⌘ U while Smart guides are on. Confirm the lookup names Smart guides and leaves them on. Escape twice and verify focus and the selected headline return.

<details><summary>Visible labels and values</summary>

- Here · All contexts
- Find an action or tool
- Press keys · ⌘ U
- Current binding
- Smart guides · View → Guides and grid · Canvas
- Current value · On
- Source · Paged
- Other contexts · Show matches
- While this field listens, pressing a shortcut looks it up without running it.
- Close
- Show in menu

</details>

### 12.11 · Hints and learning

[Source · modifier-hints.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/overlays/modifier-hints.tsx#L54-L62)

> Screen `settings-hints-and-learning.png` (design archive): Settings · Hints and learning — This browser · Polygon tool

**Interaction** — Make the active hint a route to the relevant shortcut group. Reset the current tool’s count separately from all tools. Offer the demo guide controls only in a demo session.

**Acceptance test** — Use Polygon five times and Rectangle once. Verify Polygon hints recede independently, then reset only Polygon and check Rectangle retains its count.

<details><summary>Visible labels and values</summary>

- Modifier hints · First five uses
- Polygon · 3 of 5 uses
- During a drag
- Shift · Constrain · Keep the bounds square
- Option · From center · Draw outward from the first point
- Show tips again · Polygon
- Look up shortcuts · Active tool
- Demo guide · Left corner
- Hints fade independently for each tool. Always and Never override the count.
- Revert changes
- Done

</details>

### 12.12 · Tool options

[Source · polygon-tool.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/handlers/polygon-tool.ts#L35-L124)

> Screen `settings-tool-options.png` (design archive): Settings · Tool options — Polygon · Next shape · This session

**Interaction** — Expose one set of tool options through Settings, the contextual toolbar and the tool’s double-click popover. Identify shared tools by name. Reset returns Polygon and Polygon frame to six sides with the star option off.

**Acceptance test** — Select an existing hexagon. Set eight sides and a 50% star inset, draw a polygon frame and verify the frame uses those options while the original hexagon stays unchanged.

<details><summary>Visible labels and values</summary>

- Tool · Polygon
- Shape
- Sides · 8
- Star · On
- Star inset · 50%
- Allowed inset · 0–99%
- Also uses these options
- Polygon frame · Shares the next shape settings
- Existing objects stay unchanged. Choose an object on the page to edit its shape.
- Reset this tool
- Done

</details>

### 12.13 · Units and measurement

[Source · document-unit.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/document-unit.ts#L20-L74)

> Screen `settings-units-and-measurement.png` (design archive): Settings · Units and measurement — This browser · All publications

**Interaction** — Offer pt, pc, in, mm, cm and px with localized names. The Units link in Document setup opens this browser preference. Accept explicit units in expressions even when they differ from the display unit.

**Acceptance test** — Switch from millimeters to inches, open another publication, then return to the first. Verify both use inches, A4 still measures 210 × 297 mm and a 112 pt headline remains 112 pt.

<details><summary>Visible labels and values</summary>

- Geometry · Millimeters · mm
- Width 210 mm · Height 297 mm
- Conversion
- 25.4 mm · 1 in · 72 pt
- Paged pixels · 1 px = 1 pt
- Keep in points
- Type sizes · 112 pt
- Stroke weights · 0.5 pt
- Numeric entry · Regional format
- Only the displayed measurements change. Stored page and frame sizes stay fixed.
- Revert changes
- Done

</details>

### 12.14 · Numeric entry

[Source · NumericField.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/NumericField.tsx#L417-L441)

> Screen `settings-numeric-entry.png` (design archive): Settings · Numeric entry — Practice field · German (Austria)

**Interaction** — Format editable numbers without grouping. Until the user types, step from the original measurement. Offer the two interpretations of ambiguous pasted text. During a drag, modifier changes adjust only future movement.

**Acceptance test** — Set X to 9 pt in an Austrian German session. Switch to inches and press Up once at a step of 1 in. Verify 1,125 in or 81 pt. Undo once and verify exactly 9 pt.

<details><summary>Visible labels and values</summary>

- Display unit · Inches · in
- Try a value
- Position X · 0,125 in
- Interpreted value · 9 pt
- Step once · 1,125 in
- Fine step · Option · 0,1 in
- Large step · Shift · 10 in
- Mixed selections · Relative edits
- Here, a comma marks the decimal. Check an ambiguous pasted value before applying it.
- Reset sample
- Try a step

</details>

### 12.15 · View scale

[Source · mount.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app/mount.tsx#L1482-L1511)

> Screen `settings-view-scale.png` (design archive): Settings · View scale — This session · Page 7

**Interaction** — Use these same three names in View and the zoom menu. Retain older search terms. Selecting Print size on an uncalibrated display opens measurement first. Cancel returns to the previous view.

**Acceptance test** — Inspect a one-inch frame at 100% and Standard size. Confirm it spans 72 and 96 CSS pixels respectively, then check Print size against a physical ruler.

<details><summary>Visible labels and values</summary>

- Choose a reference
- 100% · 1 point per screen CSS pixel
- Standard size · 96 CSS pixels per inch
- Print size on this display · Uses your saved ruler measurement
- Display calibration
- Current display · Calibrated
- Measure again… · Open ruler
- Only the view changes. Page dimensions and export resolution stay fixed.
- Cancel
- Use view

</details>

### 12.16 · Display calibration

[Source · screen-calibration-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/screen-calibration-dialog.tsx#L109-L145)

> Screen `settings-display-calibration.png` (design archive): Settings · Display calibration — This display · Unsaved preview

**Interaction** — Use the rendered endpoints to calculate density. Limit the slider to the space available. Offer a shorter reference if needed and block Save whenever either endpoint is clipped. Forget clears only the stored measurement.

**Acceptance test** — Resize the window to 640 CSS pixels during calibration and change browser zoom. Verify the reported length equals the rendered bar and a clipped reference cannot be saved.

<details><summary>Visible labels and values</summary>

- 10 cm · 4 in
- Hold a physical ruler against the screen. Adjust the bar until its endpoints are exactly 10 cm apart.
- Bar length · 248 px
- Measured width · 248 CSS px
- Display scale · 2×
- Preview density · 126 px per inch
- Saved measurement · Forget…
- Measure again after changing displays or browser zoom.
- Cancel
- Save calibration

</details>

### 12.17 · Grid spacing

[Source · view-preferences-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/view-preferences-dialog.tsx#L119-L219)

> Screen `settings-grid-spacing.png` (design archive): Settings · Grid spacing — This browser · Grid preferences

**Interaction** — Tie interval and subdivisions to one validated measurement. Let the user choose which value is recalculated. Explain suppressed minor lines at low zoom. Display and snap toggles remain independent and session scoped.

**Acceptance test** — In German, type 0,125 in into Gridline every. Confirm 9 pt, then enter an invalid length. Verify the field explains the error, and Revert restores the original grid and snap step.

<details><summary>Visible labels and values</summary>

- Gridline every 72 pt · Subdivisions 8
- Snap interval · 9 pt
- When editing step · Adjust gridline
- Grid color · #8FB8FF
- Line visibility · Subdued grid
- This session
- Show grid · Off
- Snap to grid · On
- Snapping to a hidden grid every 9 pt. Show grid to see the targets.
- Revert changes
- Done

</details>

### 12.18 · Smart guides

[Source · view-settings-sync.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-settings-sync.tsx#L54-L84)

> Screen `settings-smart-guides.png` (design archive): Settings · Smart guides — This session · Drawing paths

**Interaction** — Show a sample ray for custom construction angles and different previews for equal gaps and intersections. Turning off Smart guides retains dependent choices and explains how to reactivate them. Rotation snapping stays independent.

**Acceptance test** — Set 30°, turn off equal gaps and disable Smart guides. Re-enable them from View. Check that the custom ray and intersections return while equal gaps stay off.

<details><summary>Visible labels and values</summary>

- Smart guides · On
- Construction lines
- Show 45° and 135° guides · On
- Custom angle · 30°
- Clear custom angle
- Moving objects
- Match equal gaps · On
- Snap to outline intersections · On
- Show measurement labels · On
- Revert changes
- Done

</details>

### 12.19 · Snapping

[Source · snapper.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/tools/src/handlers/snapper.ts#L29-L99)

> Screen `settings-snapping.png` (design archive): Settings · Snapping — Pen tool · This session

**Interaction** — Preview a capture circle around the active tool and identify each target it can use. Show Cmd on macOS and Ctrl elsewhere for temporary bypass. Rotation includes other objects’ angles independently of Smart guides.

**Acceptance test** — At 100% and 400% zoom, approach an eligible point within three screen pixels. Check snapping occurs at both scales, the bypass key releases it and values outside 1–20 px are rejected.

<details><summary>Visible labels and values</summary>

- Snap to points · On
- Capture distance · 4 px
- Screen pixels · 1–20 px
- Temporary bypass · Hold ⌘
- Rotation
- Snap rotation to angles · On
- Angle targets · 0°, 45°, 90°
- The capture distance is measured on screen. Zooming changes the page distance it covers.
- Revert changes
- Done

</details>

### 12.20 · Pixel preview

[Source · grid-overlay.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/overlays/grid-overlay.tsx#L130-L142)

> Screen `settings-pixel-preview.png` (design archive): Settings · Pixel preview — This session · 61% zoom

**Interaction** — Preserve the previous rendering mode, zoom and center when jumping to a pixel inspection. Replace Show at 600% with a return action while inspecting. Make pixel snapping independently available.

**Acceptance test** — From a fitted spread at 61%, choose Show at 600%. Verify boundaries appear and snapping stays off. Return to the original view and check its page center, zoom and rendering mode.

<details><summary>Visible labels and values</summary>

- Rendering · Pixel Preview
- Pixel boundaries
- Show pixel grid · On
- Required zoom · 600% or more
- Current zoom · 61%
- Snap to pixel · Off
- The grid appears in Pixel Preview at 600% or above. Pixel snapping is independent.
- Close
- Show at 600%

</details>

### 12.21 · Editing aids

[Source · view-toggles.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts#L70-L99)

> Screen `settings-editing-aids.png` (design archive): Settings · Editing aids — This browser · Normal view

**Interaction** — Keep all ten remembered aids in one multi-toggle menu. Opening an edit link targets page 7 and freezes it while values are pending. Proof view hides these aids and offers a route back to Normal.

**Acceptance test** — Hide ruler guides and verify guide snapping stops while grid snapping retains its setting. Restore the aids, enter Proof, then return to Normal and check each remembered choice.

<details><summary>Visible labels and values</summary>

- Layout · Text · Production
- Layout overlays
- Frame edges · Off
- Margins and columns · On
- Ruler guides · On
- Baseline grid · Off
- Edit ruler guides · Page 7
- Margins and columns · Page 7
- Hiding ruler guides also stops guide snapping. The grid has separate controls.
- Restore editing aids
- Done

</details>

### 12.22 · Text and production aids

[Source · view-toggles.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts#L106-L167)

> Screen `settings-text-and-production-aids.png` (design archive): Settings · Text and production aids — This browser · Normal view

**Interaction** — Expose unavailable controls with a plain explanation in the row detail. Keep publication problems separate from their visual markers. The preflight link locates the offending story even with overlays hidden.

**Acceptance test** — Turn off Overset markers on a spread with one overset story. Open the issue from Preflight and verify it still locates the original frame without clearing the error.

<details><summary>Visible labels and values</summary>

- Text
- Text threads · Off
- Overset markers · On
- Hidden characters · Unavailable
- Production
- Nonprinting items · Always visible
- Data bindings · Off
- Design constraints · On
- Preflight · 1 overset story · Body copy on page 7
- Hiding an overset marker leaves the preflight issue open.
- Revert changes
- Done

</details>

### 12.23 · Page display and proof

[Source · view-toggles.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts#L199-L215)

> Screen `settings-page-display-and-proof.png` (design archive): Settings · Page display and proof — This session · Pages 6–7

**Interaction** — Page display offers Normal, Preview, Bleed, Slug and Presentation. Keep Pixel Preview and Overprint Preview mutually exclusive. Temporarily showing outlines remembers which renderer to restore. Soft proof retains its full configuration when off.

**Acceptance test** — Enable Overprint Preview and simulated paper white, enter Outline, then leave it. Verify Overprint Preview returns. Cycle soft proof and check both the intent and paper white survive.

<details><summary>Visible labels and values</summary>

- Page display · Preview
- Rendering · Overprint Preview
- Temporary outline · Off
- Color simulation
- Soft proof · On
- Device profile · PSO Coated v3
- Paper white · Simulated
- Preview hides editing aids. Soft proof simulates the output color on screen.
- Proof settings…
- Done

</details>

### 12.24 · Inspect overlays

[Source · app-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app-commands.ts#L832-L859)

> Screen `settings-inspect-overlays.png` (design archive): Settings · Inspect overlays — This session · Page 7

**Interaction** — Keep temporary diagnostic overlays apart from remembered editing aids. A marker identifies its source and can open the corresponding inspector. Hide all affects only this diagnostic group.

**Acceptance test** — Show heading anchors and issue markers, then hide all inspection overlays. Confirm the remembered ruler guides and overset preference are unchanged, and the original issue remains in Preflight.

<details><summary>Visible labels and values</summary>

- Document diagnostics
- Heading anchors · On
- Issue markers · On
- X-Ray · Off
- Typography debugger · Off
- Visible on this page
- The shape of paper · Heading anchor · Feature title
- Body copy · Overset · Open preflight
- Inspection overlays clear when the session ends. Your saved editing aids stay unchanged.
- Hide diagnostics
- Done

</details>

### 12.25 · Publication settings

[Source · document-setup-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/document-setup-panel.tsx#L100-L160)

> Screen `settings-publication-settings.png` (design archive): Settings · Publication settings — This document · Issue 04

**Interaction** — Use this section as a directory. Each row focuses the owning editor with its actual scope. Freeze a page or range while an edit is pending. Recheck the target after a page is removed or another document becomes active.

**Acceptance test** — Open Margins and columns here, pin page 7, then delete it from a second view. Confirm the editor asks for a new target before applying and makes no edit to the new page 7.

<details><summary>Visible labels and values</summary>

- Document setup
- Facing pages · On
- Bleed and slug · 3 mm · 0 mm
- New object paint · None · Black
- Active condition set · Print
- On page 7
- Margins and columns · Features · Page 7 of 96
- Document theme · Fieldwork
- Working color · PSO Coated v3
- Display units belong to this browser. Current geometry unit is mm.
- Units…
- Document setup

</details>

### 12.26 · Proof settings

[Source · color-settings-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/color-settings-panel.tsx#L133-L167)

> Screen `settings-proof-settings.png` (design archive): Settings · Proof settings — Preview only · Issue 04

**Interaction** — Use the same control behind the proof menu and Color settings. Update only the field that changed. Explain an invalid profile in place and let the user revert the preview without affecting working spaces or export.

**Acceptance test** — With Perceptual intent and paper simulation selected, switch soft proof off and on from the toolbar. Verify both values return. Reject a bad profile and confirm the last valid simulation remains active.

<details><summary>Visible labels and values</summary>

- Simulate output · On
- Device profile · PSO Coated v3
- Rendering intent · Perceptual
- Simulate paper white · On
- Document references
- Working CMYK · PSO Coated v3
- Output intent · PSO Coated v3
- Manage profiles…
- Turning off soft proof preserves the selected profile, rendering intent and paper preview.
- Revert changes
- Done

</details>

### 12.27 · Undo history

[Source · history-store.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/history-store.ts#L60-L66)

> Screen `settings-undo-history.png` (design archive): Settings · Undo history — This browser · Issue 04 open

**Interaction** — Offer 50, 100, 500, 1,000 or 10,000 steps and compare the selected depth with the actual retained count. Confirm only a destructive reduction. Save the new preference only after the operation succeeds.

**Acceptance test** — Request a limit of 100 on a 427-step history and force the engine to reject it. Check the original 427 steps survive and the displayed and persisted limit both remain 10,000.

<details><summary>Visible labels and values</summary>

- Maximum steps · 100
- Current limit · 10,000 steps
- Stored in Issue 04 · 427 steps
- When to apply
- Future documents · Leave these 427 steps intact
- Also shorten Issue 04 · Removes the oldest 327 steps
- Discarded steps cannot be recovered with Revert changes.
- Review document history
- Cancel
- Future files only

</details>

### 12.28 · Shorten history now

[Source · history-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/history-panel.tsx#L269-L319)

> Screen `settings-shorten-history-now.png` (design archive): Settings · Shorten history now — Issue 04 · Confirmation

**Interaction** — Give Cancel initial focus. Recheck the retained count and active file immediately before shortening. If either changed, refresh the calculation and ask again. Never include a history trim in a general settings reset.

**Acceptance test** — Open confirmation at 427 steps, add another edit and return. Verify the proposed removal updates to 328 steps and the previous confirmation cannot silently proceed.

<details><summary>Visible labels and values</summary>

- Keep the newest 100 steps?
- History / Now / After · Retained / 427 / 100 · Removed / 0 / 327
- The oldest 327 undo steps will be permanently removed from Issue 04.
- Future documents · New limit · 100 steps
- Review timeline
- Cancel keeps the current history and leaves the preference unchanged.
- Cancel
- Shorten history now

</details>

### 12.29 · Models and processing

[Source · models-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/models-panel.tsx#L50-L101)

> Screen `settings-models-and-processing.png` (design archive): Settings · Models and processing — This device · Image generation

**Interaction** — Lead with the task and where it runs. The local setup guide names the required files. For downloadable browser models, disclose origin, size, license and occupied storage before Install. Keep Try and Remove available after installation.

**Acceptance test** — Choose a different variant with the local service offline. Confirm the estimate changes, no download begins and resetting preferences cannot accept a license. Check again after starting the service.

<details><summary>Visible labels and values</summary>

- Local image · In browser
- Generate and edit images · Qwen-Image 2.1 · User supplied
- Local service · Offline
- Model variant · Q2_K · 2.5 GB
- Source · Model repository
- License · Qwen Research
- Technical details · File locations
- Start the local image service and supply the model files. Paged does not download this model.
- Assistant requests use a separate service.
- Check again
- Setup guide

</details>

### 12.30 · Stored choices

[Source · settings-inventory.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/scripts/settings-inventory.json)

> Screen `settings-stored-choices.png` (design archive): Settings · Stored choices — This browser · Saved locally

**Interaction** — Use a detail view for each remembered choice with its value, scope and a named reset. Clearing recent commands must leave saved actions, document history and export presets intact. Display only choices the current host stores.

**Acceptance test** — Clear the five recent commands, reopen Settings and verify the command list is empty. The A4 preset, last workspace, library publication and custom actions remain available.

<details><summary>Visible labels and values</summary>

- Remembered interface state
- Last workspace · Direct Layout
- Recent commands · 5 items
- Tool groups · Last used
- Inspector sections · By object type
- File choices
- New document preset · A4 · Print
- Last library file · Issue 04.paged
- Export choices · PDF and image
- Clear a single preference without deleting publications, custom actions or checkpoints.
- Clear recents
- Done

</details>

### 12.31 · Embedded editor settings

[Source · storage.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/storage.ts#L20-L58)

> Screen `settings-embedded-editor-settings.png` (design archive): Settings · Embedded editor settings — This session · Embedded editor

**Interaction** — Store values by editor instance, including units and grid preferences. Show session-only status once near the settings scope. Host-controlled values explain their origin. A local preference reset cannot change host policy or save the document.

**Acceptance test** — Mount two editors with different units and grids on one page. Change one editor with browser storage blocked. Confirm the other keeps its settings and the first promises no persistence after reload.

<details><summary>Visible labels and values</summary>

- Changes apply for this session. This editor has no persistent settings storage.
- Personal preferences
- Geometry · Inches · in
- Interface text · 13 px · Standard
- Grid interval · 0.125 in
- Provided by the host
- Interface language · English
- Workspace · Direct Layout
- Document saving · Managed by the embedding application
- Revert changes
- Done

</details>

### 12.32 · Collaboration

[Source · CollabCluster.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CollabCluster.tsx#L20-L59)

> Screen `settings-collaboration.png` (design archive): Settings · Collaboration — Issue 04 · Local editing

**Interaction** — Hide Share in the header when the host has no collaboration service. Explain that state here and offer file-based handoff. A connected host must identify the document, recipients and permission level before any invitation.

**Acceptance test** — Launch without a collaboration service. Check there are no placeholder avatars or invitation controls. Open the PDF route and cancel. Verify no file was sent and no sharing status changed.

<details><summary>Visible labels and values</summary>

- Single editor · This host has no sharing service.
- Live collaboration
- Invite people · Unavailable
- Comments and review · Unavailable
- Prepare a file to share
- Editable copy · Issue 04.paged · Local file
- Review copy · Choose pages and export a PDF
- Saving or exporting a copy sends nothing to another person.
- Export PDF…
- Save a copy…

</details>

## 13 · Dialogs and recovery

25 consequential transitions, including failure states. Keep an uncommitted edit attached to its original target. The detailed studies show the decision column. Use a wider layout for comparisons and keep the footer visible when content scrolls.

[New document](#1301--new-document) · [Open recent](#1302--open-recent) · [Recover unsaved work](#1303--recover-unsaved-work) · [Open as template](#1304--open-as-template) · [Search commands](#1305--search-commands) · [Go to page](#1306--go-to-page) · [Find and replace](#1307--find-and-replace) · [Replace all matches](#1308--replace-all-matches) · [Place image](#1309--place-image) · [Import artwork](#1310--import-artwork) · [Save a working copy](#1311--save-a-working-copy) · [Couldn’t update file](#1312--couldnt-update-file) · [Keep image changes?](#1313--keep-image-changes) · [Save before opening?](#1314--save-before-opening) · [Apply style changes?](#1315--apply-style-changes) · [Remove spread?](#1316--remove-spread) · [Compare versions](#1317--compare-versions) · [Sign off publication](#1318--sign-off-publication) · [Export PDF](#1319--export-pdf) · [Export in progress](#1320--export-in-progress) · [Export IDML copy](#1321--export-idml-copy) · [Package for handoff](#1322--package-for-handoff) · [Run a batch](#1323--run-a-batch) · [Allow network access?](#1324--allow-network-access) · [Editing stopped](#1325--editing-stopped)

### 13.01 · New document

[Source · NewDocumentDialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/NewDocumentDialog.tsx)

> Screen `dialogs-new-document.png` (design archive): Dialogs · New document — Print · Magazine, 96 pages

**Interaction** — The preview recalculates on valid entries. Changing the unit preserves the physical page. When columns no longer fit, keep the typed value and name the available width beside the gutter field.

**Acceptance test** — With the dimensions shown, enter an 88 mm gutter. Verify Create is blocked. Restore 6 mm and create 96 pages with three 54 mm columns and mirrored inside margins.

<details><summary>Visible labels and values</summary>

- Print · Digital · Structured
- Purpose · Magazine
- Width 210 mm · Height 297 mm
- Pages 96 · Bleed 3 mm
- Facing pages · On
- Inside 20 mm · Outside 16 mm
- Top 18 mm · Bottom 24 mm
- Columns 3 · Gutter 6 mm
- 54 mm per column. Page 1 starts on the right.
- Cancel
- Create document

</details>

### 13.02 · Open recent

[Source · open-recent-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/open-recent-dialog.tsx)

> Screen `dialogs-open-recent.png` (design archive): Dialogs · Open recent — This browser · 8 recent documents

**Interaction** — Each row names where the document lives. The primary action follows the selected source. Expired file access offers Locate file and preserves the existing publication until a replacement is ready.

**Acceptance test** — Select an expired file and cancel the browser picker. Confirm the open document, zoom and selection remain unchanged and keyboard focus returns to that recent file.

<details><summary>Visible labels and values</summary>

- Find a document or filename
- Recent · Library · Files
- Today
- Fieldwork · Issue 04 · Library · 96 pages · Saved at 14:32
- Fieldwork-04.idml · File · Opened at 11:08
- Feature opener.paged · File · Select it again to grant access
- Earlier
- Fieldwork · Issue 03 · Library · 88 pages · Yesterday
- Older documents · 4 files
- Browse…
- Open library copy

</details>

### 13.03 · Recover unsaved work

[Source · RecoveryPrompt.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/RecoveryPrompt.tsx)

> Screen `dialogs-recover-unsaved-work.png` (design archive): Dialogs · Recover unsaved work — Fieldwork · Issue 04

**Interaction** — Show the last confirmed save beside the newer draft. Restore creates a separate document. Later keeps the draft intact. Discard requires a second, explicit choice naming the seven changes.

**Acceptance test** — Choose Later, reopen the editor and restore the draft. Verify that both the saved version and the recovered document remain independently accessible.

<details><summary>Visible labels and values</summary>

- The last session ended with 7 unsaved changes.
- Available versions
- Recovered copy · Today at 14:38 · 96 pages
- Last saved version · Browser library · Today at 14:32
- Compare versions · 6 min apart
- Restore as a new document
- Name · Issue 04 recovered
- The saved version stays in the library. Later keeps this draft available.
- Discard recovered copy… · 7 changes
- Later
- Restore copy

</details>

### 13.04 · Open as template

[Source · open-as-template-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/open-as-template-dialog.tsx)

> Screen `dialogs-open-as-template.png` (design archive): Dialogs · Open as template — Feature opener · 4 XML tags

**Interaction** — Selecting a tag reveals the corresponding frame or text range. Existing fields remain visible. Editing is available to authors. Applying the selected tags makes one undoable change.

**Acceptance test** — Create three fields with Credit excluded and Issue number already present. Undo once and verify the original ranges, tags and existing field are intact.

<details><summary>Visible labels and values</summary>

- Selected tags become editable fields in this template.
- Fields to create
- Headline · Text frame, p 6 · On
- Author · Text in story, p 6 · On
- Paper fold · Picture, p 7 · On
- Credit · Text in story, p 7 · Off
- Retained from the template
- Issue number · Existing field
- Preview placeholders · 3 fields
- Cancel
- Make 3 fields

</details>

### 13.05 · Search commands

[Source · CommandPalette.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CommandPalette.tsx)

> Screen `dialogs-search-commands.png` (design archive): Dialogs · Search commands — Local results · Direct Layout

**Interaction** — Direct navigation wins over broader matches. Search runs locally, including localized labels and aliases. The assistant requires a separate explicit action. Enter during text composition completes the character first.

**Acceptance test** — With the network disconnected, search for go to page 6 and press Enter. Verify page 6 opens immediately and Back restores the previous spread and zoom.

<details><summary>Visible labels and values</summary>

- Search · go to page 6
- All · Commands · Pages · Fields
- Best match
- Page 6 · The shape of paper · Features · Spread 6–7
- Related actions
- Go to page… · Layout
- Show in Pages · Page 6
- Press Enter to go. Escape returns to the current tool.
- Close
- Go to page 6

</details>

### 13.06 · Go to page

[Source · ZoomControl.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ZoomControl.tsx)

> Screen `dialogs-go-to-page.png` (design archive): Dialogs · Go to page — Current spread · Pages 6–7

**Interaction** — Resolve printed folios separately from physical page positions. A repeated label opens a list with section names. Commit one history entry only after a unique destination is chosen.

**Acceptance test** — Create two sections with the printed label 1. Type 1 and verify both section names appear. Select the second and confirm Back restores the original spread.

<details><summary>Visible labels and values</summary>

- Page label · iv
- Matching page
- iv · Contents · Front matter · Page 4 of 96
- Section · Front matter
- Numbering · Roman
- Recent locations · 3 pages
- Use the printed label or choose a physical page by position.
- Cancel
- Go to iv

</details>

### 13.07 · Find and replace

[Source · find-ui.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/find/find-ui.tsx)

> Screen `dialogs-find-and-replace.png` (design archive): Dialogs · Find and replace — Main story · Match 2 of 7

**Interaction** — Keep the dialog modeless and share results with the Find panel. Replace edits the selected match and advances. If the selection has moved off a match, the first press finds it without writing.

**Acceptance test** — Move the caret off match two, press Replace once and verify no edit occurs. Press again and confirm only the newly selected match changes in the current story.

<details><summary>Visible labels and values</summary>

- Replace · Find
- Find · accordion fold
- Replace with · concertina fold
- Search in · Current story
- Mode · Text
- Whole words only · On
- Match case · Off
- Style filters · Body text
- Insert special character · ¶
- …an accordion fold bends… · Main story · Page 6
- Review all replacements · 7 matches
- Find next
- Replace

</details>

### 13.08 · Replace all matches

[Source · find-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/find/find-commands.ts)

> Screen `dialogs-replace-all-matches.png` (design archive): Dialogs · Replace all matches — Main story · 7 matches on 3 pages

**Interaction** — Show the actual replacement after wildcards or special characters resolve. Focus Back to Find initially. A document edit invalidates the count and refreshes the preview before the action can run.

**Acceptance test** — Add one matching phrase while the review is open. Verify the count refreshes to eight before applying, then undo once and confirm all eight original phrases return.

<details><summary>Visible labels and values</summary>

- Before
- Each pleat in an accordion fold bends in the opposite direction.
- After
- Each pleat in a concertina fold bends in the opposite direction.
- Page / Style / Matches · 6 / Body text / 2 · 7 / Body text / 4 · 8 / Body text / 1
- Only this story is included. Table cells and notes are outside the search.
- Undo after applying · One step
- Back to Find
- Replace 7

</details>

### 13.09 · Place image

[Source · FileDrop.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/FileDrop.tsx)

> Screen `dialogs-place-image.png` (design archive): Dialogs · Place image — Paper fold · Existing frame, p 7

**Interaction** — A drop onto a frame highlights the precise target and previews its crop. The New frame option shows a fresh placement beside it. Replacing preserves frame geometry and the selected effects.

**Acceptance test** — Drop fold-red.tif on the existing frame, cancel and confirm the old image remains. Repeat and replace, then verify the frame bounds and effects are unchanged.

<details><summary>Visible labels and values</summary>

- Replace picture · New frame
- Incoming · fold-red.tif
- Current · fold-study.tif
- Fitting · Fill proportionally
- Frame size · 101.6 × 135.5 mm
- Effective resolution · 300 ppi
- Keep frame effects · On
- Only the picture inside Paper fold will change.
- Cancel
- Replace picture

</details>

### 13.10 · Import artwork

[Source · import-report-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/import-report-panel.tsx)

> Screen `dialogs-import-artwork.png` (design archive): Dialogs · Import artwork — Fold diagrams.pdf · 8 pages

**Interaction** — Separate importing editable vectors from placing a rendered page. Preview the chosen page and its conversion exceptions before insertion. Opening the PDF as a replacement publication is a distinct command.

**Acceptance test** — Choose the third source page and import paths. Confirm the editor stays on page 7 of the 96-page publication and one undo removes the imported group.

<details><summary>Visible labels and values</summary>

- Editable paths · Place page
- Source page · 3
- Page box · Trim
- Destination · Artwork · p 7
- Converted paths · 18
- One effect needs a raster preview. The rest of the diagram remains editable.
- Conversion details · 1 effect
- Cancel
- Import paths

</details>

### 13.11 · Save a working copy

[Source · file-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/commands/file-commands.ts)

> Screen `dialogs-save-a-working-copy.png` (design archive): Dialogs · Save a working copy — Opened from Fieldwork-04.idml

**Interaction** — A first save distinguishes the imported source from the working document. Confirm the destination only after a successful write. If the browser can only request a download, name that action explicitly.

**Acceptance test** — Cancel the location picker. Confirm the original file, previous destination, unsaved marker and selection remain unchanged. Save successfully and verify the next save uses the chosen copy.

<details><summary>Visible labels and values</summary>

- Choose where future saves should go. Your imported file is unchanged.
- Destination
- New Paged document · Keep editable work in a .paged file
- Browser library · Available in this browser profile
- File name · Fieldwork-04.paged
- Source · Fieldwork-04.idml
- Update the original… · Review first
- Use this copy for future saves · On
- Cancel
- Choose location

</details>

### 13.12 · Couldn’t update file

[Source · SaveStatus.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/SaveStatus.tsx)

> Screen `dialogs-couldn-t-update-file.png` (design archive): Dialogs · Couldn’t update file — Fieldwork-04.paged · Revision 49

**Interaction** — Keep the failure available in Activity. Distinguish the confirmed library save, the older disk file and any browser download request. Retrying preserves every pending edit and the current view.

**Acceptance test** — Revoke write access after a successful library save and decline the retry. Confirm the library revision remains available and the original file is never reported as updated.

<details><summary>Visible labels and values</summary>

- The browser no longer has permission to update this file.
- Where your work is
- Browser library · Revision 49 · Saved at 14:38
- Original file · Revision 48 · Last written at 14:32
- Unwritten file changes · 7 edits
- Save elsewhere
- Copy name · Fieldwork-04-copy.paged
- Retry asks for file access. Save a copy keeps the original intact.
- Save a copy
- Retry access

</details>

### 13.13 · Keep image changes?

[Source · ContextExitPrompt.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ContextExitPrompt.tsx)

> Screen `dialogs-keep-image-changes.png` (design archive): Dialogs · Keep image changes? — Paper fold · Image editor, p 7

**Interaction** — Resolve the innermost editor before asking about the publication. Escape returns to the exact crop and zoom. Applying the image changes marks the outer document as edited and leaves its save decision separate.

**Acceptance test** — Open a different file during a crop, then choose Keep editing. Confirm the crop and zoom survive and no document replacement or outer save prompt occurs.

<details><summary>Visible labels and values</summary>

- Unfinished adjustments
- Exposure · +0.3 EV
- Crop · 3 × 4
- Keep applies both adjustments to Paper fold. You can then save Issue 04 before opening Issue 05.
- Discard both adjustments · 2 edits
- Keep editing
- Keep changes

</details>

### 13.14 · Save before opening?

[Source · ReplaceDocumentPrompt.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ReplaceDocumentPrompt.tsx)

> Screen `dialogs-save-before-opening.png` (design archive): Dialogs · Save before opening? — Fieldwork · Issue 04

**Interaction** — Focus Cancel initially. Ask once about this document. Open without saving names the affected edits. If saving fails or the user cancels the destination picker, the original document stays active.

**Acceptance test** — Force a save failure during replacement. Verify that Issue 04 remains open with the same zoom, selection, destination and seven pending edits, and Issue 05 has not loaded.

<details><summary>Visible labels and values</summary>

- Opening Issue 05 will replace this document. Seven edits are unsaved.
- Current document
- Fieldwork-04.paged · Last saved at 14:32 · Revision 48
- Latest edit · Paper fold · p 7
- Save to · Browser library
- Next document
- Fieldwork-05.paged · Requested from Open recent
- Open without saving… · Lose 7 edits
- Cancel
- Save and open

</details>

### 13.15 · Apply style changes?

[Source · style-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/style-options-panel.tsx)

> Screen `dialogs-apply-style-changes.png` (design archive): Dialogs · Apply style changes? — Feature title · 12 uses on 8 pages

**Interaction** — Show scope before applying a style definition to many uses. Separate local overrides from inherited values. Reviewing an affected page keeps the style draft open, with a way back to the original selection.

**Acceptance test** — Visit page 18 during preview and cancel. Confirm page 6, the four-word selection, 112 pt style leading and local 106 pt override are all restored.

<details><summary>Visible labels and values</summary>

- Preview · Affected pages
- Old leading 112 pt · Proposed 106 pt
- Selected headline · Local 106 pt
- Following the style · 11 uses
- Preserve local overrides · On
- One title changes line breaks on page 18.
- Review changed title · p 18
- Cancel
- Update style

</details>

### 13.16 · Remove spread?

[Source · pages-list-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/pages-list-panel.tsx)

> Screen `dialogs-remove-spread.png` (design archive): Dialogs · Remove spread? — Pages 6–7 · The shape of paper

**Interaction** — For a deletion that crosses a text thread, lead with its consequence. Review the surviving text and affected navigation. Only the final confirmation offers Remove 2 pages. Escape leaves the spread intact.

**Acceptance test** — Select the spread and press Delete. Inspect the remaining story, then cancel. Confirm both pages, all frame links and the bookmark retain their original identities.

<details><summary>Visible labels and values</summary>

- Removing these 2 pages would leave 94 pages and interrupt a threaded story.
- Affected content
- Text frames · 3
- Placed picture · Paper fold
- Bookmark · 1 destination
- Story continues · Page 8
- Inspect the story before removing this spread. Linked source files will stay on disk.
- Cancel
- Review story

</details>

### 13.17 · Compare versions

[Source · library-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/library-panel.tsx)

> Screen `dialogs-compare-versions.png` (design archive): Dialogs · Compare versions — Fieldwork · Compare page 6 of 96

**Interaction** — Keep both versions at the same page and zoom. Selecting a change highlights both locations. A missing page is labeled explicitly. Closing the comparison returns to the original canvas position.

**Acceptance test** — Compare revisions of different lengths and navigate to a page present in only one. Confirm a missing-page label appears and neither version gains an undo step.

<details><summary>Visible labels and values</summary>

- Earlier · Proof 2 · Rev 48
- Later · Current · Rev 49
- Side by side · Differences
- 2 changed regions
- Headline · Typography · Leading changed from 112 pt to 106 pt
- Caption · Position · Moved 2 mm left
- Show changed pages only · On
- Read-only comparison. Your working copy stays open.
- Close
- Next change

</details>

### 13.18 · Sign off publication

[Source · sign-off-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/contract/sign-off-dialog.tsx)

> Screen `dialogs-sign-off-publication.png` (design archive): Dialogs · Sign off publication — Issue 04 · Press edition, rev 49

**Interaction** — Show the exact revision and current approval count. The second reviewer signs the same page state. If the document changes during review, retire the pending signature and explain which approval must be repeated.

**Acceptance test** — Approve once, edit a page and return for second approval. The old signature cannot complete the revised release. A new review cycle is required.

<details><summary>Visible labels and values</summary>

- Approval status
- Required reviewers · 2
- First approval · M. Berger
- Publication rules · Passed
- Your name · A. Novak
- Note · Proof 3 reviewed
- Release · Issue 04 Press
- Your name is recorded as entered. A page edit restarts both approvals.
- Save release to · Browser library
- Cancel
- Sign off

</details>

### 13.19 · Export PDF

[Source · ExportPdfDialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ExportPdfDialog.tsx)

> Screen `dialogs-export-pdf.png` (design archive): Dialogs · Export PDF — Screen proof · Pages 6–7

**Interaction** — The shortcut opens the active output job. Review repeats the actual destination and settings. Changing the range or preset invalidates the previous check. Only Export starts writing the file.

**Acceptance test** — Switch from a 96-page print job to a two-page proof and export once. Confirm two PDF pages, no comment annotations and the filename shown in Review.

<details><summary>Visible labels and values</summary>

- Review · Options · Checks
- Standard · PDF 1.7
- Pages · 6–7 · 2 pages
- Images · 150 ppi
- Tagged PDF · On
- Comments · Excluded
- File · Fieldwork-04-proof.pdf
- Destination · Downloads
- The selected pages passed the proof checks.
- Options
- Export 2 pages

</details>

### 13.20 · Export in progress

[Source · export-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/commands/export-commands.ts)

> Screen `dialogs-export-in-progress.png` (design archive): Dialogs · Export in progress — Fieldwork-04.pdf · Press edition

**Interaction** — Only the measurable page stage has a progress count. Announce milestones to assistive technology. Cancellation waits for a safe page boundary. On success, close the dialog and report the download request once.

**Acceptance test** — Cancel while page 36 is being written. Verify the export session ends before page 37, no partial PDF downloads and the press preset remains available for retry.

<details><summary>Visible labels and values</summary>

- Writing page 36 of 96
- Prepare document · Complete
- Write PDF pages · 35 finished · Page 36 in progress
- Finish file · Waiting
- Send to Downloads · Waiting
- Export settings · PDF/X-4
- Cancel stops after this page. Incomplete files will be discarded.
- Cancel export

</details>

### 13.21 · Export IDML copy

[Source · export-commands.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/commands/export-commands.ts)

> Screen `dialogs-export-idml-copy.png` (design archive): Dialogs · Export IDML copy — Fieldwork · Issue 04, 96 pages

**Interaction** — Use the exporter’s actual compatibility findings. Distinguish approximated effects from omitted data. Where findings are only available after conversion, review the prepared copy before requesting its download.

**Acceptance test** — Generate a copy with one approximated effect and one omitted field. Verify the two reported items, cancel the handoff and confirm no download or change of working destination.

<details><summary>Visible labels and values</summary>

- Two items need review before you share this interchange copy.
- Compatibility review
- Appearance may differ · Paper fold · Blending effect, p 7
- Metadata excluded · Template field settings · p 6
- Reveal selected item · Page 7
- Copy name · Fieldwork-04-share.idml
- Working file · Fieldwork-04.paged
- Exporting keeps your Paged working file and its save destination.
- Review items
- Export copy

</details>

### 13.22 · Package for handoff

[Source · export-center-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-center-panel.tsx)

> Screen `dialogs-package-for-handoff.png` (design archive): Dialogs · Package for handoff — Proposed workflow · Issue 04

**Interaction** — Keep Package outside production navigation until collection and verification work end to end. In the proposed workflow, resolve missing files, review font permissions and preview relative paths before creating a bundle.

**Acceptance test** — Confirm the current release exposes no working Package command. Before enabling it, unpack a test bundle elsewhere and verify the document resolves each collected link without the source folder.

<details><summary>Visible labels and values</summary>

- Design preview. Packaging is unavailable in this build.
- Proposed contents
- Working document · 1 file
- Linked artwork · 23 of 24
- Fonts · Review rights
- Print PDF · Optional
- The print logo is missing. Relink it before collecting files.
- Proposed file list · By folder
- Close
- Review links

</details>

### 13.23 · Run a batch

[Source · batch-dialog.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/batch-dialog.tsx)

> Screen `dialogs-run-a-batch.png` (design archive): Dialogs · Run a batch — 4 issues · 4 PDF downloads

**Interaction** — Resolve the current document once before opening the first input. During processing, identify the active file and stage. Cancellation retains completed results. The final log distinguishes failed opens, actions, exports and downloads.

**Acceptance test** — Run four files with a damaged third document. Verify one replacement prompt, a failure logged against the third input, and valid output requests for the other three.

<details><summary>Visible labels and values</summary>

- Action · Make screen proof
- Save as · PDF
- Choose files… · 4 selected
- Download preview
- Source / Output · Issue-01.paged / Issue-01.pdf · Issue-02.paged / Issue-02.pdf · Issue-03.paged / Issue-03.pdf · Issue-04.paged / Issue-04.pdf
- The action includes one stop. Batch processing skips it and records it in the log.
- Inputs stay unchanged. Each result requests a separate download.
- Cancel
- Run 4 files

</details>

### 13.24 · Allow network access?

[Source · script-editor.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/script-editor.tsx)

> Screen `dialogs-allow-network-access.png` (design archive): Dialogs · Allow network access? — Catalog connector · Issue 04

**Interaction** — Start with every destination unchecked and focus Deny. This view follows an explicit selection. Show the requester, origin and duration. Escape denies the prompt in the requesting editor only.

**Acceptance test** — Open two embedded editors. Allow one selected origin for the first session and verify no access is granted to the second editor, the blocked origin or a reopened session.

<details><summary>Visible labels and values</summary>

- The connector wants to retrieve linked images for this publication.
- Requested destinations
- https://images.example.org · On
- cdn.example.org · Host blocked
- The host blocks the second destination. This choice cannot override that restriction.
- Remember for this document · Off
- Permission duration · This session
- Request details · 2 origins
- Deny
- Allow 1 site

</details>

### 13.25 · Editing stopped

[Source · EngineFailureNotice.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/EngineFailureNotice.tsx)

> Screen `dialogs-editing-stopped.png` (design archive): Dialogs · Editing stopped — Fieldwork · Issue 04

**Interaction** — Keep a persistent notice with the last verified recovery point. If no draft can be confirmed, state that explicitly. In an embedded editor, use the host’s restart or reopen route and leave sibling editors running.

**Acceptance test** — Simulate an engine failure during a frame move with a confirmed recovery draft. Restart only the affected editor and verify the seven saved edits return without the interrupted move.

<details><summary>Visible labels and values</summary>

- The layout engine stopped. The frame move in progress was not applied.
- Last confirmed copies
- Recovery draft · This browser · 14:38 · Revision 49
- Saved document · Browser library · 14:32 · Revision 48
- Draft contains · 7 later edits
- Restart this editor to reopen the recovery draft. The saved version stays in the library.
- Diagnostic details · Copy report
- Copy report
- Restart editor

</details>

## 14 · Embedded editors

A two-sided business card runs through authoring, personalisation, proof, checkout and host validation. Compare these designs with the professional editor at the same text size. Expose only decisions the customer can make.

[Define an editable field](#1401--define-an-editable-field) · [Preview as customer](#1402--preview-as-customer) · [Personalize your card](#1403--personalize-your-card) · [Position artwork](#1404--position-artwork) · [Fix a name that won’t fit](#1405--fix-a-name-that-wont-fit) · [Save before leaving?](#1406--save-before-leaving) · [Review your card](#1407--review-your-card) · [Check basket status](#1408--check-basket-status) · [Added to your basket](#1409--added-to-your-basket) · [Check editor permissions](#1410--check-editor-permissions) · [Test host integration](#1411--test-host-integration) · [Verify the active job](#1412--verify-the-active-job)

### 14.01 · Define an editable field

[Source · template-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/template-panel.tsx)

> Screen `embed-define-an-editable-field.png` (design archive): Embed · Define an editable field — Card template · Author view

**Interaction** — The author sets what a customer may change. One value can have two independent fit checks. Preview runs the customer profile against a disposable copy with the same fonts, field limits and host restrictions.

**Acceptance test** — Preview a long name, choose the permitted two-line layout and return to the author view. Confirm the original value, selected field and author settings remain unchanged.

<details><summary>Visible labels and values</summary>

- Field · Placement · Access
- Label · Full name
- Input · Single line
- Required for review · On
- Character limit · 40
- Used on both sides · 2 places
- If too wide · Offer two lines
- Allow customer to move frame · Off
- Fixed typography · Newsreader
- Check fit separately on the front and back. The narrower frame is on the back.
- Apply
- Preview as customer

</details>

### 14.02 · Preview as customer

[Source · presets.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/profiles/presets.ts)

> Screen `embed-preview-as-customer.png` (design archive): Embed · Preview as customer — Author test · Disposable copy

**Interaction** — Use the customer’s actual layout and permission rules. A host test adapter captures completion without placing an order or writing a real account draft. Restore the author’s field and zoom on exit.

**Acceptance test** — At 390 px, edit the name and attempt to move the locked logo with keyboard and pointer. The name changes, the logo stays fixed and the test creates no live basket entry.

<details><summary>Visible labels and values</summary>

- Test width · 390 px · Phone
- Customer role · Filler
- Visible controls · Form + proof
- Allowed changes · 4 fields
- Logo and frames · Locked
- Test a situation
- Long name · Front fits · Back overflows
- Camera access declined · Choose an image from the device
- Test orders and saves stay inside this preview.
- Exit preview
- Test this case

</details>

### 14.03 · Personalize your card

[Source · form-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/form-panel.tsx)

> Screen `embed-personalize-your-card.png` (design archive): Embed · Personalize your card — Fieldwork · Two-sided card

**Interaction** — At phone width, show the form first. Keep Review card above the keyboard and preserve the current field when switching to the proof. Only required decisions count toward completion. Save draft appears when the shop supports account storage.

**Acceptance test** — Resize just the editor through 721, 720, 719 and 390 px while composing a name. Verify the input, cursor and focus survive and leaving optional artwork empty does not block review.

<details><summary>Visible labels and values</summary>

- Back to product · 85 × 55 mm
- Your details
- Full name · Alexandra Winterbauer
- Used on both sides · 21 of 40
- Job title · Art Director
- Email · alex@example.org
- Optional
- Add artwork · Back
- All 3 required details fit. Your card is ready to review.
- Save draft · My account
- Show preview
- Review card

</details>

### 14.04 · Position artwork

[Source · module-field.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/module-field.tsx)

> Screen `embed-position-artwork.png` (design archive): Embed · Position artwork — Back of card · Optional artwork

**Interaction** — Offer a full-width crop sheet with keyboard movement and reset. The template controls zoom bounds. Show the camera only when supported and requested. A permission refusal preserves the current picture and offers the device picker.

**Acceptance test** — Decline camera access, choose a local image, zoom and cancel. Confirm the previous crop survives and no permission prompt repeats automatically.

<details><summary>Visible labels and values</summary>

- File · paper-fold.jpg
- Zoom · 125%
- Arrow Left · Arrow Up · Arrow Down · Arrow Right · Rotate Ccw
- The picture fills the print area at 312 ppi.
- Choose another picture · Device
- Remove artwork · Optional
- Move the picture within the crop. The logo stays in place.
- Cancel
- Use this crop

</details>

### 14.05 · Fix a name that won’t fit

[Source · progress.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/progress.ts)

> Screen `embed-fix-a-name-that-won-t-fit.png` (design archive): Embed · Fix a name that won’t fit — Back of card · 1 required fix

**Interaction** — Keep the complete input, even if the last accepted proof shows an older value. Show on card reveals the failing side. Offer only remedies the template author permits. Check both sides again before review.

**Acceptance test** — Enter a 21-character name that fits the front alone. Verify review remains blocked despite the 40-character limit. Apply the two-line option and confirm both sides retain the full name.

<details><summary>Visible labels and values</summary>

- Back · Front
- Your last name won’t print in full on the back.
- Full name · Alexandra Winterbauer
- Character limit · 21 of 40
- Front · Fits
- Back · Too wide
- Approved alternatives
- Use two lines on the back · Keep your full name and font size
- The front keeps its single line.
- Show on card
- Use two lines

</details>

### 14.06 · Save before leaving?

[Source · create-editor.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/create-editor.ts)

> Screen `embed-save-before-leaving.png` (design archive): Embed · Save before leaving? — Fieldwork card · My account

**Interaction** — The shop owns Back, Close and job changes. A successful export of document bytes still needs a storage acknowledgement. If another edit occurs during the upload, mark only the acknowledged revision saved and keep the newer edit pending.

**Acceptance test** — Start saving revision 11, edit again and receive confirmation for revision 11. Verify revision 12 remains unsaved and Back asks about the remaining edit.

<details><summary>Visible labels and values</summary>

- The shop hasn’t confirmed your latest save. Two changes are still on this device.
- Last confirmed draft
- My account · Revision 10 · Today at 14:32 · Saved by the shop
- Changes since then
- Full name · Both sides
- Artwork crop · Back
- Leave without saving… · Lose 2 edits
- Stay on this page until the shop confirms your draft.
- Keep editing
- Retry save

</details>

### 14.07 · Review your card

[Source · connect.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/connect.ts)

> Screen `embed-review-your-card.png` (design archive): Embed · Review your card — Fieldwork · Proof 12, both sides

**Interaction** — Use the current production proof without editing marks. The host supplies quantity, terms, total and currency. Require a fresh review when the price, design or proof changes. Expose a downloadable proof only when the host permits it.

**Acceptance test** — Change the host total during review and deliver a delayed proof for revision 11. Confirm the older proof is ignored and the updated price must be reviewed before adding revision 12.

<details><summary>Visible labels and values</summary>

- Front · Back
- Zoom Out · Zoom In · Maximize2
- All details fit on both sides. Proof 12 is current.
- Quantity · 250 cards
- Stock · 350 g/m² matt
- Shop total · €39.00
- This adds your cards to the basket. Payment comes later.
- Edit card
- Add 250 to basket

</details>

### 14.08 · Check basket status

[Source · bridge.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/bridge.ts)

> Screen `embed-check-basket-status.png` (design archive): Embed · Check basket status — Fieldwork · 250 cards, proof 12

**Interaction** — Disable repeated submissions while the request is pending. On a timeout, look up the original request before offering a retry. The shop must verify the job, approved values and reviewed price and prevent duplicate basket entries.

**Acceptance test** — Double-click the basket action, accept the first request on the host and drop its reply. Check status and verify exactly one set of 250 cards appears.

<details><summary>Visible labels and values</summary>

- The shop hasn’t confirmed whether your cards reached the basket.
- Your request
- Product · Two-sided card
- Quantity · 250
- Reviewed total · €39.00
- Reference · FW-0412
- Checking the existing request will not add another set of cards.
- Help with this request · Support
- Check status

</details>

### 14.09 · Added to your basket

[Source · protocol.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/protocol.ts)

> Screen `embed-added-to-your-basket.png` (design archive): Embed · Added to your basket — Confirmed by the shop · FW-0412

**Interaction** — Show the receipt only after the shop confirms the exact request. Keep the product, accepted proof, quantity and amount together. Closing the editor returns focus to the host’s basket action.

**Acceptance test** — Send an acknowledgement for a different request first. Confirm no receipt appears until the matching request is accepted, then verify View basket leads to its single line item.

<details><summary>Visible labels and values</summary>

- 250 Fieldwork cards added to your basket.
- Your design
- Alexandra Winterbauer · Art Director · Two-sided card
- Approved design · Proof 12
- Quantity · 250 cards
- Basket line total · €39.00
- The shop has your design. You can review delivery and payment in the basket.
- Back to shop
- View basket

</details>

### 14.10 · Check editor permissions

[Source · apply.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/profiles/apply.ts)

> Screen `embed-check-editor-permissions.png` (design archive): Embed · Check editor permissions — Host setup · Direct mount

**Interaction** — Reject unknown profile names and inheritance cycles before mounting. Show the suggested correction to the integrator only. Revalidate the explicit role separately from visible controls. The host also enforces permitted mutations when accepting a submission.

**Acceptance test** — Misspell the profile with no role override. Verify no full editor mounts. Correct it and confirm an editable field succeeds while a locked frame move and unauthorized export are refused.

<details><summary>Visible labels and values</summary>

- Preset · template-fil
- Unknown preset. Did you mean template-fill? The editor has not started.
- Intended role · Filler
- Proposed correction
- Controls displayed · Field editing
- Changes permitted · Named fields
- Move locked frames · Denied
- Download PDF · Host disabled
- Customer message · Return to shop
- Cancel
- Use template-fill

</details>

### 14.11 · Test host integration

[Source · frame.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/frame.ts)

> Screen `embed-test-host-integration.png` (design archive): Embed · Test host integration — Host setup · Embedded frame

**Interaction** — Validate the actual host, transport capabilities and visible completion action before launch. The parent owns price and basket controls for an iframe. Accept messages only from the configured origin and frame. Keep host policy errors separate from document errors.

**Acceptance test** — Connect the missing review handler and send an event from a different frame on the same origin. Verify it is ignored and one authorized Review action reaches the correct parent.

<details><summary>Visible labels and values</summary>

- Iframe · Direct mount
- Parent origin · https://shop.example
- Cross-origin isolation · Passed
- Worker, fonts and engine · Ready
- Profile and role · Form · Filler
- Storage callback · Connected
- Review has no host handler. Customers cannot finish this configuration.
- Price and basket · Parent page
- Allowed messages · Origin checked
- View setup
- Test again

</details>

### 14.12 · Verify the active job

[Source · create-editor.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/embed/create-editor.ts)

> Screen `embed-verify-the-active-job.png` (design archive): Embed · Verify the active job — Host diagnostics · Switch to job B

**Interaction** — Readiness, document identity, accepted values and checked proof are separate gates. The host verifies every gate against the requested job and revision. A late response from another job cannot advance the current one.

**Acceptance test** — Reject B after the editor signals ready, then deliver a delayed success for A. Verify no B fields reach A, no submission is possible and Retry B preserves A until replacement succeeds.

<details><summary>Visible labels and values</summary>

- Job B could not open. Job A remains active. Submission is paused.
- Load checks
- Editor available · Yes
- Requested document · B · Rejected
- Active document · A · Rev 12
- Job B values · Held
- Job B proof · Unchecked
- Retry loads B before applying its fields. Returning to A keeps its existing draft.
- Return to A
- Retry B

</details>

## 15 · Workspace panels

Use Pages and Layers as permanent landmarks. Treat the map as a set of views over the same publication, with a shared search and history.

**How to read the panel studies** — The existing names remain the lookup keys. The primary home is a proposed destination. The design rationale draws on earlier editor observations and source inspection. Fixture values vary by task. In the earlier 1440 × 900 audit, the common dock interior was 319 × 726 px. Keyboard shortcuts reached 5,367 px, Journal 5,298 px, Pages 2,932 px and Style options 2,589 px. Those examples motivate searchable lists and wider detail views. They describe the sampled editor, not measurements of these proposed interfaces.

[Pages](#1501--pages) · [Stories](#1502--stories) · [Comments](#1503--comments) · [Document map](#1504--document-map) · [Links](#1505--links) · [Layers](#1506--layers) · [Properties](#1507--properties) · [Library](#1508--library)

### 15.01 · Pages

**Pages → Thumbnails** · `paged.pages` · [Source · navigator-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/navigator-panel.tsx#L42)

> Screen `workspace-pages.png` (design archive): Workspace · Pages — Issue 04 · 6–7 of 96

**Design rationale** — An excellent thumbnail base, but 15 pages took 2,932 px of scrolling and another copy of the pages was visible below the canvas. Let this be the thumbnail view of the map, with a size slider, spreads, master labels and insert-after markers. The plus currently appends. Offer **Insert after [folio]** and **Append at end** everywhere.

**Interaction** — A click on a page fits that page. Its range label fits the spread. An insertion line appears at the chosen edge before the action runs. After insertion, reveal the new folio and keep the section expanded.

**Acceptance test** — On page 6, insert one page after 7 from the thumbnail footer, Layout menu and keyboard in separate trials. Each trial yields the same new page 8 with master B and 97 pages total.

<details><summary>Visible labels and values</summary>

- Pages · Masters · Map
- Find folio, section or heading
- 02  Features
- The shape of paper · 6–7
- Master · B · Feature
- Thumbnail size · 55%
- Group facing pages · On
- Insert options · 1 page · B
- Append
- Insert after 7

</details>

### 15.02 · Stories

**Map → Stories** · `paged.stories` · [Source · stories-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/stories-panel.tsx#L187)

> Screen `workspace-stories.png` (design archive): Workspace · Stories — Features · 3 stories on this spread

**Design rationale** — Six numbered stories with character counts included three nearly indistinguishable nine-character records. Use the first words, page range, linked frames, overset count and record key. Provide **Read**, **Show overflow** and **Continue here**. Reuse the Doc story map’s frame chips, with a clear state for unplaced stories.

**Interaction** — Show the first words of each story and the pages it crosses. Show overflow opens the hidden ending directly, with Continue here available when a valid destination is selected. Back restores the list and its filter.

**Acceptance test** — Choose the overflowing story on spread 6–7. Place its continuation on page 10, return to the list and verify the same story now has five frames and no overset.

<details><summary>Visible labels and values</summary>

- On spread · All · Unplaced
- Find text or record key
- A single sheet of paper… · pp. 6–9 · 4 frames · 23 words overset
- The shape of paper · p. 6 · 1 frame · Fits
- Material, structure and… · p. 6 · 1 frame · Fits
- Reading order
- Frame / Page / Link · 1 / 6 / Feeds 2 · 2 / 7 / Feeds 3 · 3 / 8 / Feeds 4 · 4 / 9 / Overset
- Last frame · p. 9
- The overset words will be missing from print.
- Read story
- Show overflow

</details>

### 15.03 · Comments

**Review → Threads** · `paged.comments` · [Source · comments-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/comments-panel.tsx#L127)

> Screen `workspace-comments.png` (design archive): Workspace · Comments — Headline · p. 6

**Design rationale** — The name, composer, filters and explanation all compete before the first comment. Give each thread an anchor excerpt, page and state. Lead with **Comment on this text** or **Comment on page 6**. Keep the identity editable from the avatar. Group imported and unresolved threads without separating them into different panels.

**Interaction** — Anchor the thread to the selected words and offer a page anchor when no text is selected. The author control changes identity for future replies. A missing anchor keeps the conversation accessible with a way to reattach it.

**Acceptance test** — Resolve the thread, undo and move its frame to page 8. Opening the thread must reveal the same four words on page 8 without duplicating the comment.

<details><summary>Visible labels and values</summary>

- Open · Resolved · All
- Showing · This spread
- The shape of paper
- Mara Weiss · 09:14 · Keep the break after “shape”?
- The last two words should stay together on the second line.
- Luka Hahn · 09:21 · Yes. That leaves room for the fold.
- Reply as Mara Weiss · I’ll keep this break.
- More on this spread · 2 threads
- Resolve
- Post reply

</details>

### 15.04 · Document map

**Pages → Map** · `paged.document-map` · [Source · document-map-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/document-map-panel.tsx#L273)

> Screen `workspace-document-map.png` (design archive): Workspace · Document map — Issue 04 · 96 pages · 5 sections

**Design rationale** — The strongest foundation for navigation. Pages, Structure, Layers, Issues and conditional Data already share search. Repeated margin strings occupy every row. The publication summary left only 387 px of a 726 px dock for the scrolling list. Keep the summary to one expandable line. Show differences from the master and meaningful folios. Replace “overset: doc-level” with a locatable issue or **Location unknown**.

**Interaction** — Search uses the current view and offers matches in other views. Keep Layers and any available Data view in the view chooser. Show master differences on affected rows only. A document-wide issue with no known location stays unplaced.

**Acceptance test** — Filter Structure by “shape”, reveal the overflowing story and go Back. The query, open Features branch, selected heading and scroll position must be restored.

<details><summary>Visible labels and values</summary>

- Structure · Pages · Issues
- Search headings, folios or frames
- Publication summary · 2 issues
- 01  Contents · 2–3
- 02  Features · 4–31
- Works 01 · 4–5
- The shape of paper · 6–9 · B master · 1 issue
- A single sheet of paper… · 23 words overset · Last frame p. 9
- In the studio · 10–13
- 03  Objects · 32–57
- Go to spread
- Reveal issue

</details>

### 15.05 · Links

**Links browser** · `paged.links` · [Source · links-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/links-panel.tsx#L80)

> Screen `workspace-links.png` (design archive): Workspace · Links — Paper fold · p. 7 · 2 placements

**Design rationale** — The embedded image row says “Rectangle”. Three toolbar icons promise Update, history and Go to but are disabled. Lead with a thumbnail, filename or descriptive embedded name, page, link state and effective PPI against the current job. Keep Relink prominent and connect Locate to the existing issue reveal path. Hide operations the build cannot perform.

**Interaction** — Keep file identity separate from placement identity. Relink previews the replacement at the existing crop and gives each placement an effective resolution check. A refused write leaves the original link intact and explains the failure.

**Acceptance test** — Relink the full-page placement only. Confirm the contents thumbnail still points to the original file, then undo once to restore the previous link and crop on page 7.

<details><summary>Visible labels and values</summary>

- Placements · Files · Issues
- Search file or page
- paper-fold.tif · p. 7 · Full page · Source changed
- paper-fold.tif · p. 2 · Contents · Source changed
- Effective PPI 318 · Print target 300 ppi
- Fitting · Fill frame
- Relink both placements · Off
- Preview the new crop on page 7 before replacing the link.
- Locate
- Relink…

</details>

### 15.06 · Layers

**Map → Layers** · `paged.layers` · [Source · layers-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/layers-panel.tsx#L364)

> Screen `workspace-layers.png` (design archive): Workspace · Layers — Page 6 · Headline selected

**Design rationale** — I saw “No entries” above an Objects tree containing eight objects under “No layer”. Combine layer list and contents into one tree. Use meaningful excerpts or filenames, eye and lock controls, an explicit appearance target and one row menu. Bind options to that row. Count children before Delete. Unknown counts must never act like zero.

**Interaction** — Use one tree for layers and objects, including unassigned objects. Arrow keys move between visible rows. Separate controls change visibility, lock state and the appearance target. Before removing a layer, count its contents. Offer Retry or explicit confirmation when the count is unknown.

**Acceptance test** — Move Headline to Artwork with the keyboard and undo. Simulate a failed child count before deleting Type and verify that no deletion runs without explicit confirmation.

<details><summary>Visible labels and values</summary>

- Layers · Stories
- Filter layers and objects
- Type
- Headline · p. 6
- Standfirst · p. 6
- Body text · p. 6
- Artwork · 1 image
- Visible · On
- Locked · Off
- Appearance target · Frame
- Type layer options · 3 objects
- New layer
- Locate on page

</details>

### 15.07 · Properties

**Following inspector** · `paged.properties` · [Source · properties-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/properties-panel.tsx#L222)

> Screen `workspace-properties.png` (design archive): Workspace · Properties — Paper fold · Image frame · p. 7

**Design rationale** — The text state filled 1,510 px. For an image the 1,036 px stack led with transform and stroke, leaving Fitting below the fold. Make this the default selection editor. Lead with meaningful object name, target, key values and the task that follows selection. Put page size and page actions here when idle. Let users pin individual advanced rows.

**Interaction** — Switch the opening section with the target. An image leads with fitting, selected text with typography and an idle page with page setup. A pin keeps one setting accessible for that target type. Searching for line spacing reveals Leading.

**Acceptance test** — At a 320 px dock width, place an image and reach Adjust crop without scrolling. Switch to a caret and back, then verify the image target and prior fit are restored.

<details><summary>Visible labels and values</summary>

- Frame · Content · Link
- Fitting
- Image fit · Fill proportionally
- Fit again when frame resizes · On
- Width 210 mm · Height 297 mm
- Resolution · 318 ppi
- Position and rotation · 0°
- Stroke and fill · None
- Text wrap · Off
- Fit image
- Adjust crop

</details>

### 15.08 · Library

**Document → Versions** · `paged.library` · [Source · library-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/library-panel.tsx#L224)

> Screen `workspace-library.png` (design archive): Workspace · Library — Issue 04.paged · This device

**Design rationale** — The empty state says Cmd+S on a Ctrl platform. The valuable feature is the saved version history. Give the panel a **This document** timeline with named milestones and Compare. Put other files under **Open recent**. Show device or server beside the active copy, and show that restoring adds a version.

**Interaction** — Compare opens both versions at the first page with a change. Show which copy was actually saved, including any unsynced or temporary copy. Restoring adds a new head version and leaves existing milestones available.

**Acceptance test** — Restore Press proof and then recover the 10:42 version. Disconnect storage before saving another edit and check that its status never claims a successful device save.

<details><summary>Visible labels and values</summary>

- This document · Open recent
- Storage · Available offline
- Saved versions
- Current · 10:42 · 96 pages · After copy edits
- Press proof · 09:18 · 96 pages · Named milestone
- Yesterday · 17:36 · 94 pages · Before feature spread
- Changes since proof · 8 pages
- Restoring creates a new version. Today’s edits remain in history.
- Restore…
- Compare

</details>

## 16 · Styles and shared definitions

Applying a style, inspecting its uses, editing the definition and removing a local override have different consequences. Name the operation and preserve unrelated overrides.

[Cell styles](#1601--cell-styles) · [Character styles](#1602--character-styles) · [Components](#1603--components) · [Object styles](#1604--object-styles) · [Paragraph styles](#1605--paragraph-styles) · [Style options](#1606--style-options) · [Table styles](#1607--table-styles)

### 16.01 · Cell styles

**Styles → Cell** · `paged.cell-styles` · [Source · cell-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cell-styles-panel.tsx#L44)

> Screen `styles-cell-styles.png` (design archive): Styles · Cell styles — Paper weights · B3 and C3

**Design rationale** — “New cell style…” stands alone when empty. Put cell styles within the shared Styles browser, focused on the selected cell. Show a tiny cell with fill, borders, inset and paragraph style. Support **Create from this cell** and distinguish cell overrides from regional table settings.

**Interaction** — A mixed selection names each cell and its source style. Choosing a source previews the stored border, fill, inset and text style. Keep regional table banding separate from cell formatting unless the designer explicitly includes it.

**Acceptance test** — Select B3 and C3 with different styles. Create Price highlight from C3 with Apply to both cells off. The new definition must use C3’s local formatting while both cells retain their original assignments.

<details><summary>Visible labels and values</summary>

- Cell · Table · Paragraph
- Applied style · Mixed
- Cell / Style / Fill · B3 / Quantity / Paper · C3 / Price / Sand
- Create from a cell
- Source cell · C3 · Price
- New style name · Price highlight
- Inset 2 mm · Border 0.5 pt
- Paragraph style · Figures
- Include table banding · Off
- Apply to both cells · Off
- Cancel
- Create style

</details>

### 16.02 · Character styles

**Styles → Character** · `paged.character-styles` · [Source · character-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/character-styles-panel.tsx#L38)

> Screen `styles-character-styles.png` (design archive): Styles · Character styles — Body text · Insertion point · p. 6

**Design rationale** — The applied-style selector and list repeat “No character style”. Disabled redefine and clear icons imply a broken selection. Show **Next text**, selected range or mixed runs, with a rendered sample and local differences. Hide unsupported actions. Use the same typing-style state in the context bar and panel.

**Interaction** — A collapsed caret changes the style held for the next text. A range applies the chosen style to the selected characters. Restore the insertion point after a choice and share that state with the toolbar. Clear style removes the character style alone.

**Acceptance test** — At a caret, choose Emphasis, type “grain” and undo the insertion. Repeat with the toolbar. Both trials must produce the same italic run and preserve the preceding roman text.

<details><summary>Visible labels and values</summary>

- Character · Paragraph · Object
- Find character style
- Next text
- No character style
- Emphasis · Italic
- Work title · Small caps
- Figure number · Medium
- Preview
- The grain runs across the fold.
- Family and size · Inherited
- Only characters typed from this point take Emphasis.
- Clear style
- Edit style…

</details>

### 16.03 · Components

**Gate until available** · `paged.component-library` · [Source · stub-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/stub-panels.tsx#L41)

> Screen `styles-components.png` (design archive): Styles · Components — Find tools · Reusable artwork

**Design rationale** — The menu opens a Library heading and a placeholder, easily confused with version storage. Keep the registration for future use, remove the production menu item while unavailable, and direct searches for reusable elements to the relevant live symbol or template feature.

**Interaction** — This is a search fallback. Omit the placeholder panel from the production menu. Route legacy Components commands to a choice of installed tools and keep the development preview behind an explicit opt-in. File version history remains under Library.

**Acceptance test** — In a release build without Draw, search for Components. Confirm that only installed destinations appear, that Master pages opens and that the empty component preview never mounts.

<details><summary>Visible labels and values</summary>

- Search for reusable elements
- Components is unavailable in this build. Choose a tool for the kind of reuse you need.
- Available in Draw
- Symbols · Reuse artwork across linked instances
- Graphic styles · Reuse fills, strokes and effects
- Available in this publication
- Master pages · Repeat folios and page furniture
- Object styles · Reuse image fitting and frame settings
- Cancel
- Open Symbols

</details>

### 16.04 · Object styles

**Styles → Object** · `paged.object-styles` · [Source · object-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-styles-panel.tsx#L40)

> Screen `styles-object-styles.png` (design archive): Styles · Object styles — Paper fold · 3 frames selected

**Design rationale** — With an image selected the panel showed disabled Applied style and Style Options controls. Show name, thumbnail and which attributes are governed, especially fitting, effects and stroke. Put **Apply to 3 objects** apart from **Edit definition**. Confirm changes to overridden instances.

**Interaction** — Preview the chosen definition on the eligible selection. Open the excluded row to locate locked items. Keep crop overrides by default and show the affected frames before allowing replacement. Edit style opens the shared definition with its own scope.

**Acceptance test** — Select two editable images and one locked frame. Apply Full bleed image, verify the two overrides survive and the locked frame stays unchanged, then restore both editable frames in one undo.

<details><summary>Visible labels and values</summary>

- Object · Paragraph · Character
- Find object style
- Full bleed image · Fill proportionally · No stroke
- Inset image · Fit proportionally · 0.5 pt keyline
- Pull quote · Text frame
- Selected frames
- Eligible · 2 frames
- Excluded · 1 locked
- Keep local crop adjustments · On
- Governed settings · Fit · Stroke
- Edit style…
- Apply to 2

</details>

### 16.05 · Paragraph styles

**Styles → Paragraph** · `paged.paragraph-styles` · [Source · paragraph-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/paragraph-styles-panel.tsx#L40)

> Screen `styles-paragraph-styles.png` (design archive): Styles · Paragraph styles — Headline · 4 words · p. 6

**Design rationale** — The list and applied style consume the same scarce space. Use rendered style samples, inheritance on demand, an override badge and **Select uses**. Distinguish clearing character formatting from removing paragraph overrides. Expose Next style where it can be tried on a real paragraph.

**Interaction** — Selecting a style applies it to the paragraph. The plus on a sample opens only its local differences. Reset leading clears a single local value while preserving direct character emphasis. Select uses previews affected pages before expanding the selection.

**Acceptance test** — Reset 106 pt leading on the headline. Confirm that this headline inherits 112 pt, the other eleven uses and any inline emphasis remain unchanged, and undo restores only this local value.

<details><summary>Visible labels and values</summary>

- Paragraph · Character · Object
- Find paragraph style
- Feature title + · 12
- Standfirst · 18
- Body text · 126
- Figure caption · 42
- Only this headline
- Style leading 112 pt · Local leading 106 pt
- Reset leading · This value only
- Next style · Standfirst
- Affected pages · 8
- Select uses
- Edit style…

</details>

### 16.06 · Style options

**Wide style editor** · `paged.style-options` · [Source · style-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/style-options-panel.tsx#L587)

> Screen `styles-style-options.png` (design archive): Styles · Style options — Feature title · Paragraph style

**Design rationale** — The most important long-form redesign. I measured 2,589 px and 70 control elements. Five style types wrapped, and a system name appeared in the Name field. Use a wide editor with category index, searchable values, inherited/local differences and a live sample. Enter through an explicitly chosen style. Stage shared changes and preview affected pages.

**Interaction** — Open the chosen definition in a wide workspace with a category index, searchable controls and a live sample. For mixed selections ask which definition to edit first. Keep the sample, descendant styles and affected pages in preview until Apply style.

**Acceptance test** — Preview a change from 112 to 116 pt and cancel. Check all 12 uses. Reopen, apply and undo once. Page 6 must retain its local 106 pt leading throughout.

<details><summary>Visible labels and values</summary>

- Search all style settings
- Type · Spacing · Keep · Rules
- Based on · Display
- Font family · Newsreader
- Size 112 pt · Leading 116 pt
- Previous leading · 112 pt
- Preview changes · On
- 12 uses on 8 pages · View list
- Page 6 keeps its local 106 pt leading. Review inherited changes before applying.
- Cancel
- Apply style

</details>

### 16.07 · Table styles

**Styles → Table** · `paged.table-styles` · [Source · table-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/table-styles-panel.tsx#L51)

> Screen `styles-table-styles.png` (design archive): Styles · Table styles — Paper weights · 2 tables selected

**Design rationale** — The empty panel offers only creation. Start from the selected table with a small header/body/footer preview. Link region cell styles by name and reveal local exceptions. Separate adding a definition from assigning it to the current table.

**Interaction** — Preview the header, body and footer using each table’s real cell content. Expand exceptions to choose which direct formatting survives. New style opens a separate draft and leaves the selected tables unchanged until explicitly assigned.

**Acceptance test** — Apply Material prices to tables with one and two header rows. Verify that each retains its header depth and cell text. One undo must restore the prior styles and three local exceptions.

<details><summary>Visible labels and values</summary>

- Table · Cell · Paragraph
- Table style · Material prices
- Stock / Weight / Per sheet · Cotton / 120 gsm / €0.42 · Kraft / 180 gsm / €0.58 · Average / 150 gsm / €0.50
- Region cell styles
- Header · Column label
- Body · Figures
- Footer · Totals
- Keep existing header depths · On
- Local exceptions · 3 cells
- New style…
- Apply to 2

</details>

## 17 · Type and tables

Hold the exact text range, insertion point, table cell or story in view. A typography change remains immediate even when downstream composition takes longer.

[Bullets and numbering](#1701--bullets-and-numbering) · [Character](#1702--character) · [Condition options](#1703--condition-options) · [Condition sets](#1704--condition-sets) · [Conditions](#1705--conditions) · [Find results](#1706--find-results) · [Fonts](#1707--fonts) · [Glyphs](#1708--glyphs) · [Index](#1709--index) · [Numbering list options](#1710--numbering-list-options) · [Paragraph](#1711--paragraph) · [Story status](#1712--story-status) · [Table](#1713--table) · [Tabs](#1714--tabs) · [Text fields](#1715--text-fields) · [Text frame](#1716--text-frame) · [Text variables](#1717--text-variables)

### 17.01 · Bullets and numbering

**Type → Lists** · `paged.bullets-numbering` · [Source · bullets-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/concept/bullets-panel.tsx#L501)

> Screen `type-tables-bullets-and-numbering.png` (design archive): Type & Tables · Bullets and numbering — Folding sequence · 3 paragraphs

**Design rationale** — The panel honestly says it can write a list assignment but cannot read it back. A selected “None” can still look conclusive. Show **Current list unknown** and a separate action to apply a list. Reveal either bullet or numbering details, retain an example and replace the development note with the exact current limitation.

**Interaction** — Keep the unreadable current assignment above the draft. Opening the panel writes nothing. Switching to Bullets replaces number-specific controls with glyph, font and spacing. A named list links to its continuity settings.

**Acceptance test** — Open an imported continued list and dismiss the panel. Verify no mutation. Reopen, restart three items at 7 and check that the next item in the linked frame is 10.

<details><summary>Visible labels and values</summary>

- Current list unknown. This file’s assignment cannot be read.
- Proposed assignment
- Numbers · Bullets · None
- Named list · Workshop steps
- Level 1 · Restart at 7
- Number format · 1.  2.  3.
- Left indent 6 mm · First line −6 mm
- No. / Preview · 7. / Score the sheet · 8. / Reverse the crease · 9. / Press the fold
- Named list options · Continue
- Cancel
- Apply list

</details>

### 17.02 · Character

**Properties → Character** · `paged.character` · [Source · character-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/character-panel.tsx#L337)

> Screen `type-tables-character.png` (design archive): Type & Tables · Character — Headline · 4 words · p. 6

**Design rationale** — A frame selection produces a long bank of unavailable controls. With a caret, useful size and leading sit next to a style selector that can look blank. Start with **Edit text** or **Select text in frame**. In text show family, face, size, leading, tracking and color first. Expand language and OpenType with names and examples such as Fractions ½.

**Interaction** — At frame level offer Edit text and Select text in frame. For a range, distinguish automatic, mixed, inherited and local values. Name OpenType features beside examples and preserve imported faces outside the preset list. Return focus to the text after a choice.

**Acceptance test** — Select four words in a font face outside the preset list. Change only tracking, then verify the exact face identifier, 106 pt leading, selection endpoints and focus all survive.

<details><summary>Visible labels and values</summary>

- Type · OpenType · Language
- Typeface
- Font family · Newsreader
- Face · Regular
- Size 112 pt · Leading 106 pt
- Inherited leading · 112 pt
- Tracking −20 · Kerning Optical
- Fill · Black
- Standard ligatures · On · ﬁ
- Spelling · English (UK)
- Edit style…
- Reset leading

</details>

### 17.03 · Condition options

**Conditions → Row details** · `paged.condition-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L825)

> Screen `type-tables-condition-options.png` (design archive): Type & Tables · Condition options — Conditions · EU pricing

**Design rationale** — An entire panel opens to a visibility property for one condition. Embed that switch beside its name within Conditions. Show its scope and number of passages affected. Keep the existing binding route as a field-level action.

**Interaction** — Open details beside the condition row, with the current edition visible. Stage visibility changes affecting several stories and reveal each changed passage in context. The binding action belongs to the visibility field.

**Acceptance test** — Hide EU pricing and inspect both stories, then undo once. Confirm that all five tags remain assigned and the visibility of UK pricing never changes.

<details><summary>Visible labels and values</summary>

- Edition · Europe
- Condition name · EU pricing
- Visible in this edition · Off
- Preview after hiding
- Material prices · p. 8 · 3 passages hidden
- Stockists · p. 90 · 2 passages hidden
- Changed line breaks · 2 pages
- Visibility binding · Manual
- The five passages retain their tags.
- Cancel
- Hide passages

</details>

### 17.04 · Condition sets

**Conditions → Editions** · `paged.condition-sets` · [Source · condition-sets-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/condition-sets-panel.tsx#L47)

> Screen `type-tables-condition-sets.png` (design archive): Type & Tables · Condition sets — Issue 04 · Europe edition

**Design rationale** — The list exposes name, count and Apply. When empty it offers no next move. Put saved combinations above the individual conditions, explain imported sets, show the current combination or **Custom**, and preview a small before/after list of visibility differences.

**Interaction** — Identify an unsaved combination as Custom and offer Save as edition. Preview only changed passages with a link to the full visibility matrix. A refused switch leaves the current edition active and keeps the proposed difference visible.

**Acceptance test** — Preview the United Kingdom edition and verify the extra page before the change. Simulate a refused apply. The label must remain Europe and the document must still have 96 pages.

<details><summary>Visible labels and values</summary>

- Editions · Conditions
- Preview edition · United Kingdom
- Source · Imported set
- Changes from Europe
- Condition / Now / Preview · EU pricing / Visible / Hidden · UK pricing / Hidden / Visible · Credits / Visible / Visible
- Affected passages · 9
- Page count · 96 → 97
- Stockists flows onto a new page. Check the last spread.
- Review pages
- Apply edition

</details>

### 17.05 · Conditions

**Type → Conditions** · `paged.conditions` · [Source · conditions-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/conditions-panel.tsx#L65)

> Screen `type-tables-conditions.png` (design archive): Type & Tables · Conditions — Stockists · 2 passages selected

**Design rationale** — The empty view shows disabled New and Filter alongside an Applied to selection area. Split **Text tagged with** from **Visible in this edition**. Where creation is unavailable, state how to obtain conditions. Enable filtering only when a list exists. Link to sets and use a distinct indicator for hidden text.

**Interaction** — Use explicit counts for a mixed range. Tag edits affect selected text, while the switches below control edition visibility. When creation is unavailable and the list is empty, explain how to import conditions and omit the filter.

**Acceptance test** — With only one of two selected passages tagged EU pricing, toggle visibility off and back on. Check that the tag count stays at one and both passages still carry Credits.

<details><summary>Visible labels and values</summary>

- Conditions · Editions
- Find a condition
- Text tagged with
- EU pricing · 1 of 2
- Credits · Both passages
- Visible in Europe
- EU pricing · On
- UK pricing · Off
- Credits · On
- Hidden passages keep their text and tags.
- Editions
- Edit tags…

</details>

### 17.06 · Find results

**Find → Results** · `paged.find-results` · [Source · find-ui.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/find/find-ui.tsx#L560)

> Screen `type-tables-find-results.png` (design archive): Type & Tables · Find results — Issue 04 · 8 matches

**Design rationale** — A good compact start with match case, whole words and Replace. Add a visible scope selector for this story, selection or publication, match counts and page-grouped excerpts. Keep search results anchored when editing. For Replace all, disclose locked, hidden and overset matches separately.

**Interaction** — Follow matches across linked frames in reading order. Keep the current match anchored through edits. Review all separates editable, hidden, locked and overset text and states the exact replacement count before the batch runs.

**Acceptance test** — Replace five eligible matches across three linked frames. Verify that locked, hidden and overset matches were skipped. Undo once and return to the same first match on page 6.

<details><summary>Visible labels and values</summary>

- Find · fold
- Replace with · crease
- Scope · This story
- Whole words only · On
- Match case · Off
- Page 6 · 2 matches
- …press the fold flat… · Body text · Match 1 of 8
- …along the fold… · p. 6
- Pages 7–9 · 6 matches
- 5 editable here. Review 1 locked, 1 hidden and 1 overset match.
- Review all 8
- Replace

</details>

### 17.07 · Fonts

**Check → Fonts** · `paged.fonts` · [Source · fonts-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/fonts-panel.tsx#L61)

> Screen `type-tables-fonts.png` (design archive): Type & Tables · Fonts — Issue 04 · 1 missing face

**Design rationale** — The empty view said no fonts were in use in a document containing text. It may be reporting a narrower collection. Separate document declarations, resolved faces and substitutions. The missing-font action points here but the list cannot replace a face. Offer only real remedies until replacement can preview reflow.

**Interaction** — Open a missing-font issue directly at the unresolved face. Distinguish declared, resolved and substituted fonts and limit actions to those the host supports. An unreadable font inventory offers Retry and cannot imply an empty document.

**Acceptance test** — Import a file with Newsreader Italic missing. Follow the font warning to page 6, load the face and recheck. Both affected pages must resolve without changing the saved font name.

<details><summary>Visible labels and values</summary>

- Used · Declared · Substituted
- Find a family or face
- Needs attention
- Newsreader Italic · Unavailable · 3 passages on 2 pages
- Temporary substitute · Georgia Italic
- Affected pages · 6 and 14
- Resolved faces
- Newsreader Regular · Document font · 12 uses
- IBM Plex Sans Medium · Installed · 42 uses
- Check line endings on both pages after loading the missing face.
- Recheck
- Locate first use

</details>

### 17.08 · Glyphs

**Type → Characters** · `paged.glyphs` · [Source · glyphs-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/concept/glyphs-panel.tsx#L99)

> Screen `type-tables-glyphs.png` (design archive): Type & Tables · Glyphs — Body text · Caret on p. 6

**Design rationale** — The panel shows Entire Font above a short fixed grid and explains the future implementation at the bottom. Rename it **Common characters** until the full font is available. Show a large preview, Unicode name, copy and insert, recent characters and a clear hint when there is no caret.

**Interaction** — Label the grid Common characters while it contains a curated subset. Use arrow keys to browse and show the name, code point and font availability for the focused character. Without a caret keep Copy available and identify where insertion needs a text cursor.

**Acceptance test** — Find U+FB01 by name and insert it into the body text. Verify the caret follows one inserted character. Deselect the frame, copy the same character and confirm the story stays unchanged.

<details><summary>Visible labels and values</summary>

- Font · Newsreader Regular
- Find character or Unicode value
- Common characters
- Latin small ligature fi · U+FB01
- Font coverage · Available
- Recently used
- ½     —     ·     ©     ¶     €
- Insert places the character at the current caret.
- Copy
- Insert ﬁ

</details>

### 17.09 · Index

**References → Index** · `paged.index` · [Source · index-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/index-panel.tsx#L56)

> Screen `type-tables-index.png` (design archive): Type & Tables · Index — Selected text · “accordion fold” · p. 7

**Design rationale** — “Topic (Main:Sub)” requires learning a string convention. Use a topic path with suggestions and editable levels, show current folio and selected phrase, and separate Mark reference from Generate index. Preview the insertion destination and flag an existing generated index.

**Interaction** — Suggest existing topics as each level is entered. Resolve folios from anchored references after reflow. Generate previews the destination and offers to update the existing index rather than inserting a second one silently.

**Acceptance test** — Mark Accordion fold as a subtopic on page 7, then insert a page before it and regenerate. Confirm page 8 appears once under Paper techniques and only one generated index exists.

<details><summary>Visible labels and values</summary>

- References · Generate
- Main topic · Paper techniques
- Subtopic · Accordion fold
- Add another level
- Reference type · Current page
- Entry preview
- Paper techniques · 3 subtopics
- Accordion fold · 7, 18
- Generated index · pp. 94–95
- This adds page 7 to an existing entry.
- View index
- Mark reference

</details>

### 17.10 · Numbering list options

**Lists → Named lists** · `paged.numbering-list-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L808)

> Screen `type-tables-numbering-list-options.png` (design archive): Type & Tables · Numbering list options — Named lists · Workshop steps

**Design rationale** — Name and two continuity flags live apart from the list editor. Place them in **Named lists** under Bullets and numbering. Demonstrate the next number at a story break and explain when continuation across documents applies.

**Interaction** — Open from the named list in Bullets and numbering. Update the first number after a story break as the continuity draft changes. Keep document continuation unavailable outside a book and explain that dependency next to the switch.

**Acceptance test** — With three items in Prepare, turn Across stories off and on. Fold must preview 1, then 4. Cancel and verify no paragraph assignments or numbering settings changed.

<details><summary>Visible labels and values</summary>

- List name · Workshop steps
- Used by · 2 stories
- Continue numbering
- Across stories · On
- Across book documents · Off
- At the story break
- Story / First / Last · Prepare / 1 / 3 · Fold / 4 / 6
- Book continuation applies only to documents in the same ordered book.
- Affected pages · 8–11
- Cancel
- Save list

</details>

### 17.11 · Paragraph

**Properties → Paragraph** · `paged.paragraph` · [Source · paragraph-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/paragraph-panel.tsx#L192)

> Screen `type-tables-paragraph.png` (design archive): Type & Tables · Paragraph — Headline · Feature title

**Design rationale** — Alignment, four indents, drop caps, hyphenation, balancing, leading, single-word handling, keeps, span and rules share one column. Lead with style, alignment and spacing. Use an indent diagram with start/end semantics. Summarize active keeps, baseline and rules as compact editable lines. Connect wrapping failures to the debugger.

**Interaction** — Keep spacing next to alignment. Opening the indent diagram marks line start and end for the active writing direction. Mixed keep settings remain visible in the closed summary. Check breaks leads straight to the affected line in the typography debugger.

**Acceptance test** — Select two paragraphs with different keep settings. Set Space after to 12 pt. Both paragraphs must show the new spacing and retain their original individual keeps.

<details><summary>Visible labels and values</summary>

- Paragraph · Text wrap
- Align Left · Align Center · Align Right · Align Justify
- Indents and spacing
- Left indent 0 mm · Right indent 0 mm
- Space before 0 pt · Space after 12 pt
- Hyphenate · Off
- Baseline grid · Off
- Keep options · Next 2 lines
- First and last line · 0 mm
- Rules and drop caps · None
- Check breaks
- Edit style…

</details>

### 17.12 · Story status

**Story → Fit** · `paged.story-inspector` · [Source · mode-inspectors.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/mode-inspectors.tsx#L89)

> Screen `type-tables-story-status.png` (design archive): Type & Tables · Story status — A single sheet of paper… · pp. 6–9

**Design rationale** — A default tab says “coming soon” beside a real story count. Replace the body with the live selected-story detail already available elsewhere. Show the frame chain, fit, language, final frame, reflow policy and explicit **Allow up to N extra pages**. Keep the Stories list for locating another story.

**Interaction** — Show the selected story’s live fit and chain. Reveal the final out port in one action while keeping the story selected. Treat the extra-page limit as a separate stored preference. Only an explicit switch can enable automatic reflow.

**Acceptance test** — Change the allowance from two to three pages with automatic reflow off. Verify the page count stays at 96 and Show last port selects the final frame on page 9.

<details><summary>Visible labels and values</summary>

- Fit · Language · Reflow
- 23 words overset. The ending will be missing from print.
- 4 linked frames
- Frame / Page / Link · 1 / 6 / Feeds 2 · 2 / 7 / Feeds 3 · 3 / 8 / Feeds 4 · 4 / 9 / Overset
- Final frame · p. 9
- Language · English (UK)
- Reflow limits
- Add pages automatically · Off
- Allow up to · 2 extra pages
- The page limit takes effect when automatic reflow is on.
- Read story
- Show last port

</details>

### 17.13 · Table

**Properties → Table** · `paged.table` · [Source · table-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/table-panel.tsx#L312)

> Screen `type-tables-table.png` (design archive): Type & Tables · Table — Material prices · B3–C3 selected

**Design rationale** — The cell-selection hint is useful. On entry, split **Table**, **Row / column**, **Cell** and **Text**. Header and footer counters use local edits and span starts at 1 × 1. Treat unsupported reads as proposed values only. Name the affected range and content policy before a merge.

**Interaction** — Place the active range above four related views. Keep proposed merge dimensions distinct from the existing cell span. If imported header or span values cannot be read, show Unknown and require a deliberate proposal before any structural change.

**Acceptance test** — Open a table with two header rows, merge B3 and C3 and reopen the panel. Verify the two values and header depth, then undo and confirm both original cells return.

<details><summary>Visible labels and values</summary>

- Cell · Row / column · Table · Text
- Stock / B · Weight / C · Price · Cotton / 120 gsm / €0.42 · Kraft / 180 gsm / €0.58
- Header rows · 2
- Merge selected cells
- Rows 1 · Columns 2
- Keep contents · Both values · New line
- Cell style · Mixed
- Borders and insets · 2 mm
- The left cell’s formatting will apply to both values.
- Cancel
- Merge B3–C3

</details>

### 17.14 · Tabs

**Type → Tabs and ruler** · `paged.tabs` · [Source · tabs-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/concept/tabs-panel.tsx#L138)

> Screen `type-tables-tabs.png` (design archive): Type & Tables · Tabs — Body text · Column 2 · p. 6

**Design rationale** — The narrow ruler compresses a paragraph measure into the dock. Offer a ruler aligned to the selected column, plus a precise list of position, alignment and leader. Keep Add stop and keyboard movement in the list. Show the origin on a multi-column page.

**Interaction** — An expanded ruler sits above the selected text column and shares its origin with the numeric list. Arrow keys move the selected tab while the field reports the exact distance. Zoom changes screen coordinates only.

**Acceptance test** — Add a decimal stop at 35 mm in column two, move it one keyboard step and zoom to 200%. Its measured distance must remain unchanged by zoom. Undo returns it to 35 mm.

<details><summary>Visible labels and values</summary>

- Origin · Column 2 start
- Align ruler to column · On
- Tab stops
- Position / Align / Leader · 10 mm / Left / None · 35 mm / Decimal / Dots
- Edit decimal stop
- Position 35 mm · Align on Period (.)
- Leader · Dots
- Use the arrow keys to move the selected stop.
- Remove stop
- Add stop

</details>

### 17.15 · Text fields

**Properties → Field** · `paged.text-fields` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L890)

> Screen `type-tables-text-fields.png` (design archive): Type & Tables · Text fields — Stockists · Price · p. 90

**Design rationale** — Insert and Set value are both presented before there is a field. In the story show a named placeholder and its current value, then link it to a dataset or fixed value. Make **Edit this occurrence** distinct from editing a repeating field or template rule.

**Interaction** — At a plain caret offer insertion. On a field, show its name and resolved text and bind an edit to the selected occurrence even if text moves. Source opens the repeating rule separately and displays how many occurrences would change.

**Acceptance test** — Edit the second Price occurrence to €0.45, insert a paragraph before both prices and reflow. The second must retain €0.45 and the first must still resolve to €0.42.

<details><summary>Visible labels and values</summary>

- This occurrence · Source
- Paper stock · Price · Occurrence 2 of 6 in this story
- Dataset · Material prices
- Source value · €0.42
- Override this occurrence
- Value source · Fixed value
- Display value · €0.45
- Cotton paper · €0.45 per sheet
- The other five prices continue to read from the dataset.
- Use source
- Apply here

</details>

### 17.16 · Text frame

**Properties → Frame** · `paged.text-frame-options` · [Source · text-frame-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/text-frame-options-panel.tsx#L47)

> Screen `type-tables-text-frame.png` (design archive): Type & Tables · Text frame — Body text · Frame 1 of 4 · p. 6

**Design rationale** — Columns and gutter lead, while inset letters and baseline presets need interpretation. Use a miniature frame with linked or independent inset handles. Disable gutter with one column, and show how balance, first baseline, vertical alignment and auto-size affect story fit.

**Interaction** — Expose inside and outside on a facing spread and label physical edges in the frame preview. With one column, keep the gutter visible and inactive. Validate the remaining measure before applying columns or insets and show the effect on the last linked frame.

**Acceptance test** — Request three columns and increase the inside inset until the usable width is exhausted. Block the invalid change, preserve the last valid layout and focus the value that needs correction.

<details><summary>Visible labels and values</summary>

- Frame · Text · Story
- Columns
- Columns 2 · Gutter 5 mm
- Balance columns · On
- Insets
- Link all sides · Off
- Inside 6 mm · Outside 4 mm
- Top 3 mm · Bottom 3 mm
- First baseline · Ascent
- Vertical alignment · Top
- Auto-size · Off
- Show chain
- Preview fit

</details>

### 17.17 · Text variables

**Type → Variables** · `paged.text-variables` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L545)

> Screen `type-tables-text-variables.png` (design archive): Type & Tables · Text variables — Running header · p. 7

**Design rationale** — The empty state conflates an empty collection with a read failure. Separate unavailable, retry and **New variable**. Show definition, resolved value on this page and occurrences. Split inserting an occurrence from editing its shared definition.

**Interaction** — Separate placing a variable from changing the shared rule. Preview the actual running header on each side of the spread. An empty collection offers New variable, a failed read offers Retry, and an unavailable source states why it cannot resolve.

**Acceptance test** — Rename Section heading in the shared editor. Preview all 24 uses and check both header values before applying. Undo once and verify the original definition and occurrence links are intact.

<details><summary>Visible labels and values</summary>

- Insert · Definitions
- Find variable
- Section heading · First paragraph with Feature title
- Issue number · 04
- Current folio · 7
- Resolved on this spread
- Page 6 · Left · FIELDWORK   /   04
- Page 7 · Right · The shape of paper
- Section heading uses · 24 pages
- Changing the shared definition updates every occurrence.
- Edit definition…
- Insert

</details>

## 18 · Object and layout

Use one anchor and coordinate model across fields, tools and the inspector. Distinguish frame bounds, placed content, page geometry and spread operations.

[Align](#1801--align) · [Anchored object](#1802--anchored-object) · [Appearance](#1803--appearance) · [Artboards](#1804--artboards) · [Document setup](#1805--document-setup) · [Effects](#1806--effects) · [Frame fitting](#1807--frame-fitting) · [Generate image](#1808--generate-image) · [Guides](#1809--guides) · [Layout variants](#1810--layout-variants) · [Margins and columns](#1811--margins-and-columns) · [Master options](#1812--master-options) · [Master pages](#1813--master-pages) · [Navigator](#1814--navigator) · [Numbering and section options](#1815--numbering-and-section-options) · [Object](#1816--object) · [Object options](#1817--object-options) · [Page list](#1818--page-list) · [Pathfinder](#1819--pathfinder) · [Picture adjustments](#1820--picture-adjustments) · [Spreads](#1821--spreads) · [Stroke](#1822--stroke) · [Text wrap](#1823--text-wrap) · [Transparency](#1824--transparency)

### 18.01 · Align

**Properties → Align** · `paged.align` · [Source · align-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/align-panel.tsx#L162)

> Screen `object-layout-align.png` (design archive): Object & Layout · Align — 3 frames · Page 7

**Design rationale** — Selection, key object, margins, page and spread are good targets. With one object and Selection active, offer **Align to page** beside the two-object hint. Keep the existing reference highlight and unit-aware spacing. Preview final positions for distribution.

**Interaction** — Hover or focus a distribution button to see the new positions and gaps. Highlight the key object on the page. With one frame selected, offer alignment to the page or its margins.

**Acceptance test** — Set a 6 mm horizontal gap between three frames. The middle key stays at its original X and both edge gaps measure 6 mm.

<details><summary>Visible labels and values</summary>

- Align to · Key object
- Paper fold · Fixed reference · Page 7
- Align edges and centers
- Align Start Vertical · Align Center Vertical · Align End Vertical · Align Start Horizontal · Align Center Horizontal · Align End Horizontal
- Distribute
- Align Horizontal Distribute Center · Align Vertical Distribute Center · Align Horizontal Space Around · Align Vertical Space Around
- Use exact spacing · On
- Across 6 mm · Down 6 mm
- Two frames will move. The key stays put.
- Cancel
- Distribute

</details>

### 18.02 · Anchored object

**Properties → Anchor** · `paged.anchored` · [Source · anchored-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/concept/anchored-panel.tsx#L385)

> Screen `object-layout-anchored-object.png` (design archive): Object & Layout · Anchored object — Fold detail · Page 7

**Design rationale** — A short useful prompt shares the panel with a Partial badge and implementation notes. Give an ordinary selection **Anchor in story…** where supported. On an anchored object, show the marker, story, inline/custom behavior and the frame or line that offsets refer to. Preview spine-relative motion.

**Interaction** — Select the marker to reveal its paragraph. Inline and Above line show only their relevant controls. For an eligible unanchored frame offer Anchor in story and a caret preview before inserting the marker.

**Acceptance test** — Reflow paragraph 3 onto a left page. The 4 mm offset mirrors, the −2 mm baseline offset holds and Go to anchor selects the same marker.

<details><summary>Visible labels and values</summary>

- The shape of paper · Paragraph 3 · After “crease”
- Position · Custom
- Object point · Top left
- Offset from story
- Horizontal · Column edge
- Vertical · Line baseline
- X 4 mm · Y −2 mm
- Mirror across spine · On
- Moving to a left page reverses the horizontal offset.
- Lock position · Off
- Release
- Go to anchor

</details>

### 18.03 · Appearance

**Properties → Appearance** · `paged.appearance` · [Source · appearance-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/appearance-panel.tsx#L681)

> Screen `object-layout-appearance.png` (design archive): Object & Layout · Appearance — Folio badge · Page 6

**Design rationale** — A minimal empty prompt hides why this panel matters. Lead with a drawable stack of fills, strokes and effects for the selected item. Target a layer by click or keyboard, preview hide/show, and show the corresponding area on canvas. Link to Transparency for mask detail.

**Interaction** — Selecting a row isolates its contribution on the page. Arrow controls move the selected paint layer while retaining focus. Bypass visibility temporarily to compare the result without deleting the layer.

**Acceptance test** — Change the second stroke to 80% opacity, move it up by keyboard and undo once. Its original position and 80% opacity return while the paper stroke remains unchanged.

<details><summary>Visible labels and values</summary>

- Target · Object
- Paint order · Front to back
- Stroke · Paper · 0.5 pt
- Stroke · Vermilion · 2 pt
- Fill · Ink · 100%
- Drop shadow · 25%
- Arrow Up · Arrow Down · Copy · Trash2
- Visible · On
- Opacity · 80%
- Transparency · Normal
- Add fill
- Add stroke

</details>

### 18.04 · Artboards

**Pages → Artboards** · `paged.artboards` · [Source · artboards-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/artboards-panel.tsx#L114)

> Screen `object-layout-artboards.png` (design archive): Object & Layout · Artboards — Issue 04 · 3 artwork pages

**Design rationale** — A magazine produced 15 identically sized artboard rows, followed by Rearrange all. State the relationship to pages explicitly. Offer Artboards as a map view for drawing jobs, with names and size thumbnails. Put rearrangement in a preview that shows whether artwork travels with the boards.

**Interaction** — Each board identifies its publication page and size. Show board outlines and artwork independently during rearrangement. Apply the arrangement in one undo step.

**Acceptance test** — Preview two columns with a wide insert. Toggle artwork movement and cancel. All object coordinates, page order and export ranges match the original.

<details><summary>Visible labels and values</summary>

- Map · List
- Cover · Page 1 · 210 × 297 mm · Portrait
- Fold study · Page 7 · 210 × 297 mm · Portrait
- Insert · Page 25 · 420 × 297 mm · Landscape
- Rearrange preview
- Columns 2 · Gap 12 mm
- Move artwork with boards · On
- Only pasteboard positions change. Page order stays the same.
- Cancel
- Rearrange

</details>

### 18.05 · Document setup

**Wide publication setup** · `paged.document-setup` · [Source · document-setup-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/document-setup-panel.tsx#L191)

> Screen `object-layout-document-setup.png` (design archive): Object & Layout · Document setup — Fieldwork · Issue 04 · 96 pages

**Design rationale** — At 1,215 px and 30 controls this mixes units, facing pages, bleed, slug, appearance defaults and color policy. Open a wide **Publication setup** from the document name. Preview the spread with independent bleed and slug outlines. Link to one authoritative color policy editor. Label device preferences separately.

**Interaction** — Open Publication setup from the document name in a wide view. Use distinct labelled outlines for bleed and slug. Link to the shared color settings and keep personal ruler preferences outside publication defaults.

**Acceptance test** — Enable facing pages in a file with different left and right margins. Verify the review identifies remapped edges and leaves the working color profiles unchanged.

<details><summary>Visible labels and values</summary>

- Pages · Bleed &amp; slug · Defaults
- Page size · A4 · Portrait
- Width 210 mm · Height 297 mm
- Facing pages · On
- Binding · Left to right
- Bleed · 3 mm · Inside 0
- Slug · Bottom 10 mm
- Color settings · CMYK
- Changes affect all 96 pages. Review existing overrides before applying.
- Cancel
- Review changes

</details>

### 18.06 · Effects

**Appearance → Effects** · `paged.effects` · [Source · effects-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/effects-panel.tsx#L354)

> Screen `object-layout-effects.png` (design archive): Object & Layout · Effects — Headline · Feature title

**Design rationale** — The selection of Object, Stroke, Fill or Text defines what will change. Keep that target fixed above the effects stack. Replace dagger-marked blend options with named support states. Show enabled effects first, with add, bypass, compare and reset for the current target only.

**Interaction** — Keep the target above the stack during scrolling. Compare by temporarily bypassing effects on that target. Before applying, identify blends that the chosen output cannot reproduce.

**Acceptance test** — Reset the text shadow in a stroked frame. The stroke and fill effects retain their values and global light does not change.

<details><summary>Visible labels and values</summary>

- Target · Text
- Preview effects · On
- Drop shadow · Enabled
- Outer glow · Off
- Blend · Multiply
- Opacity · 25%
- Angle 120° · Distance 1 mm
- Blur 2 mm · Spread 0%
- Use global light · Off
- Multiply is available for this PDF preset.
- Reset shadow
- Add effect

</details>

### 18.07 · Frame fitting

**Properties → Picture** · `paged.frame-fitting` · [Source · frame-fitting-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/frame-fitting-panel.tsx#L98)

> Screen `object-layout-frame-fitting.png` (design archive): Object & Layout · Frame fitting — Paper fold · Picture frame · Page 7

**Design rationale** — Fit, Fill and Auto-fit describe similar but different actions. Show miniature before/after crops for **Fit whole image** and **Fill and crop**. Put the point of interest directly on the image and map it to the nine-point picker. Group persistent resize rules separately from one-time fitting.

**Interaction** — Preview each fit on the actual picture. Drag the focal point on the preview or choose its position with the nine-point picker. A one-time fit does not enable a future resize rule.

**Acceptance test** — Fit once with Auto-fit off and resize the frame. Then enable Auto-fit and resize twice. Only the latter two resizes refit around the chosen right-hand fold.

<details><summary>Visible labels and values</summary>

- Fit once
- Fill and crop · Cover the frame, trim top and bottom
- Fit whole image · Keep every edge visible
- Focal point · Right center
- When the frame changes
- Auto-fit · On
- Resize rule · Fill and crop
- Keep focal point · On
- Reset crop
- Fit now

</details>

### 18.08 · Generate image

**Insert → Generate** · `paged.generate-image` · [Source · generate-image-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/generate-image-panel.tsx#L84)

> Screen `object-layout-generate-image.png` (design archive): Object & Layout · Generate image — Paper fold · Existing picture · Page 7

**Design rationale** — “Fit the selected frame” can appear alongside copy promising a new frame. Show the actual destination, aspect ratio, existing-content policy and model readiness before the prompt. Tie **Generate preview** to an explicit Replace or Place decision and let the user cancel without losing their text.

**Interaction** — Retain the prompt if a model needs setup or the job is cancelled. A generated preview belongs to the original destination. If that frame changes, ask the designer to confirm the new destination before placement.

**Acceptance test** — Start a preview on page 7 and select a frame on page 8 before it finishes. Neither frame changes until the designer confirms the destination and places the result.

<details><summary>Visible labels and values</summary>

- Paper fold · 120 × 90 mm · Existing artwork
- Destination · Selected frame
- Shape · Match frame · 4∶3
- Local image model ready.
- Prompt
- Red accordion-folded paper on warm white stock, with light from the upper left and a soft shadow.
- Leave out · Letters, watermarks
- Preview first. Replace the picture or place a copy in a new frame.
- Cancel
- Generate preview

</details>

### 18.09 · Guides

**View → Guides** · `paged.guides` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L737)

> Screen `object-layout-guides.png` (design archive): Object & Layout · Guides — Spread 6–7 · 3 guides

**Design rationale** — The empty state conflates zero guides and unavailable data. Attach **Add guide**, drag-from-ruler instruction and **Guides and grid settings**. For existing guides, show page/spread, orientation, coordinate and lock, and highlight the matching line on focus.

**Interaction** — Focus highlights exactly one guide on the canvas. Drag from a ruler or use Add guide to set its scope. Distinguish an empty guide set from a document whose guides cannot be read.

**Acceptance test** — Change the page 7 vertical guide to 21 mm and switch rulers to points. The locked guide on page 6 remains at the equivalent of 18 mm.

<details><summary>Visible labels and values</summary>

- Page guides · Grid
- Page 6 · Vertical · 18 mm
- Page 7 · Vertical · 18 mm
- Spread · Horizontal · 42 mm
- Selected guide
- Relative to · Page 7
- Position · 18 mm
- Locked · Off
- Guide and grid settings · mm
- Remove
- Add guide

</details>

### 18.10 · Layout variants

**Pages → Variants** · `paged.variants` · [Source · variants-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/variants-panel.tsx#L126)

> Screen `object-layout-layout-variants.png` (design archive): Object & Layout · Layout variants — Fieldwork · Issue 04 · Library

**Design rationale** — The requirement to save first is clear but the panel gives no next action. Offer **Save to Library and create variant…**, explain storage, then show related layouts as scaled previews with size, source version and differences. Do not imply they update automatically unless linked.

**Interaction** — Show the source revision and separate shared changes from local decisions. For an unsaved publication offer Save to Library and create variant, with the destination visible before saving.

**Acceptance test** — Create Landscape, adjust its crop and edit Feature title in Print. Review shows the style difference and retains the local crop when only that style is applied.

<details><summary>Visible labels and values</summary>

- Layouts · Compare
- Print · Main · 210 × 297 mm · Revision 18
- Landscape · 297 × 210 mm · From revision 16
- Changes since revision 16
- Feature title style · On
- Paper fold picture · On
- Local crop · Keep
- Changes go to Landscape only after review.
- New variant
- Review changes

</details>

### 18.11 · Margins and columns

**Page setup → Margins** · `paged.margins-columns` · [Source · document-setup-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/document-setup-panel.tsx#L239)

> Screen `object-layout-margins-and-columns.png` (design archive): Object & Layout · Margins and columns — Page 7 · 1 of 96 pages

**Design rationale** — Page 1 is the initial target in the implementation. A selector also includes All pages and an unrelated master field. Default to the viewed page, allow pinning, support a range and show the live count. Display inside/outside only for facing pages. Put page size and master under their owning tasks.

**Interaction** — Start on the viewed page. Hold the edit target steady while a field has an unfinished value. A range updates the affected count, and facing pages use inside and outside edges.

**Acceptance test** — Type 4 mm in Gutter on page 7, scroll to page 8 and commit. Only page 7 changes. Deleting a pinned target disables Apply and explains why.

<details><summary>Visible labels and values</summary>

- Apply to · Current page · 7
- Pin to page 7 · On
- Margins
- Link all sides · Off
- Top 18 mm · Bottom 24 mm
- Inside 22 mm · Outside 18 mm
- Columns
- Count 3 · Gutter 4 mm
- Three columns fit at 54 mm each.
- Cancel
- Apply to page 7

</details>

### 18.12 · Master options

**Masters → Definition** · `paged.master-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L847)

> Screen `object-layout-master-options.png` (design archive): Object & Layout · Master options — B · Feature · Used on 12 pages

**Design rationale** — The same screen offers Rename and an editable Name. Consolidate into master details with one inline name, size, base, thumbnail, usage and replacement options. Keep **Create from this spread** close by. Require the exact dependency count for Delete.

**Interaction** — Edit the name in one place. Opening deletion lists every dependent page and any derived masters. Preview a replacement and show which local overrides can be preserved before enabling removal.

**Acceptance test** — Replace B with A on 12 pages, keeping four overrides. One undo restores B, its assignments and the four local edits.

<details><summary>Visible labels and values</summary>

- Name · Feature
- Prefix · B
- Based on · A · Editorial
- Page size · A4 · 2 pages
- Usage
- Assigned pages · 12
- Local overrides · 4
- Replace or delete · 12 pages
- Cancel
- Save master

</details>

### 18.13 · Master pages

**Pages → Masters** · `paged.master-pages` · [Source · master-pages-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/master-pages-panel.tsx#L50)

> Screen `object-layout-master-pages.png` (design archive): Object & Layout · Master pages — Pages 1, 6–9 · 5 selected

**Design rationale** — “A · 1 page” describes the master’s own size and can be mistaken for usage. Show usage explicitly, for example **A · single page · used on 12 of 15 pages**. Add spread miniatures and highlight affected pages in the map. Give Apply a target range and an override policy.

**Interaction** — Selecting a master highlights existing uses in the page map. Keep usage separate from the proposed range. Show exceptions by page and let the designer revise the range before applying.

**Acceptance test** — Select the cover and pages 6–9 for B. After accepting the four-page scope, page 1 keeps C and every existing override on pages 6–9 survives.

<details><summary>Visible labels and values</summary>

- Masters · Pages
- Find master
- A · Editorial · 2 pages · Used on 80 pages
- B · Feature · 2 pages · Used on 12 pages
- C · Cover · Single page · Used on 4 pages
- Apply B · Feature
- Page range · 1, 6–9
- Preserve local overrides · On
- Page 1 is a single cover. Skip it and apply to four facing pages.
- Details
- Apply to 4 pages

</details>

### 18.14 · Navigator

**Zoom → Overview** · `paged.navigator` · [Source · zoom-navigator-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/zoom-navigator-panel.tsx#L117)

> Screen `object-layout-navigator.png` (design archive): Object & Layout · Navigator — Overview and zoom · Spread 6–7

**Design rationale** — The miniature with zoom duplicates footer controls while its name suggests page management. Rename **Overview and zoom**. Keep the draggable viewport, add keyboard panning and offer quick fits for page, spread and selection. Offer as a temporary popover at high zoom.

**Interaction** — Open Overview and zoom from the footer. The highlighted rectangle follows the canvas in both directions. While it has focus, arrow keys pan only the view. Escape dismisses the popover and returns focus.

**Acceptance test** — With the headline selected at 400%, pan across the spread using the keyboard. Previous view restores the original position, zoom and text selection.

<details><summary>Visible labels and values</summary>

- Zoom · 400%
- Zoom Out · Zoom In · Maximize2 · Scan
- Fit to view
- Current page · 7
- Spread · 6–7
- Selection · Headline
- Drag the view rectangle or use the arrow keys to pan.
- Fit selection
- Previous view

</details>

### 18.15 · Numbering and section options

**Pages → Sections** · `paged.section-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L666)

> Screen `object-layout-numbering-and-section-options.png` (design archive): Object & Layout · Numbering and section options — Features · Physical page 6

**Design rationale** — “No numbering sections” leaves a reader stranded. Attach **Start section on page 6** to the page row and open these details there. Preview first, previous and next folios and show physical page numbers alongside duplicated labels.

**Interaction** — Start a section from a page row so the physical target is explicit. Preview both sides of the break before applying. If two labels coincide, pair each with its physical page wherever it can be chosen.

**Acceptance test** — Restart at 1 on page 6 after Roman front matter. Searching for F–1, jumping to it and exporting that folio all resolve to physical page 6.

<details><summary>Visible labels and values</summary>

- Section · Features
- First page · 6
- Number format · 1, 2, 3, …
- Restart numbering · On
- Start at · 1
- Prefix · F–
- Include prefix in folios · On
- Folio preview
- Page / Section / Folio · 5 / Opening / v · 6 / Features / F–1 · 7 / Features / F–2
- Physical page numbers stay fixed.
- Cancel
- Start section

</details>

### 18.16 · Object

**Properties → Object** · `paged.object-transform` · [Source · object-transform-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-transform-panel.tsx#L151)

> Screen `object-layout-object.png` (design archive): Object & Layout · Object — Transform · Folio badge · Page 6

**Design rationale** — The standalone panel exposes position, size, opacity, scale and rotation under a vague title. Rename **Transform**. The inner dimensions and page-aligned bounds need distinct labels. Share the pivot with Properties and the control bar. Offer a working aspect lock or omit the dead icon.

**Interaction** — Use Transform as the visible name. The toolbar and inspector share the same pivot, coordinates and proportion lock. Show page-aligned bounds as a readout separate from editable object dimensions.

**Acceptance test** — Rotate a 40 × 20 mm rectangle 90° around its center. The center stays at 58, 42 mm. Its local size is unchanged and its page bounds become 20 × 40 mm.

<details><summary>Visible labels and values</summary>

- Pivot · Center
- X 58 mm · Y 42 mm
- Object size
- Width 40 mm · Height 20 mm
- Lock proportions · On
- Rotation 90° · Scale 100%
- Flip Horizontal · Flip Vertical · Rotate Ccw · Rotate Cw
- Page bounds · 20 × 40 mm
- Appearance · 100% opacity
- Reset scale
- Reset rotation

</details>

### 18.17 · Object options

**Object → Details** · `paged.object-options` · [Source · object-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panel.tsx#L153)

> Screen `object-layout-object-options.png` (design archive): Object & Layout · Object options — Folio badge · Page 6

**Design rationale** — A 1,308 px stack exposes name, layer, style, four corner pairs, dash controls and more. Put identity and style first. Replace eight independent corner rows with a diagram plus link/unlink. Link stroke and gradient controls to the shared editors. Hide empty blocks when nothing is targeted.

**Interaction** — Use the corner diagram to choose a single corner. Show the common value before linking unequal corners. Stroke and gradient summaries open the shared editors with this object still targeted.

**Acceptance test** — Change only the upper-left radius to 3 mm. Toggle linking, confirm the preview and undo. The upper-left radius stays at 3 mm and the other corners regain their prior values.

<details><summary>Visible labels and values</summary>

- Name · Folio badge
- Layer · Furniture
- Object style · Section marker
- Corners
- Edit corner · Top left
- Type Round · Radius 3 mm
- Link corners · Off
- Linking will copy 3 mm to the other three corners.
- Stroke · Vermilion · 2 pt
- Gradient · None
- Reset
- Apply corners

</details>

### 18.18 · Page list

**Pages → List** · `paged.pages-list` · [Source · pages-list-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/pages-list-panel.tsx#L77)

> Screen `object-layout-page-list.png` (design archive): Object & Layout · Page list — 96 pages · Viewing 7 · Selected 8

**Design rationale** — Clicking a row navigates and toggles selection. Scrolling elsewhere can leave the edit target behind. Turn it into the map’s list view with separate indicators for viewed page and selected pages. Keep duplicate, move, insert and delete commands beside a named target. Explain refusal and maintain selection on failure.

**Interaction** — Click the title to navigate and use the checkbox for selection. Scrolling changes only the eye indicator. Page actions name their target. Failed actions leave that selection intact and explain the refusal.

**Acceptance test** — Select page 8, scroll to page 7 and duplicate. The new page follows 8. In a one-page file deleting the final page is unavailable in both the list and the menu.

<details><summary>Visible labels and values</summary>

- List · Thumbnails · Spreads
- Go to page or section
- Features
- 6 · Feature opener · B
- 7 · Paper fold · Viewing
- 8 · Fold studies · Selected
- 9 · Process · B
- Actions on page 8
- Insert after · Page 8
- File Plus · Copy · Arrow Up · Arrow Down · Trash2
- Go to 8
- Duplicate page 8

</details>

### 18.19 · Pathfinder

**Draw → Pathfinder** · `paged.pathfinder` · [Source · pathfinder-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/pathfinder-panel.tsx#L238)

> Screen `object-layout-pathfinder.png` (design archive): Object & Layout · Pathfinder — 2 overlapping paths · Page 7

**Design rationale** — Twenty-eight controls mix shape Boolean operations, path editing and conversions. Start with four primary results shown on the actual overlapping shapes, then expose Divide and other operations in a gallery. Separate anchor editing from multi-object actions. Indicate the front object and which style survives.

**Interaction** — Preview each result using the selected paths. Name the surviving style and spell out subtraction order. Keep anchor editing and conversion away from multi-path operations.

**Acceptance test** — Reverse the stacking order before subtraction. The preview changes shape and fill. Cancel preserves both original paths and their live effects.

<details><summary>Visible labels and values</summary>

- Combine · Edit path · Convert
- Front · Fold tip · Vermilion
- Back · Fold base · Ink
- Result
- Union · Both shapes
- Subtract · Front − back
- Intersect · Overlap
- Exclude · Outer areas
- More operations · Divide, trim…
- Keeps the front path’s vermilion fill.
- Cancel
- Subtract

</details>

### 18.20 · Picture adjustments

**Picture → Adjustments** · `paged.picture-adjustments` · [Source · picture-adjustments-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/picture-adjustments-panel.tsx#L832)

> Screen `object-layout-picture-adjustments.png` (design archive): Object & Layout · Picture adjustments — 2 pictures · Pages 6–7

**Design rationale** — Add, preset, reset and image-editor entry compete before any valid picture. Offer Select or Place when empty. With multiple stacks, move the difference warning above all actions. Provide **Append to each** and an explicit **Replace all stacks…**. Keep comparison and reset per adjustment.

**Interaction** — Keep each picture’s corrections visible before a batch edit. Compare or reset the pending adjustment alone. Replacing stacks requires a separate preview of exactly which corrections would be discarded.

**Acceptance test** — Append +0.25 EV to both pictures. Paper fold retains two existing adjustments, Detail retains one, and one undo removes only the two new exposures.

<details><summary>Visible labels and values</summary>

- The pictures have different adjustments. Appending keeps both stacks.
- Paper fold · Page 7 · Curves, sharpen
- Detail · Page 6 · Hue and saturation
- New adjustment
- Adjustment · Exposure
- Exposure · +0.25 EV
- Compare with original · Off
- Replace both stacks… · Review
- Reset value
- Append to each

</details>

### 18.21 · Spreads

**Pages → Spreads** · `paged.spreads` · [Source · spreads-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/spreads-panel.tsx#L44)

> Screen `object-layout-spreads.png` (design archive): Object & Layout · Spreads — Spread 6–7 · Left to right

**Design rationale** — A homogeneous list of page and object counts does little for a designer deciding where to work. Use a paired thumbnail map with binding direction, section, folio, issue badges and spread fit. Summarize exceptional sizes or detached pages. Keep counts available on demand.

**Interaction** — Pair miniatures according to binding direction. A warning badge leads to the affected item, while the spread title fits its actual page arrangement. Keep object counts available on demand.

**Acceptance test** — Navigate from the cover to 6–7 and then to a wide insert. Fit includes all page edges each time. Previous view restores the exact former zoom and position.

<details><summary>Visible labels and values</summary>

- Spreads · List · Masters
- Features
- 6–7 · The shape of paper · Facing pages · B · Feature
- 8–9 · Fold studies · Facing pages · 1 overset story
- 10–11 · Process · Facing pages · A · Editorial
- Other arrangements · Cover, insert
- Objects on 6–7 · 18
- Fit spread on navigation · On
- Previous view
- Fit spread

</details>

### 18.22 · Stroke

**Appearance → Stroke** · `paged.stroke` · [Source · stroke-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/stroke-panel.tsx#L35)

> Screen `object-layout-stroke.png` (design archive): Object & Layout · Stroke — Folio badge · Vermilion stroke

**Design rationale** — Cap and join symbols, dash controls and gap fields are all treated as peers. Lead with weight, color and a rendered stroke sample. Reveal arrows only for open paths, gap color when relevant, and a single dash editor. Replace implementation-style accessible names with ordinary terms.

**Interaction** — Render the current line at actual weight alongside a magnified sample. Reveal gap color only for dashed patterns and arrowheads only on open paths. Keep None distinct from an explicit zero weight.

**Acceptance test** — Set a 6 pt dash and 3 pt paper gap. Switch to solid and back. The pattern and gap color return, and the closed badge never offers arrowheads.

<details><summary>Visible labels and values</summary>

- Weight 2 pt · Tint 100%
- Color · Vermilion
- Align · Inside
- Line style · Dashed
- Repeating pattern
- Dash 6 pt · Gap 3 pt
- Gap color · Paper
- Cap · Round
- Join · Round
- Dash options · Fit corners
- Reset
- Save pattern

</details>

### 18.23 · Text wrap

**Properties → Wrap** · `paged.text-wrap` · [Source · text-wrap-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/text-wrap-panel.tsx#L36)

> Screen `object-layout-text-wrap.png` (design archive): Object & Layout · Text wrap — Paper fold · Page 7

**Design rationale** — Modes and offsets sit apart from the resulting text flow. Show the wrap contour on the page and let offsets be linked or independent. Explain boundary, alpha and saved-path options only for eligible images. Identify which stories reflowed or became overset.

**Interaction** — Draw the actual contour and its offsets over the page. Offer alpha and saved paths only when available. Recompose affected stories before commitment and make the first new overflow directly reachable.

**Acceptance test** — Invert the contour on a picture with a hole. Inspect the inner edge and both columns. Reverting restores the original line breaks and clears only the new overflow.

<details><summary>Visible labels and values</summary>

- Wrap around · Object shape
- Contour · Alpha channel
- Wrap side · Both sides
- Include inside edges · On
- Invert contour · Off
- Link offsets · Off
- Top 3 mm · Bottom 4 mm
- Left 3 mm · Right 3 mm
- One story reflowed. Two lines now overflow on page 8.
- Revert
- Review overflow

</details>

### 18.24 · Transparency

**Appearance → Transparency** · `paged.transparency` · [Source · transparency-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/transparency-panel.tsx#L273)

> Screen `object-layout-transparency.png` (design archive): Object & Layout · Transparency — Paper fold · Page 7

**Design rationale** — The short opacity, blend and mask panel is useful as a specialist view. Use the same target selector as Effects and Appearance. Keep the mask thumbnail beside the target preview. When Make mask is disabled, show “Select two eligible paths. The top one becomes the mask.”

**Interaction** — Keep the artwork and mask previews together. Mark the current edit target in both the panel and toolbar. Without a mask, explain that the upper of two eligible paths becomes the mask.

**Acceptance test** — Enter mask editing, invert the mask and exit. Paper fold is selected again. Effects, Appearance and Transparency all report Multiply at 85% on the object.

<details><summary>Visible labels and values</summary>

- Target · Object
- Blend · Multiply
- Opacity · 85%
- Opacity mask
- Fold silhouette · Linked to Paper fold
- Mode · Luminosity
- Clip to mask · On
- Invert mask · Off
- Editing the mask leaves the picture in place.
- Release mask
- Edit mask

</details>

## 19 · Color and swatches

Identify text, object, fill, stroke and defaults before exposing color channels. Editing a named swatch may affect many uses. Keep preview separate from conversion.

[Color](#1901--color) · [Color group options](#1902--color-group-options) · [Color groups](#1903--color-groups) · [Color settings](#1904--color-settings) · [Color wheel](#1905--color-wheel) · [Gradient options](#1906--gradient-options) · [Gradients](#1907--gradients) · [Ink manager](#1908--ink-manager) · [Swatch options](#1909--swatch-options) · [Swatches](#1910--swatches) · [Theme](#1911--theme)

### 19.01 · Color

**Fill and stroke picker** · `paged.color` · [Source · color-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/color-panel.tsx#L128)

> Screen `color-color.png` (design archive): Color · Color — Headline · 4 words

**Design rationale** — The panel combines swatch, tint, a second tint readout, five color modes, hex, Apply and Add to Swatches. Keep the useful no-selection warning. Put **Object fill / Stroke / Text / New object default** on the first line. Show one model at a time, before/after chips and independent Apply and Save color actions.

**Interaction** — Keep a draft in its original color model. Preview the mix on the selected words. Saving a swatch is independent of applying the fill, and changing the selection pauses the preview.

**Acceptance test** — Switch from CMYK to RGB and back, then deselect the headline. Verify that all four percentages survive and that the next text frame still uses Black.

<details><summary>Visible labels and values</summary>

- Text fill · Text stroke · Frame
- Color model · CMYK
- Cyan 0% · Magenta 84%
- Yellow 92% · Black 4%
- On the page
- Before · Black · Process · 100% K
- After · Red mix · Process · custom mix
- Preview on selection · On
- New object default · Black
- Save color…
- Apply to text

</details>

### 19.02 · Color group options

**Swatches → Group** · `paged.color-group-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L784)

> Screen `color-color-group-options.png` (design archive): Color · Color group options — Swatches · Group details

**Design rationale** — The panel is a full dock for a name and a list of members and has an inert empty state. Edit them in a Swatches group drawer. Provide **Add swatches…** with multiselect and a preview. Remove from group must be visually distinct from deleting a color.

**Interaction** — Open group details from Swatches. Multi-select colors to add or remove in a single change. Keep Delete swatch in the definition editor, where the effects on artwork can be reviewed.

**Acceptance test** — Remove Vermilion from Paper tones and reopen the publication. Find Vermilion under All swatches and verify its eight uses are unchanged.

<details><summary>Visible labels and values</summary>

- Group name · Paper tones
- #bb201f · #820f11 · #e43420 · #fa7250 · #efa463 · #f2d69f
- 6 swatches
- Oxblood · 2 uses
- Vermilion · 8 uses
- Scarlet · 4 uses
- Coral · 3 uses
- 2 more colors · Peach, Straw
- Add swatches…
- Removing a color here keeps it in the document.
- Done
- Remove from group

</details>

### 19.03 · Color groups

**Swatches → Groups** · `paged.color-groups` · [Source · color-groups-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/color-groups-panel.tsx#L145)

> Screen `color-color-groups.png` (design archive): Color · Color groups — Issue 04 · 3 groups

**Design rationale** — The empty state offers New group, while membership belongs elsewhere. Turn groups into collapsible sections of Swatches. Support moving selected colors, naming, counts and filtering. Preserve a list view for managing many palettes and a safe **Ungroup colors** action.

**Interaction** — Expand a group in place to work with its colors. Searching for a swatch reveals its group. Move the current selection by dragging or choosing Move, with a named destination.

**Acceptance test** — Create a group from three selected colors, rename it Coastal highlights, reopen the file and search for one member. The search reveals the renamed group and its count of three.

<details><summary>Visible labels and values</summary>

- Groups · All swatches · Libraries
- Find a group or color
- Paper tones · 6
- #820f11 · #bb201f · #e43420 · #fa7250 · #efa463 · #f2d69f
- Coastal · 6
- #162d3f · #1f5a67 · #4f8e93 · #a6c5cc · #b0ae93 · #657453
- Neutrals · 6 colors
- 3 swatches selected · Move…
- Ungroup keeps all colors available in Swatches.
- Ungroup
- New from selection

</details>

### 19.04 · Color settings

**Publication setup → Color** · `paged.color-settings` · [Source · color-settings-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/color-settings-panel.tsx#L87)

> Screen `color-color-settings.png` (design archive): Color · Color settings — Issue 04 · Publication setup

**Design rationale** — Working spaces, proof simulation and ICC registration are tightly coupled in a small form. “Document default / naive” is poor production guidance. Show **Use document profile · [actual name]** or **No profile · approximate preview**, then Working space, Simulate and Output intent as related but distinct choices. Show the effective profile, source and rendering intent, preserving other settings on each update.

**Interaction** — Resolve the document default to a profile name and show its source. If the file has no profile, label the preview approximate. Keep simulation controls separate from the profiles written to output.

**Acceptance test** — Change the working CMYK profile, turn proof simulation on and off, then reopen settings. Check the original RGB profile, rendering intent and export intent.

<details><summary>Visible labels and values</summary>

- Working spaces · Proof · Output
- Document profiles
- RGB · sRGB IEC61966-2.1
- CMYK · PSO Coated v3
- Profile source · Document
- Rendering intent · Relative colorimetric
- Black point compensation · On
- Proof simulation · Off
- Output intent · PSO Coated v3
- Changing the preview leaves the output intent in place.
- Add profile…
- Apply settings

</details>

### 19.05 · Color wheel

**Color → Harmony** · `paged.color-wheel` · [Source · color-wheel-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/color-wheel-panel.tsx#L39)

> Screen `color-color-wheel.png` (design archive): Color · Color wheel — Color · Headline text fill

**Design rationale** — The harmony geometry and swatch chips are worth keeping. A single click copies and a double-click adds, two different side effects. Let focus or hover preview, click select, and explicit Copy or Save harmony commit. Show gamut or conversion caveats when taking a digital harmony into a print job.

**Interaction** — Move among harmony points with the arrow keys or edit the base value directly. Selection previews one color. Copy and Save are separate actions, and the proof warning opens the simulated color beside the source.

**Acceptance test** — Create this triad by keyboard and save it as Fold triad twice. Verify the group offers reuse of existing swatches, contains three colors and returns focus to the headline fill.

<details><summary>Visible labels and values</summary>

- Harmony · Mix · Saved
- Harmony rule · Triadic
- Base color · #E43420
- 3 colors
- Signal red · #E43420
- Leaf · #20E434
- Ultramarine · #3420E4
- Leaf falls outside the proof profile. Preview its print equivalent before saving.
- Copy hex
- Save harmony…

</details>

### 19.06 · Gradient options

**Gradient → Selected stop** · `paged.gradient-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L612)

> Screen `color-gradient-options.png` (design archive): Color · Gradient options — Fold shadow · Shared definition

**Design rationale** — It duplicates New from Gradients and exposes Delete before a usable gradient exists. Make this the definition editor behind **Edit gradient**, with a stop strip, named swatches, position, midpoint and affected-object count. Keep local angle and length separate from the shared definition.

**Interaction** — Select a stop on the ramp to change its swatch, position and transition to the next stop. Step between affected pages with the same draft active. Cancel restores the shared definition everywhere.

**Acceptance test** — Move stop 2 to 48%, update the gradient and undo once. Check all four pages revert together and each keeps its placement angle.

<details><summary>Visible labels and values</summary>

- Gradient name · Fold shadow
- Type · Linear
- Stop 2 of 3
- Swatch · Vermilion
- Position 48% · Midpoint 50%
- 4 uses on 4 pages · Review all placements
- Preview all uses · On
- Angle and length belong to each placement.
- Cancel
- Update gradient

</details>

### 19.07 · Gradients

**Fill → Gradients** · `paged.gradients` · [Source · gradients-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/gradients-panel.tsx#L43)

> Screen `color-gradients.png` (design archive): Color · Gradients — Fold shadow · Page 7

**Design rationale** — Angle and length occupy space even with no gradients. Start with a visible ramp and **Create from fill**. On selection expose the on-page start and end handles beside precise angle, length and reverse. Show whether the selected ramp is shared.

**Interaction** — Moving the start and end handles updates the numbers in place. Enter a precise length to keep the start fixed and extend the opposite end. Editing stops opens the shared definition with its usage count.

**Acceptance test** — Set the length to 72 mm and angle to 24° on page 7. Check the handle positions, then inspect another use of Fold shadow and confirm its original geometry.

<details><summary>Visible labels and values</summary>

- Placement · Definition
- Fill · Fold shadow
- Shared gradient · 4 uses
- On this object
- Angle 24° · Length 72 mm
- Reverse direction · Off
- Show handles on page · On
- Create from fill…
- Edit stops…
- Apply placement

</details>

### 19.08 · Ink manager

**Check → Inks** · `paged.ink-manager` · [Source · ink-manager-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/ink-manager-panel.tsx#L59)

> Screen `color-ink-manager.png` (design archive): Color · Ink manager — Output only · Issue 04

**Design rationale** — The scope explanation at the bottom is excellent. Move **Output only** beside the title. Name each process and spot ink with plate preview, alias and conversion destination. Keep the Lab interpretation option near affected spot inks. Link to Separations and flag alias collisions before applying.

**Interaction** — Preview the effective plate count while selecting an alias. Prevent circular references and name the conflicting plates. Opening Separations isolates the destination plate without changing document swatches.

**Acceptance test** — Alias Fold red 2 to Fold red. Verify five plates in Separations, both red objects on one plate and two distinct swatches in the publication.

<details><summary>Visible labels and values</summary>

- Plates · Separations
- Process inks
- Cyan · Magenta · Yellow · K · 4 plates
- Spot inks
- Fold red · Own plate
- Fold red 2 · Alias
- Output plate · Fold red
- Convert this ink to process · Off
- Use standard Lab values for spots · On
- 6 plates → 5 plates. Both red inks share one output plate.
- Preview
- Apply aliases

</details>

### 19.09 · Swatch options

**Swatches → Definition** · `paged.swatch-options` · [Source · object-options-panels.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/object-options-panels.tsx#L391)

> Screen `color-swatch-options.png` (design archive): Color · Swatch options — Vermilion · Document swatch

**Design rationale** — The empty picker and “no editable swatches” do not explain why Black is locked. Use an editor attached to the selected swatch. Label reserved colors, offer Duplicate, show type, channels, tint and number of uses. Offer a replacement when deleting an in-use color.

**Interaction** — Show where a definition is used before editing its channels. Reserved swatches explain the lock and offer Duplicate. Resolve name collisions against the stored swatch identity before updating any artwork.

**Acceptance test** — Duplicate reserved Black and rename the copy. Edit its channels, then verify the original Black stays locked and objects using it retain 100% K.

<details><summary>Visible labels and values</summary>

- Name · Vermilion
- Ink type · Process
- Color model · CMYK
- Cyan 0% · Magenta 84%
- Yellow 92% · Black 4%
- Usage
- 8 uses on 4 pages · Review artwork and tints
- Preview on all uses · On
- Remove and replace · Choose color
- Duplicate
- Update 8 uses

</details>

### 19.10 · Swatches

**Swatches browser** · `paged.swatches` · [Source · swatches-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/swatches-panel.tsx#L480)

> Screen `color-swatches.png` (design archive): Color · Swatches — Headline · 4 words

**Design rationale** — Two Swatches headings precede a short Fill picker and another color list. Combine them into one searchable list or grid with an obvious active Fill or Stroke destination. Show spot, process, gradient and registration identity beyond color. Keep bundled libraries beside Import and **New from selection**.

**Interaction** — Keep one color browser and make the destination explicit. The frame tab offers fill and stroke separately. On deselection, require an explicit choice to edit a default. Names and ink types remain available in grid and list views.

**Acceptance test** — Select the four headline words, switch to Text stroke and apply Fold red. The text fill stays Black and the frame fill, frame stroke and new object defaults remain unchanged.

<details><summary>Visible labels and values</summary>

- Text fill · Text stroke · Frame
- Black · Process · CMYK · 100% K
- Tint · 100%
- Find a swatch
- #151618 · #44403e · #8f8683 · #cbc3be · #f5eee4 · #fffef9 · #820f11 · #bb201f · #e43420 · #fa7250 · #efa463 · #f2d69f · #162d3f · #1f5a67 · #4f8e93 · #a6c5cc · #b0ae93 · #657453 · #693954 · #a85874
- Document colors
- Fold red · Spot
- Fold shadow · Gradient
- Registration · All plates
- Libraries and import · Browse
- Groups
- New from selection

</details>

### 19.11 · Theme

**Publication setup → Theme** · `paged.theme` · [Source · theme-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/theme-panel.tsx#L169)

> Screen `color-theme.png` (design archive): Color · Theme — Document theme · Issue 04

**Design rationale** — The Office preset and many slot selectors look like application theming. Rename to **Document theme**. Display a compact palette preview first, then expand slot mappings. Mark unsupported spot assignments with the reason and show which linked tints will change.

**Interaction** — Identify the publication in the title and preview the proposed palette on linked objects. Expand a slot to see its affected tints and styles. Preserve spot definitions and the editor’s appearance.

**Acceptance test** — Preview a second theme, cancel, then apply it. Verify the six linked tints update only after applying, while Fold red and the editor theme stay fixed.

<details><summary>Visible labels and values</summary>

- Theme · Fieldwork
- #151618 · #fffef9 · #820f11 · #bb201f · #e43420 · #fa7250 · #44403e · #8f8683
- Linked colors
- Accent 1 · Vermilion
- Accent 2 · Coral
- Other theme slots · 10 slots
- Fold red stays fixed · Spot inks cannot follow a theme slot.
- Style fonts
- Headings Newsreader · Body Source Serif 4
- The preview affects 6 linked tints and 3 text styles.
- Cancel
- Apply theme

</details>

## 20 · Interactive and reading order

Follow stable destinations through edits. Provide an accessible ordering list and report missing anchors before publishing.

[Articles](#2001--articles) · [Bookmarks](#2002--bookmarks) · [Cross-references](#2003--cross-references) · [Hyperlinks](#2004--hyperlinks)

### 20.01 · Articles

**Reading order → Articles** · `paged.articles` · [Source · articles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/articles-panel.tsx#L38)

> Screen `interactive-articles.png` (design archive): Interactive · Articles — The shape of paper · pp 6–7

**Design rationale** — The empty state explains the effect on accessible PDF reading order, an excellent start. Add an ordered preview of included content, indicate unassigned frames and show numbered overlays on request. Expose available creation or import routes beside the explanation.

**Interaction** — Selecting a row highlights the frame and its number. The insertion line follows the selected row. Moving a row changes the reading sequence without moving artwork or changing its stacking order.

**Acceptance test** — Add Side caption after Main story with the keyboard. In a tagged PDF, both columns precede the caption and Paper fold follows it.

<details><summary>Visible labels and values</summary>

- Reading order · All articles
- Use article order in tagged PDF · On
- Show numbers on the spread · On
- Read in this order
- 1  Headline · p 6
- 2  Main story · 2 columns
- 3  Paper fold · p 7
- Arrow Up · Arrow Down · Eye · Trash2
- Outside the article
- Side caption · p 7 · Add after Main story
- Preview order
- Add caption

</details>

### 20.02 · Bookmarks

**References → Bookmarks** · `paged.bookmarks` · [Source · bookmarks-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/bookmarks-panel.tsx#L53)

> Screen `interactive-bookmarks.png` (design archive): Interactive · Bookmarks — Issue 04 · 14 destinations

**Design rationale** — An empty sentence does little for someone trying to create navigation. Offer **Bookmark this view** or the matching Insert command. Show a hierarchical outline, destination folio and unresolved state. Keep PDF inclusion visible with a direct route to the export option.

**Interaction** — Bookmark view uses the current heading as an editable name. Reveal a broken destination to choose a replacement without losing its label or children. The inclusion checkbox updates the current PDF job.

**Acceptance test** — Move page 6 to position 10 and export. The bookmark in both outlines opens the original feature at page 10. Deleting its page flags the destination as missing.

<details><summary>Visible labels and values</summary>

- Find a bookmark or page
- Include bookmarks in PDF · On
- Issue 04
- Contents · p 3
- Features · 6 entries
- The shape of paper · p 6
- Print and pigment · p 18
- Studio visit · Missing
- Destination
- View · Fit page 6
- This bookmark follows the page when it moves.
- Go to page
- Bookmark view

</details>

### 20.03 · Cross-references

**References → Cross-references** · `paged.cross-references` · [Source · cross-references-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cross-references-panel.tsx#L125)

> Screen `interactive-cross-references.png` (design archive): Interactive · Cross-references — Source · Contents, p 3

**Design rationale** — A name field, destination creation and insertion all share one panel. Separate **Mark destination here** from **Refer to…** with a searchable target and inline result such as “see page iv”. Preserve the original insertion point while browsing targets.

**Interaction** — Preview visits the heading with a return action. Insertion restores the saved source position and writes a linked page number. Mark destination is a separate action available at a text cursor.

**Acceptance test** — Preview page 6, insert at page 3 and repaginate the heading to page 8. Refresh changes the rendered number to 8 and retains the prefix and surrounding text.

<details><summary>Visible labels and values</summary>

- Refer to · Mark destination
- Search headings and destinations
- Feature headings
- The shape of paper · Heading · p 6
- Print and pigment · Heading · p 18
- Insert as · Page number
- Prefix · see page
- Result at the cursor
- see page 6
- Your insertion point stays on page 3.
- Preview
- Insert reference

</details>

### 20.04 · Hyperlinks

**References → Hyperlinks** · `paged.hyperlinks` · [Source · hyperlinks-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/hyperlinks-panel.tsx#L66)

> Screen `interactive-hyperlinks.png` (design archive): Interactive · Hyperlinks — Main story · 2 words, p 6

**Design rationale** — The empty panel offers no creation path. Link directly to Insert, seed link text from the selected range and distinguish visible text, URL and internal target. Expose duplicate destinations and a safe explicit Open action. Keep validation status separate from network availability.

**Interaction** — The selected words seed the visible label. Changes affect one occurrence by default. Editing the address validates its syntax locally. Only Open site initiates a visit.

**Acceptance test** — Edit the page 6 address while offline. Both labels and the page 94 destination remain unchanged. No request is made during editing.

<details><summary>Visible labels and values</summary>

- Web address · Page · Anchor
- Link text · paper archive
- Address · https://example.org/paper
- Valid address format. Site availability has not been checked.
- Same destination
- paper archive · Main story · p 6
- Sources · Endnotes · p 94
- Change · This link only
- PDF appearance · No border
- Open site
- Update link

</details>

## 21 · Preflight and output

Use a shared results shelf for findings and a wide view for jobs. Distinguish a layout check, an output profile, a conversion and a verified delivery.

[Asset export](#2101--asset-export) · [Design constraints](#2102--design-constraints) · [Export center](#2103--export-center) · [Export settings](#2104--export-settings) · [Export tagging](#2105--export-tagging) · [Health](#2106--health) · [Output readiness](#2107--output-readiness) · [Outputs](#2108--outputs) · [Preflight](#2109--preflight) · [Publication contract](#2110--publication-contract) · [Separations](#2111--separations)

### 21.01 · Asset export

**Export → Assets** · `paged.object-export` · [Source · asset-export-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/asset-export-panel.tsx#L153)

> Screen `output-asset-export.png` (design archive): Output · Asset export — Paper fold · Artwork, p 7

**Design rationale** — The scale, suffix, format and packaging controls appear before there is an asset. Lead with **Add selection**, **One combined asset** and **Add pages**. Then show an output filename preview, final pixels and transparent background applicability in each scale row. Count files and flag collisions.

**Interaction** — Combined creates one asset from several objects. The filename preview resolves suffixes and scales before writing. Page transparency appears for compatible formats. Selecting a vector format removes pixel scaling.

**Acceptance test** — Add two objects named Paper fold at 1× and 2×. Block export until all four paths are unique, then verify the four names inside the ZIP.

<details><summary>Visible labels and values</summary>

- Selection · Combined · Pages
- Add selection · 1 object
- Paper fold · 600 × 800 px at 1×
- File name · paper-fold
- Files to create
- Scale / Preview / Pixels · 1× / paper-fold.png / 600 × 800 · 2× / paper-fold@2x.png / 1200 × 1600
- Add scale · PNG
- Package files as a ZIP · On
- 2 unique files in paper-fold.zip
- Add pages
- Export 2 files

</details>

### 21.02 · Design constraints

**Properties → Constraints** · `paged.constraints` · [Source · constraints-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/constraints-panel.tsx#L67)

> Screen `output-design-constraints.png` (design archive): Output · Design constraints — Caption and Paper fold · p 7

**Design rationale** — The panel says it never moves anything by itself. Keep that promise. Put **Keep aligned**, **Keep within margins** or the actual supported relations at the selection first. Keep the existing repair preview. Add an explicit keyboard preview with the related objects and measured deviation. List exceptions by page.

**Interaction** — Reveal both objects before proposing the smallest correction. A preview outlines the new position. Escape dismisses it without writing a change. Apply repair creates a single undo step.

**Acceptance test** — Preview the 2 mm correction, press Escape and inspect the caption at 20 mm. Apply and undo once. The caption returns to 20 mm and Paper fold stays at 18 mm.

<details><summary>Visible labels and values</summary>

- Selection · All rules
- Rule · Align left edges
- Reference · Paper fold
- Move · Caption
- Actual 20 mm · Target 18 mm
- Caption starts 2 mm to the right of the artwork.
- Preview repair on the page · On
- Only the caption will move, 2 mm left.
- Other page rules · 3 satisfied
- Dismiss
- Apply repair

</details>

### 21.03 · Export center

**Wide output job** · `paged.export-center` · [Source · export-center-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-center-panel.tsx#L109)

> Screen `output-export-center.png` (design archive): Output · Export center — Fieldwork · Issue 04, 96 pages

**Design rationale** — At dock width the large title crowded the count and 17 available targets plus three future rows used 2,211 px. Open one full output workspace. Group Publication, Selection, Assets and Source documents. Show a primary last-used job with scope and a compact list of other applicable formats. Hide future targets from production.

**Interaction** — File and Window open the same wide output workspace. This column holds the active job beside its preview. A blocker makes Review issue the next action. Source lists exporters only for loaded documents of the corresponding type.

**Acceptance test** — Start with a print publication and no workbook. File and Window reopen Press edition with the same issue. Workbook export becomes available only after a workbook is opened.

<details><summary>Visible labels and values</summary>

- Publication · Assets · Source
- Last used
- Press edition · PDF/X-4 · All 96 pages
- Output intent · PSO Coated v3
- Check findings · 1 issue
- File · Fieldwork-04.pdf
- Other jobs
- Screen proof · PDF 1.7 · Pages 6–7
- Page images · PNG · One file per page
- Other documents · Add a source
- Settings
- Review issue

</details>

### 21.04 · Export settings

**Output job → Options** · `paged.export-inspector` · [Source · export-views.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-views.tsx#L353)

> Screen `output-export-settings.png` (design archive): Output · Export settings — Press edition · PDF/X-4

**Design rationale** — The PDF state mostly tells users to go to another dialog. Make it the actual settings body for the selected target, with preset, range, standard, intent, comments and destination always summarized. Reuse this component from the modal shortcut and the wide output surface.

**Interaction** — The dialog and wide workspace edit one job. Switching to Range reveals start and end fields. Invalid endpoints keep the draft visible and suspend export. Review reports the exact standard, pages, intent, comments and destination.

**Acceptance test** — Change Current page to All 96 pages in the dialog and confirm. Reopen from the output workspace and verify the same range in the form, preview and download summary.

<details><summary>Visible labels and values</summary>

- Output · Marks · Contents
- Preset · Press edition
- Standard · PDF/X-4
- Pages · All 96 pages
- Output intent · PSO Coated v3
- Color policy · Preserve numbers
- Use document bleed · 3 mm · On
- Include comments · Off
- Images · 300 ppi
- File · Fieldwork-04.pdf
- Destination · Downloads
- Save preset
- Review PDF

</details>

### 21.05 · Export tagging

**Gate until supported** · `paged.export-tagging` · [Source · export-tagging-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/concept/export-tagging-panel.tsx#L59)

> Screen `output-export-tagging.png` (design archive): Output · Export tagging — Design preview · No file changes

**Design rationale** — A Concept badge coexists with selectors and a snippet. People can mistake a mock tag for accessible output. Exclude simulation from release authoring. When supported, show **Exported as**, mapped style, HTML and PDF semantics and an example from the document. Report unsupported mappings at export.

**Interaction** — Keep this read-only prototype out of release menus and search. Locate example navigates to a style use. Enable editing only after mappings persist and can be verified in each advertised export format.

**Acceptance test** — Verify that a release profile exposes no mapping controls. Before enabling the feature, save two mappings, reopen the publication and inspect both the PDF structure tree and HTML elements.

<details><summary>Visible labels and values</summary>

- Preview only. This mapping is not written to PDF or HTML.
- Selected style
- Feature title · 12 uses on 8 pages
- Example · p 6
- The shape of paper
- Proposed mapping
- PDF structure · H1
- HTML element · h1
- Unmapped styles · 3 styles
- Close
- Locate example

</details>

### 21.06 · Health

**Check → Overview** · `paged.publication-health` · [Source · publication-health-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/publication-health-panel.tsx#L101)

> Screen `output-health.png` (design archive): Output · Health — Press edition · PDF/X-4, 96 pages

**Design rationale** — The panel said **Ready · PDF 1.7** above an overset issue and a preflight warning for it. Lead with unresolved issues, impacted pages and exact output. Fold statistics into a summary. Deduplicate by cause but retain evidence from both live layout and the PDF check.

**Interaction** — Match reports by issue and affected object. Keep both sources under one repair action. When the live overflow clears, remove the live marker and ask for a new check of the print job.

**Acceptance test** — Cause one overflow seen by layout and PDF checks. Confirm one issue with two sources. Enlarge the frame until it fits and verify that the PDF result requires a recheck.

<details><summary>Visible labels and values</summary>

- Unresolved · All checks
- 1 issue affects page 7. Text would be lost in the PDF.
- Needs attention
- Overset text · Main story · Last frame, p 7
- Hidden content · 3 lines
- Reported by · Layout + PDF
- Other checks
- Fonts · All available
- Links · 24 resolved
- Document statistics · 96 pages
- Preflight
- Reveal frame

</details>

### 21.07 · Output readiness

**Output job → Requirements** · `paged.output-readiness` · [Source · mode-inspectors.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/mode-inspectors.tsx#L134)

> Screen `output-output-readiness.png` (design archive): Output · Output readiness — Press edition · Requirements

**Design rationale** — A PDF/X-4 checklist said Not ready while Health allowed PDF 1.7. Both are plausible. Label the target at the top and provide a switch between jobs, avoiding silent fallback. Separate configured bleed from verified artwork coverage and expose unknown PPI. Replace “soon” with the check users still need to do.

**Interaction** — The job determines which requirements block export. View bleed switches to the page edge preview. Unknown resolution opens the affected placement. A measured bleed setting cannot certify artwork coverage.

**Acceptance test** — Remove the profile from Press edition. Confirm PDF/X-4 is blocked everywhere, switch to a PDF 1.7 proof, then switch back. Press edition must still require its profile.

<details><summary>Visible labels and values</summary>

- Check job · Press edition
- Required format · PDF/X-4
- Export blocked. Choose a CMYK output intent for this job.
- Color
- Output intent · Choose profile…
- Paper and images
- Bleed configured · 3 mm
- Artwork at bleed · Inspect
- Image resolution · 1 unknown
- Passed checks · 4 checks
- View bleed
- Choose profile

</details>

### 21.08 · Outputs

**Output job → Format** · `paged.outputs` · [Source · export-views.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-views.tsx#L125)

> Screen `output-outputs.png` (design archive): Output · Outputs — Choose a format · p 7

**Design rationale** — This is another list of print, image and plugin formats. It can coexist with Export center and individual export commands. Reuse it as a compact target selector within Output. Show recent presets above the full list and differentiate file types by the thing exported.

**Interaction** — Choose the source first when two exporters share an extension. Each selection replaces the miniature, size and scope. The chosen source travels with the active job into Settings and Review.

**Acceptance test** — Alternate between the page PNG and Paper fold. Verify distinct previews and pixel dimensions. Reopen Outputs and confirm the last selected source remains active.

<details><summary>Visible labels and values</summary>

- Find a format or file extension
- Recent presets
- Press edition · PDF/X-4
- Screen proof · PDF 1.7
- PNG sources
- Whole page 7 · Page image · 2480 × 3508 px
- Paper fold · Adjusted image · 1200 × 1600 px
- Includes image adjustments. Excludes the frame, caption and other page objects.
- All formats
- Use image PNG

</details>

### 21.09 · Preflight

**Check → Findings** · `paged.preflight` · [Source · preflight-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/preflight-panel.tsx#L83)

> Screen `output-preflight.png` (design archive): Output · Preflight — Press edition · PDF/X-4

**Design rationale** — Running the real pipeline is valuable. After an edit a previous clean result stayed green. Keep run time, standard, revision and page range at the top. Put **Recheck** and **Next issue** within reach. Replace “Rectangle inline:u24” and raw codes with object names and locators, preserving codes in details.

**Interaction** — A document edit immediately retires a passing badge. Older findings remain dated and clearly marked. Next issue reveals the affected object. Ignore any late result for an earlier revision or different job.

**Acceptance test** — Validate a clean job, overflow a story and recheck. Verify the clean badge disappears at the edit and Next issue selects the last affected frame on page 7.

<details><summary>Visible labels and values</summary>

- Pages checked · 1–96
- Last run · 14:32 · Rev 48
- The layout changed in revision 49. Recheck before exporting.
- Previous findings
- Overset text · Main story · Last frame, p 7
- Three lines did not fit in the frame. Increase its height or edit the story.
- Source · PDF export
- Technical details · 1 message
- Images and bleed · 24 links
- Next issue
- Recheck

</details>

### 21.10 · Publication contract

**Check → Rules** · `paged.publication-contract` · [Source · contract-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/contract-panel.tsx#L103)

> Screen `output-publication-contract.png` (design archive): Output · Publication contract — Press edition · Draft 3

**Design rationale** — “Create from this document” is an excellent shortcut but risks canonizing defects. Show a proposed checklist with detected values, unknowns, exceptions, accountable person and policy strength. Require confirmation per rule group. Let users compare two revisions of the contract.

**Interaction** — Deriving rules proposes a draft with detected values separated from required values. Compare shows changes from the previous draft. Approval records a reviewer and requires explicit decisions for exceptions.

**Acceptance test** — Derive a contract from a file with a missing logo and a 212 ppi image. Confirm the paper requirements. Verify both defects remain open and neither appears as an approved exception.

<details><summary>Visible labels and values</summary>

- Proposed rules · Changes
- Derived from Issue 04. Review each group before approval.
- Print requirements
- PDF/X-4 with output intent · On
- A4 pages with 3 mm bleed · On
- Min. ppi 300 · Found 212
- If below · Block export
- Paper fold is below 300 ppi. The logo file is missing.
- Exceptions · None approved
- Reviewer · Production editor
- Other groups · 2 to review
- Compare
- Confirm group

</details>

### 21.11 · Separations

**Check → Plates** · `paged.separations` · [Source · separations-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/separations-panel.tsx#L153)

> Screen `output-separations.png` (design archive): Output · Separations — Press edition · Page 7

**Design rationale** — Press limits, swatch analysis, plates and page coverage make a valuable production tool. Collapse technical explanation behind **How measured**. Keep paper preset, highest concern and worst page visible. Distinguish exact swatch findings from sampled page coverage. Never present 0% measured as proof of full safety.

**Interaction** — Separate exact recipe totals from page sampling. Selecting a page reveals measured coverage and excluded artwork. A change to the limit recalculates warnings without changing colors.

**Acceptance test** — Use a 320% rich black detail with a 300% limit. Confirm the swatch remains flagged even when page sampling returns 0% coverage and no peak can be reported.

<details><summary>Visible labels and values</summary>

- Paper · Sheet-fed coated
- Ink limit · 300%
- Rich black exceeds the limit by 20 percentage points.
- Swatch values · Exact
- Rich black · 320% · C 80   M 70   Y 70   K 100
- Process plates · C M Y K
- Page coverage · Sampled
- Page / Peak / Measured · 7 / 320% / 62% · 6 / 236% / 88%
- 38% of page 7 was not measured. Check excluded artwork in the press proof.
- How measured · Coverage
- Go to p 7
- Show swatch

</details>

## 22 · Utilities and diagnostics

A familiar name can remain searchable without requiring a permanent panel. Move timeline, settings, diagnostics and automation to appropriate working surfaces.

[Actions](#2201--actions) · [AI assistant](#2202--ai-assistant) · [Attributes](#2203--attributes) · [Compatibility report](#2204--compatibility-report) · [Control](#2205--control) · [Data](#2206--data) · [History](#2207--history) · [Info](#2208--info) · [Inspector](#2209--inspector) · [Journal](#2210--journal) · [Keyboard shortcuts](#2211--keyboard-shortcuts) · [Models](#2212--models) · [Object tree](#2213--object-tree) · [Outline](#2214--outline) · [Problems](#2215--problems) · [Review](#2216--review) · [Script](#2217--script) · [Template](#2218--template) · [Template form](#2219--template-form) · [Typography debugger](#2220--typography-debugger) · [X-Ray](#2221--x-ray)

### 22.01 · Actions

**Automation → Actions** · `paged.actions` · [Source · actions-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/actions-panel.tsx#L205)

> Screen `utilities-actions.png` (design archive): Utilities · Actions — Paper fold · Frame on p. 7

**Design rationale** — Recording starts beside import and export, with long instructions explaining missed gestures. Show an active step list and visible skipped-event count. Reconcile text about which field writes record. Mark whether an action targets the current selection or a recorded object. Keep preview before replay.

**Interaction** — The preview outlines the actual target and lists each change in order. Switching from a recorded object to the current selection rebuilds the preview and the undo summary.

**Acceptance test** — Record a width edit, a fit command, a drag and typing. Preview on a second frame and verify that only width and fit are replayed.

<details><summary>Visible labels and values</summary>

- Steps · Library · Parameters
- Action · Inset photograph
- Run on · Current selection
- Recorded steps
- 1   Set frame width · 84 mm · Reference point at top left
- 2   Fit content proportionally · Keep the whole photograph visible
- Two edits skipped. The drag and typed caption will not replay.
- Skipped edits · 2 events
- Store in document · Issue 04
- Edit steps
- Preview replay

</details>

### 22.02 · AI assistant

**Explicit Ask action** · `paged.ai-assistant` · [Source · ai-assistant.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/components/cockpit/ai-assistant.tsx#L177)

> Screen `utilities-ai-assistant.png` (design archive): Utilities · AI assistant — Headline · 4 words on p. 6

**Design rationale** — Local checks, an online request, suggestions and document generation compete in one place. Move deterministic checks into publication issues with an offline label. Put **Ask about this selection** behind deliberate invocation. Preview the actual material leaving the device and each proposed edit. Keep a direct repair path for overset.

**Interaction** — Show exactly what the service will receive. Editing the selection invalidates this review. A returned suggestion opens beside the current headline for a separate replacement decision.

**Acceptance test** — Cancel at the review step, run the local fit check and undo a text edit. Verify that no assistant request was sent.

<details><summary>Visible labels and values</summary>

- Ask · Suggestions
- Review before sending
- Suggest three shorter headlines. Keep the idea of paper taking shape.
- Selected text · The shape of paper
- Include surrounding paragraph · Off
- Include page preview · Off
- Recipient · Claude
- This request includes your question and the four selected words.
- Check text fit locally · Offline
- Cancel
- Send once

</details>

### 22.03 · Attributes

**Properties → Output** · `paged.attributes` · [Source · attributes-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/attributes-panel.tsx#L263)

> Screen `utilities-attributes.png` (design archive): Utilities · Attributes — Crop marks · 4 paths on p. 7

**Design rationale** — Visibility, lock, nonprinting, overprint and path semantics share one short panel. Move lock and hide beside the layer row, keep output exceptions in the inspector and put fill rule and direction under Paths. On selection expose any active nonprinting or overprint exception even when collapsed.

**Interaction** — Keep overprint and nonprinting badges visible when the section closes. Layer visibility controls the editing view independently of the output policy.

**Acceptance test** — Exclude the four paths from output, hide and show their layer, then reopen Output. Confirm that exclusion and overprint stroke are still checked.

<details><summary>Visible labels and values</summary>

- Output · Paths · Layer
- Print and export
- Exclude from output · Off
- Overprint fill · Off
- Overprint stroke · On
- These strokes print over the ink beneath them.
- Overprint preview · Off
- Path direction · Clockwise
- Layer visibility · Visible
- Reset
- Preview overprint

</details>

### 22.04 · Compatibility report

**Check → Import** · `paged.import-report` · [Source · import-report-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/import-report-panel.tsx#L77)

> Screen `utilities-compatibility-report.png` (design archive): Utilities · Compatibility report — Issue 04.idml · Last import

**Design rationale** — The IDML fixture grouped eight missing links with useful page navigation and three font substitutions. German labels surrounded English diagnostics. Use localized problem titles, affected-page links and the original diagnostic on demand. Retain the report on the document. Replace unqualified “Nothing was lost” with a dated result or **No report**.

**Interaction** — A grouped issue reveals every occurrence. Keep the dated import record separate from the current status of the links. A cleared report shows when it was removed.

**Acceptance test** — Visit all three placements of one missing file, then clear the report and reopen the publication. It must say the report was cleared, without claiming a clean import.

<details><summary>Visible labels and values</summary>

- Import · Placements
- Checked on import · 14 Dec · 10:42
- 8 missing links and 3 font substitutions.
- Missing links
- paper-fold.tif · 3 placements on pages 7, 18 and 42
- Fold detail · p. 7
- Studio opening · p. 18
- Materials index · p. 42
- Other missing links · 7 files
- Font substitutions · 3 fonts
- Original diagnostic · IDML
- Show page
- Relink file…

</details>

### 22.05 · Control

**Toolbar customization** · `paged.control` · [Source · control-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/control-panel.tsx#L51)

> Screen `utilities-control.png` (design archive): Utilities · Control — Quick controls · Direct Layout

**Design rationale** — A horizontal composite strip registered as a panel competes with the actual contextual toolbar. Turn this into **Customize Quick Controls**. Reuse the same fields, units, target, pivot and enabled state. Offer pinning for users who need the old collection and open it wide enough for its intended layout.

**Interaction** — The toolbar previews the new order as you move controls. Pinned controls reuse the inspector’s current target, units and reference point. Keyboard users can move a row up or down.

**Acceptance test** — Pin Rotation, enter a story and return to the frame. Verify its position and angle survive and a change updates the single shared rotation value.

<details><summary>Visible labels and values</summary>

- Frame · Text · Image
- Pinned to the toolbar
- Position · X  ·  Y
- Dimensions · W  ·  H
- Rotation · 0°
- Reference point · Top left
- Available controls
- Find a control
- Shear · Pin
- Corner radius · Pin
- Keep geometry while editing text · On
- Reset
- Save toolbar

</details>

### 22.06 · Data

**Data → Records** · `paged.data` · [Source · data-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/data-panel.tsx#L1208)

> Screen `utilities-data.png` (design archive): Utilities · Data — Records table · Paper stocks

**Design rationale** — I saw products, in_stock and q_all in a 319 px dock with two scrolling areas measuring 337 and 360 px. Rename this **Records table**. Open a resizable area beneath the page or a wide table, freeze key columns and identify the output set. Distinguish sorting a view from changing published records.

**Interaction** — Expand into a resizable table below the spread. Keep the key column visible and preserve the selected record by ID through refresh. Changing the output set shows a count before generation.

**Acceptance test** — Select record 021 and filter to 18 in-stock records. Refresh the source in a different order. Record 021 stays selected and output still contains 24 records.

<details><summary>Visible labels and values</summary>

- Records · Output · Fields
- Source · Paper stocks.csv
- Filter records
- View filter · In stock · 18
- ID / Stock / GSM · 014 / Cotton / 120 · 021 / Linen / 150 · 032 / Vellum / 180
- Sort by weight · Ascending
- Freeze record ID · On
- Published records
- Output set · All 24 records
- Your filter changes the table only. All 24 records will publish.
- Expand
- Preview output

</details>

### 22.07 · History

**Document → History** · `paged.history` · [Source · history-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/history-panel.tsx#L230)

> Screen `utilities-history.png` (design archive): Utilities · History — Issue 04 · Document history

**Design rationale** — A long run of “Typing” rows obscured structural changes. Group consecutive typing by story and burst, showing a snippet and page. Allow expansion for fine undo. Show whether history currently concerns an image or the document. Explain snapshot durability and move destructive depth settings out of the timeline.

**Interaction** — Selecting an earlier state highlights later edits and previews the spread. Expand a typing burst to choose an individual undo step. Restore only after confirming the destination.

**Acceptance test** — Return to the state before threading and redo all six steps. Verify that the story reconnects and the headline returns at 106 pt leading.

<details><summary>Visible labels and values</summary>

- Document · Image · Snapshots
- Find an edit or page
- Today
- Adjust leading · Headline · 106 pt · p. 6
- Type “The shape of paper” · 4 edits · Headline · p. 6
- Thread text frames · Feature story · pp. 6–7
- Place paper-fold.tif · Image frame · p. 7
- Returning here will undo 6 later edits. You can redo them until the next change.
- Earlier edits · 18 steps
- Snapshot storage · This session
- Cancel
- Return here

</details>

### 22.08 · Info

**Status → Details** · `paged.info` · [Source · info-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/info-panel.tsx#L239)

> Screen `utilities-info.png` (design archive): Utilities · Info — Headline · Text selection

**Design rationale** — I saw Active page twice, once blank for the pointer and once as Page 1 for the document. Distinguish **Under pointer** from **Current page**, and **Selected text** from **Whole publication**. Move “Dirty yes” to save status. Let users pin live coordinates and sampled colors to the footer.

**Interaction** — Moving to the pasteboard changes only the pointer readout. Word counts state their scope, and pinned coordinates keep their units and origin when the panel closes.

**Acceptance test** — Select “The shape of paper” and move off page 6. The pointer reads Pasteboard while Current page remains 6 and the selection still shows four words.

<details><summary>Visible labels and values</summary>

- Selection · Publication
- Selected text
- Words 4 · Characters 18
- Text style · Feature title
- Current page · 6 of 96
- Under pointer
- Location · Pasteboard
- X −8 mm · Y 41 mm
- Pin coordinates to status bar · On
- Pin sampled color · Off
- Unpin
- Copy details

</details>

### 22.09 · Inspector

**Properties → All fields** · `paged.inspector` · [Source · inspector-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/inspector-panel.tsx#L81)

> Screen `utilities-inspector.png` (design archive): Utilities · Inspector — All properties · Headline

**Design rationale** — The name competes directly with Properties. Its schema-aware field editing and bindings deserve a clear role. Rename **All properties and bindings** and open the relevant category from Properties. Retain path names for copying, but lead with formatted values, source and inheritance.

**Interaction** — Opening All properties from a field lands on that field. After binding, a source badge identifies the record column and explains whether a local edit overrides or detaches it.

**Acceptance test** — Bind Leading to a numeric point field, return from the record picker and verify that focus, the source badge and the resolved value all refer to Leading.

<details><summary>Visible labels and values</summary>

- Properties · Bindings
- Find a field or property path
- Character metrics
- Typeface · Newsreader
- Size · 112 pt
- Leading · 106 pt
- Local value · Feature title supplies 112 pt
- Value source · Local override
- Property path · Copy
- Binding options · Unbound
- Use style
- Bind field…

</details>

### 22.10 · Journal

**Help → Diagnostics** · `paged.journal` · [Source · journal-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/journal-panel.tsx#L170)

> Screen `utilities-journal.png` (design archive): Utilities · Journal — Diagnostics · Current session

**Design rationale** — The diagnostics log measured 5,298 px vertically and 447 px horizontally in a 319 px dock. Move it under Help → Diagnostics, as a wide searchable view with folded event details and copyable codes. Preserve explicit export, preview and disclosure of what was not recorded.

**Interaction** — Open the full log as a wide table under Diagnostics. A recorded failure expands in place. The export preview lists retained fields and redactions before writing a file.

**Acceptance test** — Filter to two failed events and leave paths unchecked. Export and inspect the file for exactly those two events and no absolute paths.

<details><summary>Visible labels and values</summary>

- Events · Export
- Search action, event or code
- Show · Failed actions
- Export PDF · 10:46:05 · Destination unavailable
- Resolve linked picture · 10:45:19 · File moved
- Event details · Copy code
- Export preview
- Include the 2 filtered events · On
- Include file paths · Off
- Document text and pointer movement were not recorded.
- Copy
- Export 2 events

</details>

### 22.11 · Keyboard shortcuts

**Settings → Shortcuts** · `paged.keyboard-shortcuts` · [Source · keyboard-shortcuts-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/keyboard-shortcuts-panel.tsx#L129)

> Screen `utilities-keyboard-shortcuts.png` (design archive): Utilities · Keyboard shortcuts — Keyboard · This device

**Design rationale** — At 5,367 px this was the longest measured scrolling list. Add search by name or pressed combination, context and conflicts. Replace “Not in the registry” with meaningful scope such as Canvas or Text. Use platform key names consistently, including Super and Ctrl, and keep tool holds separate.

**Interaction** — Capture combinations only while the recorder has focus. Preserve the platform’s actual key names and separate an action from a temporary tool hold. Escape leaves capture mode.

**Acceptance test** — Record Alt+Shift+O on a non-US keyboard. It should find Go to object tree without moving focus into the tree or dispatching the command.

<details><summary>Visible labels and values</summary>

- Commands · Tools · Hold keys
- Search by action
- Search by pressing keys
- Alt + Shift + O · Captured on this keyboard
- Context · Canvas
- 1 matching action
- Go to object tree · View › Go to object tree
- No conflicting shortcut in Canvas.
- Other contexts · Text · Image
- Clear keys
- Show command

</details>

### 22.12 · Models

**Settings → Models** · `paged.models` · [Source · models-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/models-panel.tsx#L592)

> Screen `utilities-models.png` (design archive): Utilities · Models — This device · Image tools

**Design rationale** — Cache, runtime, a sigmoid test fixture, quantization and local host instructions appear together. Put development fixtures outside the standard build. Show capabilities first, local or hosted execution, installation size, readiness, licence status and removal. Expand technical troubleshooting on demand.

**Interaction** — Surface the affected commands before model identifiers. Explain which components the user must install themselves. Recheck the local service without silently downloading a model.

**Acceptance test** — With the local service stopped and no model installed, reopen Models on a CPU-only device. Generation remains unavailable and checking again transfers no model files.

<details><summary>Visible labels and values</summary>

- Capabilities · Storage
- Generate and edit images · Qwen-Image 2.1 · Local host
- The local image service is offline. Generation is unavailable.
- Setup requirements
- Execution · On this device
- Model file · Q2_K · 2.5 GB
- Model source · Manual download
- Qwen Research License · Review
- Choose a model file you already have or review the download source first.
- Service diagnostics · Offline
- Check again
- Review setup

</details>

### 22.13 · Object tree

**Map → Objects** · `paged.tree` · [Source · tree-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/tree-panel.tsx#L32)

> Screen `utilities-object-tree.png` (design archive): Utilities · Object tree — Document map · Pages 6–7

**Design rationale** — This is the accessible route to page objects. Preserve its virtualized tree, selection sync and Alt+Shift+O. Reuse human-readable layer names, story excerpts and image descriptions instead of IDs such as u24. Add filter, lock state, hierarchy and exact location. Keep a keyboard route to sibling actions.

**Interaction** — Use left and right arrows to move between child and parent. Selecting a row reveals its object on the spread. Escape from editing returns to the same accessible tree item.

**Acceptance test** — Reach Headline using only the keyboard, edit it and return to the tree. Delete that object and verify that Introduction receives focus.

<details><summary>Visible labels and values</summary>

- Objects · Headings · Layers
- Find by name or description
- Pages 6–7 · 12 objects
- Feature opening · Group · p. 6
- Headline · The shape of paper · p. 6
- Introduction · Story continues on p. 7
- Paper fold · Red accordion paper · p. 7
- Running folio · Locked
- Other objects · 8 items
- Focus tree · Alt+Shift+O
- Show parent
- Edit headline

</details>

### 22.14 · Outline

**Map → Headings** · `paged.outline` · [Source · outline-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/outline-panel.tsx#L34)

> Screen `utilities-outline.png` (design archive): Utilities · Outline — Document map · 28 headings

**Design rationale** — The headings and TOC route can be a Structure view in the map. Show level, title and actual folio. Explain how heading anchors are made when empty. Separate navigating headings from managing exported bookmarks or PDF reading order.

**Interaction** — Navigate by heading anchor and show the current folio beside each title. Repeated titles retain their section context in search results. Explain how to assign a heading style when the list is empty.

**Acceptance test** — Visit the second “In the studio” heading. Insert a page before Printmaking and verify that returning to it lands in that section on page 25.

<details><summary>Visible labels and values</summary>

- Headings · Objects · Layers
- Find a heading
- Show levels · 1 and 2
- Material studies
- The shape of paper · p. 6
- Building the fold · p. 8
- In the studio · p. 12
- Printmaking
- Ink and pressure · p. 18
- In the studio · p. 24
- Heading sources · 3 styles
- Show style
- Go to heading

</details>

### 22.15 · Problems

**Activity and errors** · `paged.problems` · [Source · problems-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/problems-panel.tsx#L173)

> Screen `utilities-problems.png` (design archive): Utilities · Problems — Activity and errors · This session

**Design rationale** — It said “No problems detected” while Preflight reported overflow. Rename **Activity and errors** or explicitly scope it to commands, save, imports and system events. Show the recording window, object, remedy and retry. Cross-link unresolved publication issues without double counting.

**Interaction** — The activity log reports recent operations. Retry appears when the original target still exists and the lock is removed. Preflight retains a separate live count even when the log is empty.

**Acceptance test** — Refuse a fit command on a locked layer while one story is overset. Dismiss the refusal and confirm that the Preflight link still reports one story.

<details><summary>Visible labels and values</summary>

- Activity · Errors
- Time range · Last 30 minutes
- Couldn’t fit picture · 10:48 · Paper fold · p. 7
- The Artwork layer is locked. Unlock it in Layers, then retry.
- Artwork layer · Locked
- Document saved · 10:46 · Fieldwork / Issue 04
- Publication issues
- 1 overset story · Feature body · p. 7 · Open Preflight
- Dismiss
- Show in Layers

</details>

### 22.16 · Review

**Review → Comments** · `paged.review-inspector` · [Source · mode-inspectors.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/mode-inspectors.tsx#L323)

> Screen `utilities-review.png` (design archive): Utilities · Review — Issue 04 · Revision 12

**Design rationale** — Approvals coming soon occupies a whole panel even though the workspace switch is already hidden. Route **Review** to real Comments and version comparison where supported. Gate approval, request changes and person-specific status on host capability and the version being reviewed.

**Interaction** — Select a thread to locate its anchor without losing a draft reply. Show comparison only when revisions are available. If a host supports approval, identify the exact revision and retire the approval after a change.

**Acceptance test** — On a host with comments and comparison but no approvals, type a reply, inspect the other thread and return. The draft survives and no approval control appears.

<details><summary>Visible labels and values</summary>

- Comments · Compare
- Show · Open threads · 2
- Headline · p. 6 · Mira · 12 minutes ago
- Could the break fall after “shape” so the second line reads “of paper”?
- The shape of paper · Locate
- Reply · I’ll try that break.
- Resolve after replying · Off
- Paper fold · p. 7 · Jonas · Check the crop at the spine
- Resolved · 5 threads
- Show text
- Post reply

</details>

### 22.17 · Script

**Automation → Script** · `paged.script-editor` · [Source · script-editor.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/script-editor.tsx#L110)

> Screen `utilities-script.png` (design archive): Utilities · Script — Automation · Unsaved draft

**Design rationale** — The starter code mutates a hardcoded frame and the assistant prompt sounds like drafting. Start with a read-only selection or page query. Separate **Draft**, **Preview changes** and **Run**. Keep the current script across mode switches and show changed objects and undo limits. Use platform-correct key hints.

**Interaction** — Begin with a page query that runs against any open document. Keep drafts across workspace changes. A script that writes must show its affected objects and undo limits before execution.

**Acceptance test** — Run the starter on a blank one-page publication. Verify output 1 and unchanged history. Edit the draft, visit Export and confirm the draft survives.

<details><summary>Visible labels and values</summary>

- Draft · Preview · Output
- Script · Count pages
- JavaScript · Embedded Boa
- const pages = JSON.parse(   paged.pages()) console.log(pages.length)
- Preview
- Pages read · 96
- Objects changed · 0
- Read only. Running this script creates no undo step.
- Last output · 96
- Save draft
- Run script

</details>

### 22.18 · Template

**Template authoring** · `paged.template` · [Source · template-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/template-panel.tsx#L808)

> Screen `utilities-template.png` (design archive): Utilities · Template — Authoring · Headline on p. 6

**Design rationale** — “Take up authoring” delays the first useful action. Offer **Make selected text editable** or **Add picture field** and show a small policy editor for name, limits, allowed transformations and fit. Let authors preview as a customer at specific container sizes with realistic sample data.

**Interaction** — Start from a selected range or picture. A temporary customer preview exercises the exact field policy at the chosen embed width. Back returns to the author’s original selection.

**Acceptance test** — Preview 37 characters in this field at 360 px and attempt to change the font. Verify that both restrictions hold and the saved sample remains unchanged.

<details><summary>Visible labels and values</summary>

- Field · Rules · Preview
- Make selected text editable
- Field name · Feature headline
- Content · Plain text
- Required · On
- Limit 36 chars · Lines 2
- Overflow · Ask for shorter text
- Lock type style · On
- Sample text · 18 of 36
- Preview as customer · 360 px
- Preview
- Create field

</details>

### 22.19 · Template form

**Customer form** · `paged.template.form` · [Source · form-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/template/form-panel.tsx#L767)

> Screen `utilities-template-form.png` (design archive): Utilities · Template form — Fieldwork · Personalize issue

**Design rationale** — The empty state says there are no fields. Show a route back to authoring for permitted users and a host-facing missing-template error for customers. Lead with required-field completion. Synchronize active field, selected page, error and preview. Let the host supply the one final action.

**Interaction** — The remaining requirement leads to its field and matching page. As soon as mandatory content fits, expose the host’s single completion action. Leave optional empty fields out of the error count.

**Acceptance test** — At 360 px, choose a valid cover image and leave the portrait empty. The form advances to three of three and the host’s completion action becomes available.

<details><summary>Visible labels and values</summary>

- 2 of 3 required fields complete
- Feature headline · Page 6 · 18 of 36 characters
- Headline · The shape of paper
- Fits in two lines at the current size.
- Byline · Emil Weiss
- Cover
- Cover photograph · Required
- Choose a cover photograph to finish.
- Author portrait · Optional
- Preview · Pages 1 and 6
- Preview
- Choose photo…

</details>

### 22.20 · Typography debugger

**Explain → Line break** · `paged.typography` · [Source · typography-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/typography-panel.tsx#L96)

> Screen `utilities-typography-debugger.png` (design archive): Utilities · Typography debugger — Feature body · Paragraph 2 · p. 7

**Design rationale** — Unusual product strength. Add **Why this break?** to the line context menu. Explain the active constraint, alternatives and number of lines affected. Bind the preview to the selected line’s paragraph or explicit range. Invalidate on caret, story, revision or draft change. Never widen silently to the entire story.

**Interaction** — Why this break opens on the exact line and previews one change for its paragraph. Moving the caret or editing the draft invalidates the preview. Require a fresh comparison before applying.

**Acceptance test** — Preview paragraph 2 and move to paragraph 5. The old Apply action must be unavailable and neither paragraph may change until another preview is confirmed.

<details><summary>Visible labels and values</summary>

- Line break · Composition
- Why this break?
- Line 4 ends at “the” · “Accordion” needs 9 pt more space.
- Hyphenation is off. The composer moves the whole word to line 5.
- Apply to · Paragraph 2
- Preview hyphenation · On
- Measure / Now / Trial · Lines / 9 / 8 · Hyphens / 0 / 1 · Overset / 12 chars / None
- The final 12 characters now fit.
- Spacing limits · 3 settings
- Discard
- Apply to ¶ 2

</details>

### 22.21 · X-Ray

**Explain → Source** · `paged.xray` · [Source · xray-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/xray-panel.tsx#L218)

> Screen `utilities-x-ray.png` (design archive): Utilities · X-Ray — Headline · Leading · p. 6

**Design rationale** — The unusual **Why?** heading points toward a defining Paged experience. Make **Explain this** available directly on a frame, value or guide. Show computed result, source and scope first. Allow jumping to the responsible rule, style, master or binding and returning. Keep the technical trace secondary.

**Interaction** — Open Explain this from a specific value. Show the winning source first and make each dependency navigable. Returning from a rule or style restores the same target, zoom and text range.

**Acceptance test** — Inspect the local leading, visit Feature title and return. Restore 112 pt and verify only this occurrence changes. One undo restores 106 pt.

<details><summary>Visible labels and values</summary>

- Source · Impact · Trace
- Why 106 pt?
- 106 pt · Local override · Applies to the four selected words
- 112 pt · Feature title · Inherited from the paragraph style
- Style usage · 12 uses · 8 pages
- Restore style preview
- Current 106 pt · Restored 112 pt
- Restoring the style changes only this headline. The other 11 uses stay as they are.
- Technical trace · 3 sources
- Show style
- Use 112 pt

</details>

## 23 · Developer surfaces

Keep all five registrations outside production menus, search and restoration. Only a permitted development profile may load these tools.

[Data suite (preview)](#2301--data-suite-preview) · [Generated pages](#2302--generated-pages) · [Swatch list (schema)](#2303--swatch-list-schema) · [Structure (schema tree)](#2304--structure-schema-tree) · [REPL](#2305--repl)

### 23.01 · Data suite (preview)

**Development only** · `paged.data-source` · [Source · data-views.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/data-views.tsx#L54)

> Screen `developer-data-suite-preview.png` (design archive): Developer · Data suite (preview) — Development only · Sample data

**Design rationale** — Keep this development seam out of customer navigation. Search aliases for Data sources should resolve to the live Connect source step. Clearly mark test fixtures inside development profiles.

**Interaction** — Run fixture resets the development view to a repeatable sample. Search aliases for Data sources in a production editor route to Connect source in the real Data workspace.

**Acceptance test** — Search for Data sources in a standard profile and open the result. Verify the connection step opens and no sample records or developer controls appear.

<details><summary>Visible labels and values</summary>

- This test uses local sample records. It cannot change the publication.
- Fixture · Issue 04 · Features
- Source state · Connected
- Record sample
- ID / Title / Image · F06 / Paper / Present · F18 / Pigment / Missing
- Mapped fields · 3 of 3
- Simulate missing image · On
- Test assertions · 2 checks
- Reset
- Run fixture

</details>

### 23.02 · Generated pages

**Development only** · `paged.data-grid` · [Source · data-views.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/data-views.tsx#L86)

> Screen `developer-generated-pages.png` (design archive): Developer · Generated pages — Development only · Record F06

**Design rationale** — Keep as a development fixture. Route real users to the publication map’s Data lens or to the actual output preview with source, record and destination visible.

**Interaction** — Follow a generated spread back to its test record using stored provenance. When that information is missing, show Unknown source and disable the jump. In production, open the publication map’s Data view.

**Acceptance test** — Reorder the sample rows and select page 7. Reveal record still opens F06. Clear provenance and confirm the same action can no longer guess a record by position.

<details><summary>Visible labels and values</summary>

- Page preview · Provenance
- Fixture · Issue 04 · Features
- The shape of paper · F06 · Pages 6–7
- Source · features.csv
- Template · Feature opener
- Artwork · Paper fold
- Generated objects · 5 frames
- Next page
- Reveal record

</details>

### 23.03 · Swatch list (schema)

**Development only** · `paged.schema-list-demo` · [Source · schema-list-demo-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/schema-list-demo-panel.tsx#L143)

> Screen `developer-swatch-list-schema.png` (design archive): Developer · Swatch list (schema) — Development only · 2 objects

**Design rationale** — Keep as a component test for targeting fill versus stroke. Apply the same target wording, names, focus styling and mixed-state handling as the production Swatches panel.

**Interaction** — Use the same focus ring, target wording and mixed-value indicators as the production Swatches panel. Arrow keys move the candidate highlight. Enter applies the chosen swatch to the named target.

**Acceptance test** — Start with two different strokes and two distinct fills. Choose Fold red by keyboard in both implementations. Compare changed properties and verify one undo restores both strokes.

<details><summary>Visible labels and values</summary>

- Stroke · Fill
- Current stroke · Mixed
- Find a test swatch
- #1a1918 · #fffdf9 · #d34430 · #e7ae4c · #227464 · #5668af
- Fold red · Process
- Paper · Paper
- Black · Process
- Expected result
- Only the two strokes change. Both fills keep their original colors.
- Reset test
- Apply stroke

</details>

### 23.04 · Structure (schema tree)

**Development only** · `paged.schema-tree-demo` · [Source · schema-tree-demo-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/schema-tree-demo-panel.tsx#L200)

> Screen `developer-structure-schema-tree.png` (design archive): Developer · Structure (schema tree) — Development only · Layer order

**Design rationale** — Keep as the schema test surface for accessible rename and reorder. Share the production tree’s insertion markers, keyboard actions and undo language.

**Interaction** — Share the production tree’s insertion markers, keyboard movement, inline rename and undo language. Preserve focus on the moved layer and announce the committed order once.

**Acceptance test** — Move Artwork before Text using the keyboard. Verify one position announcement and matching model and visual order. Undo and confirm focus stays on Artwork.

<details><summary>Visible labels and values</summary>

- Find a layer or object
- Issue 04
- 1  Text · 12 objects
- 2  Artwork · 6 objects
- 3  Guides · Locked
- Arrow Up · Arrow Down · Pencil · Undo2
- Proposed position
- Before Text · Move Artwork from 2 to 1 of 3
- Enter confirms the move. Escape restores the original order.
- Cancel
- Move layer

</details>

### 23.05 · REPL

**Development only** · `paged.repl` · [Source · repl-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/repl-panel.tsx#L52)

> Screen `developer-repl.png` (design archive): Developer · REPL — Development only · Local session

**Design rationale** — Keep the developer console distinct from the user-facing Script panel. Label session scope, expose a read-only example and keep diagnostic output separate from document text.

**Interaction** — Start with a read-only inspection. Reject writes and undo commands while read-only mode is active. Keep console history local to the editor session. The author-facing Script panel remains separate.

**Acceptance test** — Restore a development layout containing the console in a restricted template profile. Confirm the console is absent from that layout, menus, search and direct command execution.

<details><summary>Visible labels and values</summary>

- Session · Fieldwork · Issue 04
- Read-only commands · On
- Command
- inspect textFrame:ua365e1
- Diagnostic output
- Object · Headline
- Page · 6
- Paragraph style · Feature title
- Raw response · JSON
- Output stays in this console. Clearing it leaves the document intact.
- Clear log
- Run inspect

</details>

## 24 · Draw module

Keep editable paths, graphic styles and repeated definitions distinct. Highlight the affected geometry on the parent artwork and preserve the return point.

[Draw settings](#2401--draw-settings) · [Graphic styles](#2402--graphic-styles) · [Symbols](#2403--symbols) · [Live paint](#2404--live-paint) · [Pattern options](#2405--pattern-options) · [Repeat options](#2406--repeat-options) · [Blend options](#2407--blend-options) · [Objects on path](#2408--objects-on-path) · [Path options](#2409--path-options) · [Image trace](#2410--image-trace) · [Recolor artwork](#2411--recolor-artwork) · [Generative](#2412--generative) · [Brushes](#2413--brushes)

### 24.01 · Draw settings

**Properties → Draw** · [Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/properties-panel.ts#L290-L351)

> Screen `draw-draw-settings.png` (design archive): Draw · Draw settings — Fold mark · Page 7

**Design rationale** — Selection fields and seven separate document lists share one inspector. Put **Selected object** and **Path** first. Combine saved definitions into a searchable index with type filters. Show the selected definition's name, source and **Open in Repeat options** or equivalent. Keep data binding available on the fields.

**Interaction** — Selecting a definition reveals its source and any field bindings. A specialist editor opens on that same definition and carries over pending values. The object section continues to identify the source artwork.

**Acceptance test** — With automatic updates off, change the row gap to 4 pt and open Repeat options. Verify Fold grid is selected, the column gap still has its binding and the copies change only on Update this.

<details><summary>Visible labels and values</summary>

- Selected object
- Graphic style · Paper edge
- Path · 16 anchors
- Saved definitions
- Find a definition
- Type · Repeats
- Fold grid · Source · Fold mark on page 7
- Column gap 6 pt · Row gap 4 pt
- Column gap · Bound to spacing
- Copies need updating. Automatic updates are off for all five Draw generators.
- Update this
- Repeat options…

</details>

### 24.02 · Graphic styles

**Styles → Graphic** · [Source · graphic-styles-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/graphic-styles-panel.tsx#L412-L459)

> Screen `draw-graphic-styles.png` (design archive): Draw · Graphic styles — Fold mark · Local changes

**Design rationale** — Delete asks for confirmation, but Redefine invokes the command directly. A local override can be replaced. Show a miniature appearance and “Update 14 linked objects, including 2 with overrides” before committing. Offer **Review overrides** and **Save as new style**.

**Interaction** — Preview the selected object’s fill and stroke stack beside the saved appearance. Review takes you to each override and back. Redefine opens a confirmation naming all affected objects before writing.

**Acceptance test** — Override one instance on page 9, review it from page 7, then save the current appearance under a new name. The page 9 instance keeps its local changes and its original style link.

<details><summary>Visible labels and values</summary>

- Document · Libraries
- Find a graphic style
- Paper edge · 14 links · 2 local overrides
- Fine keyline · 3 links · 0.5 pt stroke
- Selected appearance
- Fill · Vermilion
- Stroke · 1 pt · Black
- Review overrides · 2 objects
- Redefining Paper edge will update 14 linked objects, including 2 with local changes.
- Redefine…
- Save as new…

</details>

### 24.03 · Symbols

**Assets → Symbols** · [Source · symbols-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/symbols-panel.tsx#L369-L457)

> Screen `draw-symbols.png` (design archive): Draw · Symbols — Fold mark · 2 of 8 selected

**Design rationale** — The circle that chooses a definition sits alongside Replace, Place, Redefine and Delete. Separate **Selected instances** from **Definition**. Give each definition an artwork thumbnail, name and usage count. Move 9-slice insets beside a diagram with draggable guides. Spell out how many instances would lose edits.

**Interaction** — Preview replacement on the selected instances while retaining position and scale. The Definition tab shows usage, a thumbnail with draggable 9-slice guides and the scope of any redefinition.

**Acceptance test** — Replace two of eight outlines with Solid. Verify five Solid and six Outline instances, then open Redefine for Outline and check the confirmation names six affected instances.

<details><summary>Visible labels and values</summary>

- Selected instances · Definition
- Replace with
- Find a symbol
- Fold mark · Solid · 3 existing instances
- Fold mark · Outline · 8 existing instances
- Section star · 4 existing instances
- Keep instance transforms · On
- 9-slice guides · 4 insets
- Only the two selected outlines will change. Six outlines will keep their link.
- Cancel
- Replace 2

</details>

### 24.04 · Live paint

**Draw → Regions** · [Source · live-paint-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/live-paint-panel.tsx#L307-L364)

> Screen `draw-live-paint.png` (design archive): Draw · Live paint — Fold grid · 18 regions

**Design rationale** — “Area 17” and a swatch name give little spatial information. Highlight the region on hover and keyboard focus, filter to unfilled regions and show a count of lost fills before regenerating. Rename the row action **Remove fill**. Explain when [history excludes the group record](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/live-paint-panel.tsx#L72-L99).

**Interaction** — Focus a row to outline its region without changing the selection. Show edge locates a gap before a rebuild. Explain before Remove fill or Release that Undo cannot restore the group record.

**Acceptance test** — Open the boundary of region 17 with automatic updates off. Focus its row, then choose Show edge. Verify the gap is marked and its existing fill survives until Update this.

<details><summary>Visible labels and values</summary>

- All 18 · Filled 15 · Empty 3
- Bucket fill · Vermilion
- #bb201f · #820f11 · #e43420 · #fa7250 · #efa463 · #f2d69f
- Near the edited edge
- Region 16 · Coral
- Region 17 · Vermilion
- Region 18 · Empty
- Remove fill · Region 17
- Auto-update all five Draw generators · Off
- The edited edge opens region 17. Updating will remove its Vermilion fill.
- Show edge
- Update this

</details>

### 24.05 · Pattern options

**Swatches → Pattern** · [Source · pattern-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/pattern-panel.tsx#L438-L505)

> Screen `draw-pattern-options.png` (design archive): Draw · Pattern options — Accordion · Pattern swatch

**Design rationale** — Save swatch, Done, Release and Delete copies produce different combinations of swatch, artwork and editability. Label the primary exit **Save swatch and remove copies**. Offer **Save and keep copies** alongside it. Preview tile boundaries and distinguish saved opacity from temporary dimming. Warn of the [IDML fallback](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/pattern-panel.tsx#L68-L91) before interchange.

**Interaction** — Pair Save swatch with a visible choice to remove or keep the copies. Hovering either choice previews the result. Dimming the preview leaves saved opacity alone. Release keeps editable artwork without saving a swatch.

**Acceptance test** — Save a brick pattern twice in separate copies of the file, once with each exit choice. Verify both swatches reopen with the same spacing and full opacity, and only Keep copies retains the copies.

<details><summary>Visible labels and values</summary>

- Layout · Brick by row
- Horizontal gap −2 pt · Vertical gap 4 pt
- Row shift 50% · Copy opacity 100%
- Overlap · Left in front
- Dim preview only · On
- Auto-update all five Draw generators · Off
- After saving · Remove copies
- The original stays. IDML displays a fallback color for this pattern.
- Cancel
- Save swatch

</details>

### 24.06 · Repeat options

**Draw → Repeat** · [Source · repeat-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/repeat-panel.tsx#L68-L108)

> Screen `draw-repeat-options.png` (design archive): Draw · Repeat options — Fold rosette · Radial repeat

**Design rationale** — Radial totals include the original. Pair the placed count with the requested total, for example “1 original + 7 copies”. Show clipped or excluded copies in an outline preview. Replace bare exit labels with **Expand into separate objects** and **Remove copies, keep original**.

**Interaction** — Count the original in the requested total. Outline clipped regions on the page even when a copy is entirely hidden. Expand converts copies into independent artwork. Remove copies leaves the source in place.

**Acceptance test** — Request eight positions near the edge of a frame, enable clipping and update. Confirm seven copies exist, then remove copies and check the source coordinates and size are unchanged.

<details><summary>Visible labels and values</summary>

- Radial · Grid · Mirror
- Total positions 8 · Radius 48 pt
- Start angle 0° · Arc 360°
- Rotate copies with the arc · On
- Clip copies to frame · On
- 1 original + 7 copies · 2 copies partly clipped
- Show clipped outlines · On
- Auto-update all five Draw generators · Off
- Expand · Keep all objects
- Remove copies · Keep original
- Select copies
- Update this

</details>

### 24.07 · Blend options

**Draw → Blend** · [Source · blend-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/blend-panel.tsx#L346-L439)

> Screen `draw-blend-options.png` (design archive): Draw · Blend options — Fold progression · 2 endpoints

**Design rationale** — Steps gets a count while Distance and Smooth color get explanations. The [calculation lacks a measured spine and endpoint colors](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/blend-panel.tsx#L260-L271). Add a lightweight path strip showing spacing, direction and easing. Give an estimate only when inputs allow it. Distinguish travel direction from paint order using two different diagrams.

**Interaction** — Draw directional markers along the spine and show stacking at overlaps. Compute a distance-based estimate only after measuring the current spine. With automatic updates off, identify stale copies and offer a local rebuild.

**Acceptance test** — Replace a straight spine with a longer curve in Distance mode and verify the predicted count changes. Reverse paint order and confirm every shape retains its position.

<details><summary>Visible labels and values</summary>

- Spacing · Specified steps
- Steps · 7
- 2 ends + 7 steps · 9 shapes
- Align to · Path
- Spine and order
- Spine · Fold curve
- Reverse travel direction · Off
- Reverse paint order · On
- Auto-update all five Draw generators · Off
- The last shape paints behind the first. Positions stay the same.
- Change spine…
- Update this

</details>

### 24.08 · Objects on path

**Draw → Path distribution** · [Source · objects-on-path-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/objects-on-path-panel.tsx#L67-L107)

> Screen `draw-objects-on-path.png` (design archive): Draw · Objects on path — 4 markers · 1 path

**Design rationale** — The last selected item becomes the path. Explicitly identify it with a colored outline and a named **Change path** action. Replace “+ On path” with “Move 4 objects onto path”. Show numbered destinations, pivot and direction. Explain how Release restores original positions.

**Interaction** — Number each destination on the highlighted path. Change path lets the user correct a mistaken selection order in place. Moving uses the original objects and saves their coordinates for Release.

**Acceptance test** — Select the path first and the four markers last. Choose Change path, assign Fold curve, move all four, then release and compare the four positions with their starting coordinates.

<details><summary>Visible labels and values</summary>

- Fold curve · Path · last selected
- Distribution · Evenly spaced
- Pivot Center · Offset 0 pt
- Align to the path · On
- Reverse order · Off
- Keep objects on page · On
- Auto-update all five Draw generators · Off
- Positions 1–4 show where the markers will move. Release restores their starting positions.
- Change path
- Move 4 to path

</details>

### 24.09 · Path options

**Draw → Path** · [Source · path-options-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/path-options-panel.tsx#L745-L819)

> Screen `draw-path-options.png` (design archive): Draw · Path options — Fold outline · 1 closed path

**Design rationale** — Regroup the [eleven operations](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/commands/path-options.ts#L126-L159) into **Create** for arc, spiral, two grids and flare, **Modify** for offset, simplify, outline and width profile, **Select** for matching stroke weight and **Convert** for rasterization. Keep direct menu entry and the [Simplify outline preview](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/path-options-panel.tsx#L362-L389). Label irreversible changes in editability and offer **Keep original** for conversion.

**Interaction** — Open the relevant operation directly from the menu. Check eligibility against the current selection before showing a preview. Conversion explains the loss of editable paths and offers to keep the original.

**Acceptance test** — Simplify a 48-anchor path, cancel, then switch to Create. Confirm the preview clears, the original still contains 48 anchors and Undo has no new entry.

<details><summary>Visible labels and values</summary>

- Modify · Create · Select · Convert
- Operation · Simplify
- Tolerance 0.4 pt · Corner angle 45°
- Show original outline · On
- Preview result · On
- 48 → 19 anchors. The path remains closed.
- Other modifications · 3 operations
- Cancel
- Simplify path

</details>

### 24.10 · Image trace

**Draw → Trace** · [Source · image-trace-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/image-trace-panel.tsx#L257-L321)

> Screen `draw-image-trace.png` (design archive): Draw · Image trace — Paper fold · Existing trace

**Design rationale** — Trace and Re-trace are adjacent, and only the latter tests trace state for enablement. Identify the source image, existing trace and [replacement risk](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/image-trace-panel.tsx#L59-L84). Offer a comparison and **Trace as copy**. Put the effect of replacing a linked source beside the live option.

**Interaction** — Compare the placed image and existing trace at the same zoom. When a linked image changes, identify any manual edits that would be replaced. Keep the existing artwork available until replacement is confirmed.

**Acceptance test** — Edit three regions, relink the source and choose Trace as copy. Confirm both traces remain, the original still has its edits and Undo removes only the new trace.

<details><summary>Visible labels and values</summary>

- Source · Trace · Compare
- Mode · Color
- Paths · Curves
- Colors 12 · Ignore below 4 px
- Ignore white · On
- Re-trace on link change · Off
- Replacing this trace discards edits in 3 regions. Trace a copy to retain them.
- Replace…
- Trace as copy

</details>

### 24.11 · Recolor artwork

**Color → Recolor** · [Source · recolor-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/recolor-panel.tsx#L338-L395)

> Screen `draw-recolor-artwork.png` (design archive): Draw · Recolor artwork — Fold mark · 4 source colors

**Design rationale** — Keep the current-to-new mapping, usage counts and Reset. The new value is a color chip alone. Add target swatch name or value, spot/process label, retained tint and a per-row lock for protected brand inks. Group identical destinations in Reduce colors.

**Interaction** — Select a mapping to see both ink types, tint and use count. Lock inks by name. When reducing colors, group source rows that share a destination and identify the affected shapes on focus.

**Acceptance test** — Lock the 65% Fold red spot tint and merge Coral and Scarlet into Vermilion. Apply to one mark. Confirm six uses change there, both spot tints survive and a second mark stays unchanged.

<details><summary>Visible labels and values</summary>

- Library · Harmony · Reduce
- Color group · Paper tones
- #bb201f · #820f11 · #e43420 · #fa7250 · #efa463 · #f2d69f
- Map selected artwork
- Current / New / Uses · Coral / Vermilion / 4 · Scarlet / Vermilion / 2 · Peach / Straw / 1 · Fold red / Locked / 2
- Fold red · Spot · 65% tint
- Keep existing tints · On
- Preview on selection · On
- Two source colors now share Vermilion. The remaining artwork keeps its colors.
- Reset
- Apply colors

</details>

### 24.12 · Generative

**Draw → Generate** · [Source · generative-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/generative-panel.tsx#L102-L151)

> Screen `draw-generative.png` (design archive): Draw · Generative — Page 7 · Vector illustration

**Design rationale** — Automatic first tries the agent, then may use local generation. Recolor has a separate [request including swatch identifiers, values, names and usage](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/commands/generative.ts#L346-L383). State the route and data beside each action. If [tracing fails after placement](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/commands/generative.ts#L329-L343), offer **Keep image**, **Retry trace** or **Remove image**.

**Interaction** — Explain each route next to its action. Automatic tries the agent first. Recolor separately discloses the prompt and swatch IDs, names, values and counts sent through the editor proxy. Local tracing can resume from a placed image.

**Acceptance test** — Choose local generation and simulate a failed trace. Retry once and check there is still one placed source. Open Recolor and confirm its separate data disclosure appears before sending.

<details><summary>Visible labels and values</summary>

- Text to vector · Recolor
- Prompt · Folded scarlet paper fan
- Route · Local image + trace
- On this device · The prompt stays on this device.
- Result
- 1 · Place image · Complete
- 2 · Trace outlines · Failed
- The image is already on page 7. Retry tracing to use the same picture.
- Remove placed image
- Keep image
- Retry trace

</details>

### 24.13 · Brushes

**Draw → Brush library** · [Source · brushes-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/draw/packages/draw-bundle/src/panels/brushes-panel.tsx#L213-L258)

> Screen `draw-brushes.png` (design archive): Draw · Brushes — Vector stroke · Fold curve

**Design rationale** — A named library row applies the brush immediately, while options need a separate Apply. Show stroke samples and width profiles on the same reference path. Preview on focus, commit on activation and mark uncommitted options. Label this panel **Vector brushes** in search to distinguish raster presets.

**Interaction** — Find this panel under Vector brushes. Use a common reference path for all samples. Arrow keys audition styles on the selected path. Enter applies the pending sample and options together.

**Acceptance test** — Browse Art, Scatter and Pattern brushes with the keyboard. Verify no document changes until Enter, then undo once and compare the restored stroke and width profile.

<details><summary>Visible labels and values</summary>

- Document · Libraries
- Folded edge · Art brush · applied
- Paper grain · Scatter brush
- Accordion · Pattern brush
- Stroke options
- Size · 85%
- Width profile · Taper both ends
- Previewing a new width profile on the selected path.
- Revert
- Apply stroke

</details>

## 25 · Image module

Keep the source, layer, mask, pixel selection and draft visible. Separate live pixel preview, placement, document commit and a saved image copy.

[Image](#2501--image) · [Image properties](#2502--image-properties) · [Clone Source](#2503--clone-source) · [Brush settings](#2504--brush-settings) · [Brush presets](#2505--brush-presets)

### 25.01 · Image

**Image → Adjust and layers** · [Source · image-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/image-panel.tsx#L2465-L2559)

> Screen `image-image.png` (design archive): Image · Image — Paper fold.jpg · Mask · 18% selected

**Design rationale** — Preserve the sticky actions and status line. Add a persistent line such as “Cover.jpg · Sky layer · mask · 18% selected”. Put **Adjust**, **Layers**, **Select**, **Retouch** and **Output** in an internal section chooser, with search across all groups. Offer a link from the current tool to its options. Separate preview, document commit and file copy as described in section 02.

**Interaction** — Keep the target, pending changes and actions visible while scrolling. The task chooser opens Adjust, Layers, Select, Retouch and Output. Preserve zoom and scroll per task. Saving a copy opens file options separately.

**Acceptance test** — At a narrow dock width, move from a layer mask to Curves, visit Output and return. Confirm the selected mask, curve point, preview state, scroll position and 150% zoom survive.

<details><summary>Visible labels and values</summary>

- Find an adjustment or tool
- Task · Adjust
- Paper fold · Layer mask · 18% selected · 150% zoom
- Curves
- Channel · RGB
- Input 167 · Output 206
- Live preview · On
- Unsaved preview. Apply changes the placed image in Issue 04.
- Save copy…
- Apply to image

</details>

### 25.02 · Image properties

**Properties → Pixel selection** · [Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/properties-panel.ts#L428-L495)

> Screen `image-image-properties.png` (design archive): Image · Image properties — Paper fold.jpg · Adjustment layer

**Design rationale** — Keep the existing mask and smart object conditions. An adjustment layer can expose ten groups, including two hue/saturation sections. Show changed groups and the active adjustment first, with a searchable **All properties** view. Put the layer name beside the active group, and preserve the ability to bind individual fields.

**Interaction** — Show master settings and individual hue ranges in one group. Sort active and changed adjustments first. Keep a binding indicator on a collapsed section, and end pending edits before changing the target layer.

**Acceptance test** — Switch from Red balance to a smart object and back. Verify the smart object exposes its own settings, Red balance keeps its values and the closed Tone group still reports one binding.

<details><summary>Visible labels and values</summary>

- Changed · All properties
- Find a layer property
- Red balance · Adjustment layer · mask attached
- Hue and saturation
- Range · Reds
- Hue · +8°
- Saturation · +12%
- Lightness · −4%
- Layer mask · Density 90%
- Tone · 1 bound value
- Reset range
- Show bindings

</details>

### 25.03 · Clone Source

**Retouch → Sample sources** · [Source · retouch-sections.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/sections/retouch-sections.tsx#L561-L642)

> Screen `image-clone-source.png` (design archive): Image · Clone Source — Paper fold.jpg · Clone stamp

**Design rationale** — Five numbered radio buttons only reveal coordinates for the active slot. Show a sample thumbnail or **Empty** on each. Expose **Set source** plus the Alt-click hint. Give the group arrow-key selection. Move [video frame offset](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/sections/retouch-sections.tsx#L740-L755) out of still-image workflows.

**Interaction** — Arrow keys move between five source slots. Populated rows show a sample, anchor and transform. Activating Set source arms the next image click. Reset affects only the active transform. Video offsets appear only for video.

**Acceptance test** — Sample two sources and flip the second. Move back and forth with the arrow keys, reset the second transform and confirm both anchors and the first transform remain intact.

<details><summary>Visible labels and values</summary>

- Saved sources
- 1 · Paper grain · 410, 285 px
- 2 · Fold edge · 612, 344 px
- 3 · Empty
- 4 · Empty
- 5 · Empty
- Width 100% · Height 100%
- Flip horizontal · On
- Overlay · Visible · 50%
- Alt-click the image to sample into slot 2.
- Reset transform
- Set source

</details>

### 25.04 · Brush settings

**Image → Brush options** · [Source · brush-settings-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/brush-settings-panel.tsx#L1609-L1659)

> Screen `image-brush-settings.png` (design archive): Image · Brush settings — Retouch · Paper grain · 20 px

**Design rationale** — The [16 panes](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/brush-settings-panel.tsx#L100-L117) occupy a list beside a parameter column. On narrow docks replace the side list with a full-width chooser. Separate viewing a pane from enabling it. Group **Tip and dynamics**, **Texture and paint**, **Input and symmetry**, **Tool-specific options**. Extend the existing tip outline to a sample stroke with pressure and spacing.

**Interaction** — Use a full-width chooser for all 16 panes, grouped by tip and dynamics, paint and texture, input and symmetry, and tool options. Viewing a pane never toggles it. Pressure and spacing alter the sample only.

**Acceptance test** — At 280 px width, open disabled Scattering and verify it stays off. Enable it and adjust Scatter. The sample changes without painting on the page, and the brush persists after switching tools.

<details><summary>Visible labels and values</summary>

- Group · Tip and dynamics
- Pane · Scattering
- Use scattering · On
- Scatter · 60%
- Both axes · On
- Count 2 · Count jitter 15%
- Control · Pen pressure
- Tip spacing · 20%
- The sample previews the next stroke. An active stroke keeps its starting settings.
- Reset pane
- Save preset…

</details>

### 25.05 · Brush presets

**Image → Presets** · [Source · brush-presets-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/brush-presets-panel.tsx#L141-L209)

> Screen `image-brush-presets.png` (design archive): Image · Brush presets — Retouch · Raster brushes

**Design rationale** — The size is the apply button and the name is an editable input. Make the sample and name one selectable row. Move rename to F2 and the row menu. Unify the [embedded ABR reader](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/image-panel.tsx#L3873-L3889) with this browser. Explain what ABR omits beside **Export**, where the [JSON option](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/image/glue/src/panels/brush-presets-panel.tsx#L56-L70) preserves more settings.

**Interaction** — Treat the sample and name as one selection target. Preview a preset on focus and apply on activation. Rename with F2 or the row menu. The Image panel opens this same library for importing and exporting.

**Acceptance test** — Import two 20 px brushes with different tips. Rename the inactive brush with F2, verify the active brush stays selected, then compare the settings retained by ABR and JSON export.

<details><summary>Visible labels and values</summary>

- Find a brush preset
- Paper grain · 20 px · sampled tip
- Soft round · 20 px · round tip
- Dry edge · 36 px · sampled tip
- Define from selection
- Library files
- Export format · Paged presets · JSON
- JSON keeps every setting. ABR export lists any unsupported settings first.
- Import…
- Use preset

</details>

## 26 · Doc module

Keep the manuscript location and revision visible. Tell the editor which content can be saved back to the original format before they invest in changes.

[Document outline](#2601--document-outline) · [Word properties](#2602--word-properties) · [References](#2603--references) · [Review](#2604--review) · [Content control](#2605--content-control) · [Story map](#2606--story-map)

### 26.01 · Document outline

**Map → Headings** · [Source · outline-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/panels/outline-panel.tsx#L260-L448)

> Screen `doc-document-outline.png` (design archive): Doc · Document outline — Paper study.docx · 8 pages

**Design rationale** — Keep navigation by heading occurrence. Move **Saving back to Word** from below the outline, styles, swatches and diagnostics to the filename. If the [original file would export unchanged](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/messages.ts#L45-L47), show “Word export keeps the original text” there and at export. Put **Import details** behind a count and allow long warnings to expand by keyboard.

**Interaction** — Keep export limits beside the filename during navigation. Locate a heading by its specific occurrence, even when two headings share the same words.

**Acceptance test** — Navigate to the second Fold tests heading. Focus lands on page 6 and the original-text warning remains visible after scrolling.

<details><summary>Visible labels and values</summary>

- Word export keeps the original text. Save a Paged copy to keep your edits.
- Find a heading
- Headings
- The shape of paper · 1
- Fold tests · First occurrence · p. 2
- Material studies · 4
- Fold tests · Second occurrence · p. 6
- Sources · 8
- Styles and colors · 18 styles
- Import details · 2 warnings
- Save a copy
- Go to heading

</details>

### 26.02 · Word properties

**Properties → Word** · [Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/panels/properties-panel.ts#L71-L143)

> Screen `doc-word-properties.png` (design archive): Doc · Word properties — Paper study.docx · p. 6

**Design rationale** — The panel places Document, Mail merge, Block and Run in one stack. Show **Document** as a summary, **Mail merge** when fields exist, and **Paragraph → Text run** as a linked selection. Show a short excerpt and its style above the run editor. Clear the old run immediately when its parent changes. Keep the technical names searchable.

**Interaction** — Clear the run editor as soon as its parent paragraph changes. Highlight the linked words on the page before allowing a write.

**Acceptance test** — Choose run 2 of paragraph 18, edit it and undo. Paragraph 17 with the same opening words keeps its text and formatting throughout.

<details><summary>Visible labels and values</summary>

- Document · 8 pages
- Mail merge · 3 fields
- Paragraph
- Block · 18 · The crease holds…
- Paragraph style · Body text
- Text run
- 1 · The crease · Body text
- 2 · holds its shape · Emphasis · 3 words
- Run text · holds its shape
- Editing this run keeps the surrounding text and paragraph style.
- Revert
- Apply text

</details>

### 26.03 · References

**Doc → References** · [Source · references-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/panels/references-panel.tsx#L392-L425)

> Screen `doc-references.png` (design archive): Doc · References — Paper study.docx · Section 2

**Design rationale** — Six sections share one column. Group **Links** (bookmarks and cross-references), **Fields and index**, **Notes** and **Section setup**. Open the requested section with focus in its first field. Separate the current section’s margins and paper size from inserting a reference. Show the section number and affected page range before applying.

**Interaction** — Open directly in the requested reference type with focus in its first field. Keep the insertion point while browsing other notes. Put paper and margin settings under Setup with the section’s page range.

**Acceptance test** — Invoke Footnote after “shape” on page 6, visit an existing note and return. Inserting places the marker at the original caret and leaves section 1 untouched.

<details><summary>Visible labels and values</summary>

- Notes · Links · Fields · Setup
- Insert at the caret
- After “holds its shape” · Page 6 · paragraph 18
- Note type · Footnote
- Note text · Tested on 140 gsm stock.
- The note will appear at the foot of page 6.
- Notes in this section
- 1 · Paper grain · p. 5
- 2 · Fold angle · p. 6
- Cancel
- Insert note

</details>

### 26.04 · Review

**Doc → Revision review** · [Source · review.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/word/review.tsx#L738-L858)

> Screen `doc-review.png` (design archive): Doc · Review — Word changes · Paper study.docx

**Design rationale** — Name the destination **Word changes and comments** in global search. Keep tracking and markup as persistent controls, with **Changes** and **Comments** as separate lists. Move document-wide and author-wide decisions below a scope picker with counts. Give each change a keyboard-focusable “Show in text” action alongside Accept and Reject.

**Interaction** — Make Show in text keyboard accessible. Accept and Reject act on the focused revision. A separate bulk menu names the author or document and the count before committing.

**Acceptance test** — Filter to Mina, reveal the second change and reject it. Undo restores exactly that change. Switching markup off and on preserves all five revisions.

<details><summary>Visible labels and values</summary>

- Track changes · On
- Show markup · All changes
- Changes · Comments
- Author · Mina Cole · 2 of 5
- Added “holds its shape” · Mina Cole · p. 6
- Show in text · p. 6
- Deleted “rigid” · Mina Cole · p. 7
- Decision applies to · 1 change
- Decide by author · 2 changes
- Reject
- Accept

</details>

### 26.05 · Content control

**Doc → Fields** · [Source · control-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/panels/control-panel.tsx#L45-L129)

> Screen `doc-content-control.png` (design archive): Doc · Content control — Paper study.docx · Stock finish

**Design rationale** — A new control at the caret [opens the panel automatically](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/word/contribute.ts#L321-L332). Offer a compact in-place affordance when the user has pinned another panel. The choice field maps an unmatched value to index zero. Show the imported value or “Choose a value” explicitly. Preserve the existing lock notice.

**Interaction** — Leave Apply choice disabled until a valid value is selected. Show locked controls with a reason. With another panel pinned, open the same choice list beside the control.

**Acceptance test** — Visit a matched control, an unmatched control and a locked control. The unmatched value survives dismissal and the locked control never accepts a change.

<details><summary>Visible labels and values</summary>

- Dropdown list
- Control · Stock finish
- Editing · Unlocked
- Imported value · Soft touch
- Soft touch is missing from this list. The original value stays until you choose a replacement.
- Replacement
- Available values · 3 options
- Use the arrow keys to visit nearby controls without closing your pinned panel.
- Keep original
- Apply choice

</details>

### 26.06 · Story map

**Map → Story locations** · [Source · story-map-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/story/story-map-panel.tsx#L68-L158)

> Screen `doc-story-map.png` (design archive): Doc · Story map — Fieldwork · 14 stories

**Design rationale** — Reuse its opening words, frame buttons, unplaced status and final-frame overset jump inside Stories. Make **All**, **Overset** and **Unplaced** filters from the summary. Label repeated page chips with their frame order and use printed folios when available. The [current label function](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/doc/packages/doc-bundle/src/story/contribute.tsx#L234-L265) uses the page index plus one. Keep Story view as the editing destination.

**Interaction** — Give each frame a tab stop with its ordinal and printed folio. Jump to the last frame for overset copy. Story view remembers the originating frame and text range.

**Acceptance test** — On a thread with two frames on folio vi, reach the second by keyboard, jump to the last frame on vii and return from Story view with the same frame selected.

<details><summary>Visible labels and values</summary>

- Overset · All · Unplaced
- Find by opening words
- 2 stories need space
- The first fold holds… · 3 frames · 18 words overset
- Frame 1 · Opening · p. vi
- Frame 2 · Continuation · p. vi
- Frame 3 · Last frame · p. vii
- 18 words follow the last visible line.
- To reverse the crease… · 2 frames · 6 words overset
- Go to frame
- Open story

</details>

## 27 · Web module

Distinguish source, browser preview and publication rendering. Preserve drafts by frame, and make the last committed version identifiable.

[Web source](#2701--web-source) · [Web frame properties](#2702--web-frame-properties)

### 27.01 · Web source

**Web → Source** · [Source · web-source-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/web-source-panel.tsx#L1463-L1656)

> Screen `web-web-source.png` (design archive): Web · Web source — Fold guide · p. 7 · Unsaved draft

**Design rationale** — Organize the long stack into **Code** (HTML, CSS, tags, element inspection), **Inputs** (variables and data), **Layout** (media, overflow and thread) and **Check** (preview, diagnostics, render results). Pin the frame name, draft state and [Save to document](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/web-source-panel.tsx#L1859-L1901). The [preview copy](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/web-source-panel.tsx#L226-L243) both warns of rendering differences and promises the same preview on canvas. Use “Browser preview of draft” and “Save to update the publication rendering”.

**Interaction** — Keep a separate draft for each frame and show which version is being previewed. After a successful save, offer the publication result in Check with the actual overflow and font report.

**Acceptance test** — Change the heading in frame A, inspect frame B, return and simulate a failed save. Frame A retains the draft and the canvas still shows its previous saved text.

<details><summary>Visible labels and values</summary>

- Code · Inputs · Layout · Check
- Source · HTML
- &lt;article&gt;   &lt;h2&gt;Fold guide&lt;/h2&gt; &lt;/article&gt;
- Inspect heading · Line 2
- CSS · 12 rules
- Browser preview of draft
- Fold guide
- Newsreader is unavailable in this preview. Save to update the publication rendering.
- Last saved rendering · p. 7
- Revert
- Save to document

</details>

### 27.02 · Web frame properties

**Properties → Web content** · [Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/properties-panel.ts#L69-L135)

> Screen `web-web-frame-properties.png` (design archive): Web · Web frame properties — Fold guide · p. 7

**Design rationale** — Put **This frame** beside Render and CSS variables, and **Entire document** beside Document values. Link directly to local variables in Web source. Show a warning before a saved frame property conflicts with an unsaved source option. Replace the generic “Print” implication with the actual [media class behavior](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/web/packages/web-bundle/src/panels/web-source-panel.tsx#L210-L217).

**Interaction** — Name the affected scope when editing a shared document value. Reconcile conflicting frame settings against the source draft before writing either version.

**Acceptance test** — Give two frames distinct local gaps. Updating the shared issue number changes both frames. Saving a stale draft prompts for its conflicting overflow setting and preserves both gaps.

<details><summary>Visible labels and values</summary>

- This frame · Entire document
- Rendering
- Body class · media-print
- This class styles the frame. Browser media queries still use screen.
- Overflow · Shrink to fit
- CSS variables
- --fold-gap · 12px
- Local inputs · Web source
- The source draft uses a different overflow setting. Review it before saving.
- Cancel
- Review draft

</details>

## 28 · Slide module

Slide identity survives reordering. Keep the deck, selected slide, placeholder and presenter notes distinct. Stage changes that affect the whole deck.

[Slides](#2801--slides) · [Notes](#2802--notes) · [Slide](#2803--slide) · [Transition](#2804--transition) · [Placeholder](#2805--placeholder) · [Deck](#2806--deck) · [Shapes](#2807--shapes) · [Icons](#2808--icons) · [Custom shows](#2809--custom-shows) · [Animations](#2810--animations) · [Text Pane](#2811--text-pane) · [Design](#2812--design)

### 28.01 · Slides

**Deck → Slide list** · [Source · slides-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/slides-panel.tsx#L218-L357)

> Screen `slide-slides.png` (design archive): Slide · Slides — Fieldwork.pptx · 4 of 12

**Design rationale** — Duplicate, Delete and Hide appear for the active, hovered or focused slide. Reserve a fixed action area so revealing them cannot shift neighboring thumbnails during a drag. Add a keyboard **Move to…** action, announce the new ordinal and keep the moved slide in view.

**Interaction** — Reserve a fixed space for actions so hovering cannot move a drop target. Offer a keyboard destination picker and announce the new ordinal while keeping the moved slide selected.

**Acceptance test** — Move slide 4 to position 12 using the keyboard. Its title and notes stay together. Hovering the neighboring slide leaves the drop area unchanged.

<details><summary>Visible labels and values</summary>

- Find a slide
- Paper studies
- 3 · Choosing a stock · Title and content
- 4 · The shape of paper · Section divider · Notes
- 5 · Fold sequence · Two columns
- 6 · Testing the grain · Hidden in show
- Moving slide 4 keeps its notes and animation sequence together.
- Moving slide 4 keeps its notes and animation sequence together.
- Duplicate
- Move to…

</details>

### 28.02 · Notes

**Presenter → Notes** · [Source · notes-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/notes-panel.tsx#L100-L193)

> Screen `slide-notes.png` (design archive): Slide · Notes — Slide 4 of 12 · Speaker notes

**Design rationale** — Keep the slide number and navigation. The text area commits on blur and sends failures to the log. Preserve drafts by slide ID, show an inline saved or retry state and flush edits before navigation or presentation. Use **Speaker notes** consistently, including the [fallback panel](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/activate.ts#L875-L888).

**Interaction** — Save before leaving or presenting. If saving fails, keep the draft keyed to the slide’s identity and name the affected slide in the retry message.

**Acceptance test** — Type on slide 4 and move immediately to slide 5 during a simulated write failure. Slide 5 keeps its own notes. Retry on slide 4 and verify the recovered text after reopening.

<details><summary>Visible labels and values</summary>

- The shape of paper · Section divider · 4 of 12
- Speaker notes
- Pass the folded sample around. Ask everyone to hold it against the light before showing the crease pattern.
- Couldn’t save these notes. Your draft is still attached to slide 4.
- Previous slide · 3 · Stock
- Next slide · 5 · Folds
- Speaker notes stay off the audience screen.
- Revert
- Retry save

</details>

### 28.03 · Slide

**Properties → Slide** · [Source · slide.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/schema/slide.json#L1-L29)

> Screen `slide-slide.png` (design archive): Slide · Slide — Slide 4 · The shape of paper

**Design rationale** — “Slide number” is a reorder operation. Present it as **Move to position**, with a read-only current position above. Offer named layout thumbnails. Explain “Hide from slide show” beside the control and state that print and export still include the slide.

**Interaction** — Keep the current position read-only and show the destination as a distinct reorder action. Layout choices preview their named placeholders. State the print and export effect beside the visibility switch.

**Acceptance test** — Enter 13 in a 12-slide deck. The control explains the allowed range and keeps slide 4 in place. Enter 6, move and verify the new position.

<details><summary>Visible labels and values</summary>

- Layout
- Slide layout · Section divider
- Title · The shape of paper
- Picture · Paper fold
- Position in deck
- Current position · 4 of 12
- Move to position · 6
- Hide from slide show · Off
- Hidden slides remain in print and export.
- Cancel
- Move slide

</details>

### 28.04 · Transition

**Slide → Transitions** · [Source · slide.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/schema/slide.json#L90-L127)

> Screen `slide-transition.png` (design archive): Slide · Transition — Slide 4 · The shape of paper

**Design rationale** — Separate **Effect entering this slide** from **Advance to next slide**. Translate direction codes into arrows with names. Show seconds consistently with Animations, preserve millisecond precision and distinguish “Never” from zero delay. Label actual playback approximations separately from the effect retained for export.

**Interaction** — Preserve millisecond precision while using seconds in both timing panels. For an imported effect the player approximates, name the preview effect and the original retained for export.

**Acceptance test** — Set duration to 0.755 s, turn off automatic advance and reopen. The duration is unchanged and the advance delay still reads Never, distinct from 0 s.

<details><summary>Visible labels and values</summary>

- Effect entering this slide
- Effect · Push
- Direction · ← Left
- Duration · 0.750 s
- Advance to next slide
- On click · On
- Advance automatically · Off
- Advance after · Never
- Preview plays the transition from slide 3 to slide 4.
- Reset
- Preview

</details>

### 28.05 · Placeholder

**Properties → Placeholder** · [Source · placeholder.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/schema/placeholder.json#L1-L65)

> Screen `slide-placeholder.png` (design archive): Slide · Placeholder — Slide 4 · Section divider

**Design rationale** — Lead with the role and source layout, such as “Title from Section divider”. Place the read-only matching index in Details. Show a text editor only for text-bearing targets. For images and charts, link to the matching editing action.

**Interaction** — Switch the editor immediately when the placeholder role changes. Keep the matching index read-only in Details and direct each role to the corresponding editor.

**Acceptance test** — From the title, select the picture. The text editor disappears, Crop targets Paper fold, and returning to the title reveals its unchanged text.

<details><summary>Visible labels and values</summary>

- Picture · From Section divider
- Placed content
- Image · Paper fold
- Fitting · Fill frame
- Matching details · Index 2
- Replacing this picture keeps the layout placeholder.
- Crop
- Replace image

</details>

### 28.06 · Deck

**Presentation setup** · [Source · deck.json](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/schema/deck.json#L1-L33)

> Screen `slide-deck.png` (design archive): Slide · Deck — Fieldwork.pptx · Entire presentation

**Design rationale** — All five properties are read-only or derived. Use a compact overview with title, aspect ratio, dimensions and slide count. Expand fonts on demand and link unresolved faces to Fonts. Identify this as presentation-wide information even with a shape selected.

**Interaction** — Keep derived dimensions and counts read-only even when a shape is selected. Link a missing family directly to its entry in Fonts.

**Acceptance test** — Load a 900 × 600 pt deck. Verify the 3 to 2 ratio and exact dimensions, select a shape and confirm the deck summary remains unchanged.

<details><summary>Visible labels and values</summary>

- Presentation details
- Title · Fieldwork
- Slides · 12
- Aspect ratio · 16 to 9
- Width · 960 pt
- Height · 540 pt
- Fonts in use
- Newsreader · Available
- Source Sans 3 · Missing
- Open Fonts to check the replacement before sharing this deck.
- Open Fonts

</details>

### 28.07 · Shapes

**Insert → Shapes** · [Source · shapes-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/shapes-panel.tsx#L80-L115)

> Screen `slide-shapes.png` (design archive): Slide · Shapes — Slide 5 · Fold sequence

**Design rationale** — Keep category galleries. Translate preset identifiers into familiar names for search, tooltips and screen readers. Offer click to insert and drag to size, with a visible insertion preview. Offset repeated centered insertions so the previous shape remains reachable.

**Interaction** — Use the same plain-language name for search, tooltips and accessibility. Show a placement preview and offset consecutive centered insertions so both objects remain selectable.

**Acceptance test** — Search for Decision, hear its accessible name and press Enter twice. Select each diamond independently without moving the other.

<details><summary>Visible labels and values</summary>

- Find a shape by name
- Category · Flowchart
- Square · Diamond · Circle · Cylinder · File Text
- Decision · Flowchart · diamond
- Placement
- Position · Center of slide
- Width 108 pt · Height 72 pt
- Insert at the center or drag on the slide to set the size.
- Draw on slide
- Insert shape

</details>

### 28.08 · Icons

**Insert → Icons** · [Source · icons-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/icons-panel.tsx#L55-L105)

> Screen `slide-icons.png` (design archive): Slide · Icons — Slide 5 · Fold sequence

**Design rationale** — Add name and synonym filtering to the icon grid, show the focused icon’s name and keep **From a file…** next to search. Allow an optional placement target, retaining the current center-and-select behavior for quick insertion.

**Interaction** — Expose the focused icon’s name as the cursor moves through the gallery. Preserve the query, focus and placement target when a file picker closes without a selection.

**Acceptance test** — Search for next, cancel the file picker, and press Enter on Arrow right. The icon is inserted once at the chosen target and remains selected.

<details><summary>Visible labels and values</summary>

- Find icons by name or meaning
- From a file… · SVG
- Arrows
- Arrow Up · Arrow Down · Arrow Left · Arrow Right · Arrow Up Right
- Move Up Right · Undo · Redo · Rotate Cw · Refresh Cw
- Arrow right · Also found by “next”
- Place at · Center of slide
- The inserted icon stays selected for resizing.
- Insert icon

</details>

### 28.09 · Custom shows

**Present → Shows** · [Source · custom-shows-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/custom-shows-panel.tsx#L94-L244)

> Screen `slide-custom-shows.png` (design archive): Slide · Custom shows — Fieldwork.pptx · 2 shows

**Design rationale** — Separate keyboard show selection from playback. Use slide titles and thumbnails alongside numbers. Rename the row × to **Remove from show** and distinguish it from **Delete show**. For a duplicate name, show the validation error and restore the saved name on cancel.

**Interaction** — Keep show selection separate from playback. Address each occurrence independently. Put Delete show outside the slide list and restore the saved title when a duplicate rename is cancelled.

**Acceptance test** — Move the first occurrence of slide 4 down, remove its second occurrence and play the show. Slide 4 appears exactly once and the main deck keeps its order.

<details><summary>Visible labels and values</summary>

- Show · Studio visit
- Show name · Studio visit
- Playback order
- 1 · Choosing a stock · Deck slide 3
- 2 · The shape of paper · Deck slide 4 · first visit
- 3 · Fold sequence · Deck slide 5
- 4 · The shape of paper · Deck slide 4 · second visit
- Remove from show · Visit 1
- Reordering here leaves the 12-slide deck intact.
- Add slides
- Play show

</details>

### 28.10 · Animations

**Slide → Timing** · [Source · pane.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/anim/pane.tsx#L446-L545)

> Screen `slide-animations.png` (design archive): Slide · Animations — Slide 4 · The shape of paper

**Design rationale** — Keep **Sequence** visible, with **Add effect** opening the searchable gallery and **Timing and triggers** following the selected effect. The draggable row has a click handler and a 90-pixel timeline. Add keyboard row selection, a named trigger and a readable time summary. Retain the precise [numeric and move controls](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/anim/pane.tsx#L612-L798).

**Interaction** — Keep the sequence visible as timing changes. Allow keyboard reordering and name the predecessor again after each move. Add effect opens a searchable gallery.

**Acceptance test** — Adjust the second delay to 0.20 s by keyboard. Its start and end update to 0.60 s and 1.35 s after click 1 without scrolling horizontally.

<details><summary>Visible labels and values</summary>

- Sequence
- 1 · Title · Fade in · On click 1 · 0.40 s
- 2 · Paper fold · Fly in · After title · 0.75 s
- Arrow Up · Arrow Down · Copy · Trash2
- Timing and triggers
- Start · After previous
- Previous effect · Title · Fade in
- Delay 0.15 s · Duration 0.75 s
- Starts 0.55 s after click 1 and ends at 1.30 s.
- Add effect
- Preview

</details>

### 28.11 · Text Pane

**Diagram → Text outline** · [Source · smartart-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/smartart-panel.tsx#L41-L115)

> Screen `slide-text-pane.png` (design archive): Slide · Text Pane — Slide 5 · SmartArt text

**Design rationale** — Rename the search and dock entry **SmartArt text**. Connect each indented point to its diagram highlight. Explain read-only points with a visible state alongside the faded styling. Move Enter, Shift+Enter and Escape guidance next to the active editor.

**Interaction** — Use SmartArt text as the destination name in search. Highlight the matching diagram point on focus and keep hidden points discoverable with their read-only reason.

**Acceptance test** — Insert a line break in point 1.1 and save. Edit point 1.2 and press Escape. Only the first point changes and the hidden point remains read-only.

<details><summary>Visible labels and values</summary>

- Fold sequence
- 1 · Prepare · Level 1
- 1.1 · Score the sheet · Level 2
- 1.2 · First fold · Level 2
- 2 · Finish · Read-only · hidden in layout
- Selected point
- Text · Score the sheet
- Enter saves. Shift + Enter adds a line. Escape cancels the current edit.
- Cancel
- Save point

</details>

### 28.12 · Design

**Deck → Design** · [Source · design-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/slide/packages/slide-bundle/src/panels/design-panel.tsx#L260-L336)

> Screen `slide-design.png` (design archive): Slide · Design — Presentation themes · 12 slides

**Design rationale** — Name the panel **Presentation themes** to distinguish it from the workspace. Theme and variant cards apply immediately while the deck-wide explanation appears below the gallery. Put scope and font changes above it. Preview on the current slide before **Apply to whole deck**. Keep missing references and remapping visible when relevant.

**Interaction** — Make scope and font substitutions visible before the gallery. Preview locally, keep broken references visible and commit a deck-wide change in one undo step.

**Acceptance test** — Preview two variants and cancel. Undo history is unchanged. Apply Vermilion, verify all slides use it and undo once to restore the previous theme.

<details><summary>Visible labels and values</summary>

- Preview on slide 4
- Theme · Fieldwork
- Variant · Vermilion
- #15171c · #fffaf0 · #e1491f · #ff9159 · #284ad1 · #8ca0ee · #5b6b88 · #dde4f0
- Heading font · Newsreader
- Body font · Inter
- One chart uses a missing theme color. Review its mapping before applying.
- Review color mapping · 1 chart
- Applying updates all 12 slides. Preview leaves the deck unchanged.
- Cancel
- Apply to deck

</details>

## 29 · Publish module

Preview page, placement and conversion losses before importing paths. The original source and the destination page must be identifiable at the same time.

[Import PDF or AI as vectors](#2901--import-pdf-or-ai-as-vectors)

### 29.01 · Import PDF or AI as vectors

**File → Import artwork** · [Source · import-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/publish/packages/pdf-bundle/src/vectors/import-panel.tsx#L167-L258)

> Screen `publish-import-pdf-or-ai-as-vectors.png` (design archive): Publish · Import PDF or AI as vectors — Crease guide.pdf · Destination p. 7

**Design rationale** — Group **Source page**, **Placement** and **Text handling** above a scaled preview. Show source page number, destination page and resulting dimensions. Validate scale before Place. Keep the Illustrator PDF-only warning and explain what outlining does to text editability. The report [counts a filtered subset](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/publish/packages/pdf-bundle/src/vectors/import-panel.tsx#L72-L75) but lists all messages. Separate conversion losses from format notes so the count agrees.

**Interaction** — Validate scale before enabling Place and update the preview in document units. For Illustrator files, explain that only the embedded PDF is read. Count conversion losses separately from format notes.

**Acceptance test** — Place source page 2 at 50% on page 7. Check the 100 × 140 mm result and undo once. A blank scale inhibits placement without touching the publication.

<details><summary>Visible labels and values</summary>

- Source page
- Page · 2 of 4 · 200 × 280 mm
- Placement
- Page 7 · Scale 50%
- Final size · 100 × 140 mm
- Text handling · Editable text frames
- Outlining turns letters into paths. You lose text editing and search.
- Format notes · 1 note
- Cancel
- Place vectors

</details>

## 30 · Data module

Carry the query and its revision from input to proof and merge. Define the record set once. A sample result cannot certify a full run.

[Data workspace](#3001--data-workspace) · [Data overview](#3002--data-overview)

### 30.01 · Data workspace

**Data → Guided setup** · [Source · workspace-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/data/packages/data-bundle/src/panels/workspace-panel.tsx#L105-L148)

> Screen `data-data-workspace.png` (design archive): Data · Data workspace — Papers · In stock · 24 of 160

**Design rationale** — Six steps can consume three rows of a narrow dock. Give the sequence the width of the control bar. In compact mode show the current step, total, next and previous, plus direct access to other steps.

**Interaction** — Place all six steps in the wide toolbar and collapse them to one step selector in the dock. Recalculate filters immediately and keep one record selection for proof, validation and publishing.

**Acceptance test** — Set Stock quantity above zero, change steps and return. Preview and merge use the same 24 SKUs including 0042 with its leading zeros. Reordering source rows preserves overrides.

<details><summary>Visible labels and values</summary>

- Step · 2 of 6 · Choose records
- Include records where
- Column · Stock quantity
- Rule Greater than · Value 0
- Match updates by · SKU
- 24 unique SKUs. No duplicates.
- SKU / Stock / Qty · 0042 / Ivory / 16 · 0083 / Linen / 4 · 0115 / Kraft / 9
- Advanced query · SQL
- Next · Bind fields · 3 of 6
- Reset filter
- Use 24 records

</details>

### 30.02 · Data overview

**Data → Definitions** · [Source · objects-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/data/packages/data-bundle/src/panels/objects-panel.ts#L84-L142)

> Screen `data-data-overview.png` (design archive): Data · Data overview — Fieldwork · Document data

**Design rationale** — The overview collects multiple definition lists. A price field should surface its source, query, binding count and pages in use. The route back should reopen that exact field.

**Interaction** — Pass the selected field, query and frame into the corresponding workspace step. Back to overview restores the same filtered list, selection and scroll position.

**Acceptance test** — Open the mapping for Price caption, inspect its exact frame on page 7 and return. Focus returns to that row even if a different query also exposes Unit price.

<details><summary>Visible labels and values</summary>

- Find a source, query or field
- Fields · Queries · Sources
- Unit price · Papers · In stock
- Used by
- Query · In stock
- Bindings · 3 frames
- Price caption · p. 7
- Stock table · p. 12
- Sample card · p. 14
- Definition · Decimal
- Show frame
- Open mapping

</details>

## 31 · Sheet module

Always show where a write lands. Distinguish a linked table, editable snapshot and read-only result. A pending formula belongs to one exact cell.

[Workbook](#3101--workbook) · [Grid](#3102--grid) · [Datasets](#3103--datasets) · [Sheet properties](#3104--sheet-properties)

### 31.01 · Workbook

**Sheet → Place ranges** · [Source · workbook-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/workbook-panel.tsx#L701-L849)

> Screen `sheet-workbook.png` (design archive): Sheet · Workbook — Papers.xlsx · Inventory

**Design rationale** — Preparing a workbook, placing a range and styling the resulting frame are distinct tasks. Keep Place on page visible while moving less frequent operations into searchable groups.

**Interaction** — Show the first unplaced row with a link to its frame if the range overflows. Validate replacement workbooks before resetting placement tracking and offer a copy of the workbook in use.

**Acceptance test** — Place the range into two threaded frames, then try importing a corrupt workbook. The original workbook, linked table and repeated header remain accessible.

<details><summary>Visible labels and values</summary>

- Place · Prepare · Style
- Source · Snapshot · rev. 8
- Named range · InStock
- Selection · A1–C25 · 25 rows
- Destination · Stock table · p. 12
- Repeat header on each frame · On
- SKU / Stock / Qty · 0042 / Ivory / 16 · 0083 / Linen / 4
- 24 records fit across 2 linked frames on pages 12 and 13.
- Style mapping · 3 columns
- Open grid
- Place on page

</details>

### 31.02 · Grid

**Sheet → Expanded grid** · [Source · grid-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/grid-panel.tsx#L354-L419)

> Screen `sheet-grid.png` (design archive): Sheet · Grid — Costs · Snapshot · rev. 8

**Design rationale** — Typing in a formula bar and then selecting another cell risks losing an uncommitted draft. Treat the address as part of the edit, and offer a larger grid for sustained work.

**Interaction** — Use one draft for the formula bar and in-cell editor. Keep the active address, navigation and scroll position when expanding. Announce refused writes and retain the formula at its original cell.

**Acceptance test** — Edit D2, click D3 and cancel the pending switch. D2 still holds the draft. Expand, accept by keyboard and verify the new formula applies only to D2.

<details><summary>Visible labels and values</summary>

- Worksheet · Costs
- Selected cell · D2 · Value
- Formula for D2 · =B2\*C2
- Check · X · Square Function · Maximize2
- A · SKU / B · Price / C · Qty / D · Total · 0042 / €4.50 / 16 / €72.00 · 0083 / €5.00 / 4 / €20.00 · 0115 / €2.40 / 9 / €21.60
- D2 evaluates to €72.00.
- Find and replace · Selection
- Back to stock table · p. 12
- Apply formula
- Expand grid

</details>

### 31.03 · Datasets

**Sheet → Sources** · [Source · datasets-panel.tsx](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/datasets-panel.tsx#L183-L323)

> Screen `sheet-datasets.png` (design archive): Sheet · Datasets — Papers · Source relationships

**Design rationale** — Document data, query results and local snapshots have different write behavior. Carry that relationship into Grid and Workbook and compare incoming changes before updating a local copy.

**Interaction** — Carry the source relationship into both Workbook and Grid. Offer explicit snapshot creation for a new workbook and require review of overlapping edits before refreshing a snapshot.

**Acceptance test** — Cancel the revision 9 update. Both local prices survive, the workbook still names revision 8, and opening the derived result keeps editing disabled.

<details><summary>Visible labels and values</summary>

- Find a table or dataset
- Document data
- Papers · Source table · Edits update document data
- In stock · 24 records · Read-only query result
- Workbook snapshots
- Papers.xlsx · Inventory · Snapshot · revision 8
- Revision 9 is available. Two local price edits overlap the incoming data.
- SKU / Local / Incoming · 0042 / €4.50 / €4.70 · 0083 / €5.00 / €5.10
- Keep a copy before updating · On
- Open grid
- Review update

</details>

### 31.04 · Sheet properties

**Properties → Sheet** · [Source · properties-panel.ts](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/modules/sheet/packages/sheet-bundle/src/panels/properties-panel.ts#L204-L232)

> Screen `sheet-sheet-properties.png` (design archive): Sheet · Sheet properties — Costs · D2–D25 · 24 cells

**Design rationale** — The existing seven groups cover 55 writable fields. Order them by the scope of the change and retain the sheet name and exact range above the controls.

**Interaction** — Separate the active cell input from changes to the whole selection. Open chart and table settings at the selected object. Display the resolved address of each sheet-local named range.

**Acceptance test** — Apply bold to 24 cells with mixed weights and formulas. Compare values, formulas and number formats before and after. Only the selected font weights may change.

<details><summary>Visible labels and values</summary>

- Range · Sheet · Workbook
- Selected range
- Active cell · D2
- Formula in D2 · =B2\*C2
- Calculated result · €72.00
- Edit cell contents · 24 cells
- Formatting
- Number format · Currency · EUR
- Font weight · Mixed
- Apply bold to all 24 cells · On
- This formatting change preserves values and formulas.
- Reset
- Apply format

</details>

## 32 · Interaction state matrix

Apply this matrix to every relevant study above. It specifies the variants beyond the illustrated example. Treat a state as finished only when a person can enter it, act or recover, and return to what they were doing.

| State | Visible treatment | Required interaction and verification |
|---|---|---|
| Ready | Named target and resolved value. Ordinary field border and legible units | Activate by label, keyboard or pointer. Confirm the same property is read by bar and panel |
| Hover | Restrained surface change or underline | Reveal secondary actions without shifting the row. Repeat using keyboard focus and touch |
| Keyboard focus | Two-pixel outer ring with a gap. A caret for text entry | Move forward and backward in a predictable order. Scroll the focused item fully into view |
| Pressed or dragging | Solid pressed target. Name the destination or delta near the pointer | Capture pointer. Keep layout stable and preserve the original value until commit |
| Selected | Persistent tint with a check, underline, shape or identity label | Allow linked highlights across views. Verify that only one control has keyboard focus |
| No target | One short instruction about the object required | Creating defaults must be an explicit scope. Never edit the last selected object |
| Empty collection | Explain what belongs here and show one available creation or import route | Keep search out of the way until items exist. Preserve a role that is only allowed to browse |
| No results | Keep query and active filters. Show Clear filters | Distinguish an empty result from an empty collection. Do not lose the previous selection |
| Mixed | Named Mixed state and a count, with an indeterminate indicator for boolean values | An absolute edit unifies the property. A relative edit retains differences. Undo restores every original |
| Inherited | Source name and resolved value | Reveal the definition without applying it. Editing locally creates an explicit override |
| Local | Local label and inherited comparison | Reset only the named property. Check other overrides and character styles independently |
| Bound | Data or variable source, preview record and evaluated value | Reveal the definition. Offer explicit detach or override only when the model allows it |
| Read only | Selectable text plus source or lock owner | Permit copying where policy allows. No scrub or write affordance. A shortcut follows the same rule |
| Temporarily disabled | Disabled appearance and a reachable explanation | Explain the missing prerequisite. Verify the reason without relying on pointer hover |
| Forbidden | Omit the command and its related search suggestions | Invoke by shortcut, persisted pin, host and API. All routes must refuse the action consistently |
| Dirty draft | Target and saved state stay visible together with the pending value | Do not move the draft to another target. Provide Apply, Cancel or explicit conflict recovery |
| Invalid | Retain typed value. Explain the issue next to the field and associate it programmatically | Do not mutate the publication. Correcting a field keeps caret and selection intact |
| Composition | Respect the platform text-input candidate window | Enter completes composition first. Inline shortcuts and document commands wait |
| Loading | Retain previous verified data with its revision, or a quiet placeholder | Permit cancellation of long work and keep navigation responsive. Exclude stale results from actions |
| Partial result | Name the scanned range or sampled population | Do not imply the remaining entries passed. Provide a continuation or a complete check |
| Stale | Show Changed since check and the last evaluated revision | Recheck against current inputs. A late older reply cannot overwrite the current result |
| Offline or failed | Name the failed operation, preserved work and safe next step | A retry must reuse the intended job. Do not duplicate external effects or discard a draft |
| Conflicting change | Present the original, incoming and draft scopes | Revalidate on commit. Preserve both recoverable versions until the user resolves the conflict |
| Destructive | Name affected entities and count. Describe undo or permanence | Focus the safe action first. Confirm the current identity and count again before committing |
| Completed | Summarize the result, affected scope and location | Restore the correct focus. Offer Undo for reversible changes and evidence for confirmed deliveries |
| Removed target | Name the missing target and disable commits | Offer Follow selection, locate a surviving parent or keep a copy. Never fall through to another target |

### Test record

Use one result per study, profile, viewport, locale and input method. Record the starting file and revision, selected target, action, actual change, resulting focus, undo result, discoverability problem and evidence. Mark **Not run**, **Pass**, **Fail** or **Not applicable** with a reason. The accompanying test sheet starts unexecuted. Image capture and layout measurements do not count as a pass.


## 33 · Command migration

Find a familiar command in the first column and follow its proposed route in the second. **Keep each existing command ID and its shortcut.** Index each old label and path as a localized search alias. Check permissions before indexing either route.

The reference capture contains **233 first-level entries** across ten permanent menus and the contextual Draw menu. That count includes submenu headings, three unavailable placeholders and a version label. The tables attach 51 keyboard hints and three “soon” markers to their entries. They account for all 287 captured strings. Keyboard hints reflect the captured desktop. The live editor should show the active platform and user binding.

The routes describe a design proposal. Apply the same move to each child of a moved submenu unless listed separately below. A route can include a heading inside a panel or submenu. Avoid turning each heading into another flyout. A plus sign between two destinations indicates sibling menus. Where the final column shows a dash, keep the current scope and behavior.

**Draw and Image** open directly from the active editor. Their permanent homes are Plugins › Draw and Plugins › Image. When a target is missing, keep permitted actions discoverable with a reason. Hide actions excluded by the host. A narrow editor nests complete menus under More or Menu in the same order.

| Captured menu | Entries | Proposed menu focus |
| --- | --- | --- |
| File | 20 | Open, save, place and deliver |
| Edit | 25 | History, clipboard, selection and find |
| Insert | 28 | Add content by purpose |
| Object | 38 | Work on frames and objects |
| Type | 11 | Typography and stories |
| Layout | 14 | Pages, view history and publication setup |
| View | 47 | Sixteen top-level view choices |
| Plugins | 11 | One directory per module |
| Window | 17 | Panel discovery and workspace recovery |
| Help | 6 | Command search, documentation and support |
| Draw | 16 | Path and vector editing |

### File

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| New document… | File › New document… | — | Open publication setup with size, pages, bleed and margins. |
| New from a brief… | File › New from a brief… | — | Optional generation route with a separate request review. |
| Open… | File › Open… | — | Route by format to a registered importer. |
| Open recent… | File › Open recent… | — | — |
| Open as template… | File › Open as template… | — | Start a new document and protect the source. |
| Open PDF… | File › Open by format › PDF… | — | Open a document. Import artwork places content instead. |
| Open PowerPoint deck… | File › Open by format › PowerPoint deck… | — | Keep the PowerPoint importer and the historical search term. |
| Import | File › Import artwork | — | SVG, PDF or AI as editable artwork where supported. |
| Close | File › Close | — | — |
| Save (.paged) | File › Save | `Ctrl+S` | Show the working destination. Keep the explicit .paged copy route. |
| Save As IDML… | File › Export IDML copy… | `Ctrl+Shift+S` | Write a separate IDML file. Retain the Save As search alias. |
| Place… | File › Place image… | `Ctrl+D` | Also Insert › Place image. Both use the same command. |
| Export PDF… | File › Export PDF… | — | Publish the current document or the chosen range. |
| Export | File › Other formats | — | Keep separate SVG page, SVG selection and asset export destinations. |
| Export PowerPoint deck… | File › Other formats › PowerPoint deck… | — | Offer for appropriate slide content. |
| Export… | File › Other formats › Export presentation… | — | Deck only. Name the presentation explicitly. |
| Package… | Reserved for File › Package for handoff… | Soon | No working command in the captured build. Omit until supported. |
| Print… | Reserved for File › Print… | Soon | Keep the reserved registration out of production menus until supported. |
| Save as template… | File › Other formats › Save as presentation template… | — | Deck only. Keep distinct from opening a publication template. |
| Automate | File › Automate | — | Batch and Run document command share this group. |

### Edit

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Undo | Edit › Undo leading change | `Ctrl+Z` | Use the actual operation and active image or document history. |
| Redo | Edit › Redo | `Ctrl+Shift+Z` | Name the next operation when available. |
| History | Edit › History | — | Open the timeline for the active editing scope. |
| Cut | Edit › Cut | `Ctrl+X` | — |
| Copy | Edit › Copy | `Ctrl+C` | — |
| Paste | Edit › Paste | `Ctrl+V` | — |
| Paste in place | Edit › Paste in place | `Ctrl+Alt+Shift+V` | — |
| Duplicate | Edit › Duplicate | `Ctrl+Alt+Shift+D` | — |
| Edit colors | Edit › Edit colors | — | For applicable artwork. Pixel adjustments belong in Image. |
| Content-aware fill… | Image › Brushes and fill › Content-aware fill… | — | Enter the image workspace with the original pixel selection. |
| Selection to path | Image › Selection › Selection to path | — | — |
| Path to selection | Image › Selection › Path to selection | — | — |
| Free transform | Image › Transform pixels › Free transform | — | — |
| Transform | Image › Transform pixels | — | Carry Free distort, Perspective and Warp. Object › Transform changes the frame. |
| Puppet warp… | Image › Transform pixels › Puppet warp… | — | — |
| Content-aware scale… | Image › Transform pixels › Content-aware scale… | — | — |
| Select all | Edit › Select all | `Ctrl+A` | — |
| Select same | Edit › Select same | — | — |
| Find… | Edit › Find… | `Ctrl+F` | — |
| Find and replace… | Edit › Find and replace… | `Ctrl+H` | — |
| Find next | Edit › Find next | — | — |
| Find previous | Edit › Find previous | — | — |
| Go to page… | Layout › Go to page… | `Super+G` | The old Edit route remains searchable. |
| Settings | Edit › Settings | — | Group preferences by application, workspace and publication scope. |
| Run command… | File › Automate › Run document command… | — | Help › Search commands stays the route for discovering actions. |

### Insert

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Text frame | Insert › Text frame | — | — |
| Rectangle | Insert › Rectangle | — | — |
| Ellipse | Insert › Ellipse | — | — |
| Line | Insert › Line | — | — |
| Table | Insert › Table… | — | Ask for dimensions. Type › Table formatting acts on an existing table. |
| Star… | Insert › More shapes › Star… | — | — |
| Barcode… | Insert › Fields and data › Barcode… | — | — |
| Data binding… | Insert › Fields and data › Data binding… | — | Bind a record field and show the source. |
| Spreadsheet… | Insert › Documents and embeds › Spreadsheet… | — | — |
| Web frame | Insert › Documents and embeds › Web frame | — | — |
| Word document… | Insert › Documents and embeds › Word document… | — | — |
| Arc… | Insert › More shapes › Arc… | — | — |
| Spiral… | Insert › More shapes › Spiral… | — | — |
| Rectangular grid… | Insert › More shapes › Rectangular grid… | — | — |
| Polar grid… | Insert › More shapes › Polar grid… | — | — |
| Flare… | Insert › More shapes › Flare… | — | — |
| Field… | Insert › Fields and data › Field… | — | Insert a reusable field independent of a data source. |
| Hyperlink… | Insert › Links and references › Hyperlink… | — | — |
| Anchored frame… | Insert › Story elements › Anchored frame… | — | — |
| Shapes… | Insert › Slide media › Shapes… | — | — |
| Pictures… | Insert › Slide media › Pictures… | — | Slide only. Page pictures use Place image. |
| Icons… | Insert › Slide media › Icons… | — | — |
| Video… | Insert › Slide media › Video… | — | — |
| Audio… | Insert › Slide media › Audio… | — | — |
| Footnote | Insert › Story elements › Footnote | — | Keep the required text insertion point visible. |
| Endnote | Insert › Story elements › Endnote | — | — |
| Bookmark… | Insert › Links and references › Bookmark… | — | — |
| Cross-reference… | Insert › Links and references › Cross-reference… | — | — |

### Object

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Generate image… | Image › Generate › Generate image… | — | Also offer on an eligible picture frame. Keep the frame destination explicit. |
| Convert Placed PDF to Vectors | Plugins › PDF › Convert placed PDF to vectors | — | Also surface directly when a convertible PDF is selected. |
| Envelope distort | Draw › Distort and warp › Envelope distort | — | — |
| Puppet warp | Draw › Distort and warp › Puppet warp | — | — |
| Expand appearance | Draw › Expand appearance | — | — |
| Perspective | Draw › Perspective | — | — |
| Rasterize… | Draw › Rasterize… | — | — |
| Transform | Object › Transform | — | Frame geometry. Keep picture placement and pixels as distinct targets. |
| Bring to front | Object › Arrange › Bring to front | `Ctrl+Shift+]` | — |
| Bring forward | Object › Arrange › Bring forward | `Ctrl+]` | — |
| Send backward | Object › Arrange › Send backward | `Ctrl+[` | — |
| Send to back | Object › Arrange › Send to back | `Ctrl+Shift+[` | — |
| Group | Object › Group | `Ctrl+G` | — |
| Ungroup | Object › Ungroup | `Ctrl+Shift+G` | — |
| Select parent group | Object › Select › Select parent group | — | — |
| Select next object below | Object › Select › Select next object below | `Ctrl+Alt+[` | — |
| Select next object above | Object › Select › Select next object above | `Ctrl+Alt+]` | — |
| Nudge left | Object › Transform › Nudge left | `←` | — |
| Nudge right | Object › Transform › Nudge right | `→` | — |
| Nudge up | Object › Transform › Nudge up | `↑` | — |
| Nudge down | Object › Transform › Nudge down | `↓` | — |
| Delete | Object › Delete | `⌫` | State the selected object count before a multi-object deletion. |
| Clipping mask | Object › Masks › Clipping mask | — | Section with Make, Release and Edit contents. |
| Opacity mask | Object › Masks › Opacity mask | — | Separate Make and Release under an explicit opacity heading. |
| Lock | Object › Lock | `Ctrl+L` | — |
| Unlock all on spread | Object › Unlock all on spread | — | — |
| Hide | Object › Hide | — | — |
| Show all on spread | Object › Show all on spread | — | — |
| Add constraint… | Object › Constraints › Add constraint… | — | — |
| Effects | Object › Effects | — | Keep Effects, Transparency, Picture adjustments and Global light. Move the Appearance opener into Appearance. |
| Path | Object › Paths › Path | — | — |
| Pathfinder | Object › Paths › Pathfinder | — | — |
| Type on a path | Object › Paths › Type on a path | — | — |
| Stroke | Object › Paths › Stroke | — | — |
| Corners | Object › Paths › Corners | — | — |
| Appearance | Object › Appearance | — | Open the Appearance panel first, then Add fill, Add stroke and Clear appearance. |
| Step and repeat… | Object › Transform › Step and repeat… | — | — |
| Collect for Export | Object › Collect for export | — | Use sentence case and keep the export collection intact. |

### Type

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Character… | Type › Character | — | Opens the panel directly. |
| Paragraph… | Type › Paragraph | — | Opens the panel directly. |
| Tabs… | Type › Tabs | — | Opens the panel directly. |
| Bullets and numbering… | Type › Bullets and numbering | — | Opens the panel directly. |
| Paragraph styles | Type › Paragraph styles | — | — |
| Character styles | Type › Character styles | — | — |
| Glyphs… | Type › Glyphs | — | Opens the panel directly. |
| Text variables | Type › Text variables | — | — |
| Set field value… | Type › Set field value… | — | Set the value of an existing field. Insert creates the field. |
| Format | Type › Character formatting + Paragraph formatting | — | Split all 23 actions by text scope. See the complete list below. |
| New index entry… | Insert › Links and references › New index entry… | — | Keep Type as a search alias. |

### Layout

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Add page | Layout › Add page | — | — |
| Delete page | Layout › Delete pages 6–7… | — | Example selection. Use the actual highlighted folios. |
| Move page… | Layout › Move pages… | — | Adapt singular and plural to the selected pages. |
| New master… | Layout › New master… | — | — |
| First page | Layout › First page | `Home` | — |
| Previous page | Layout › Previous page | `Page Up` | — |
| Next page | Layout › Next page | `Page Down` | — |
| Last page | Layout › Last page | `End` | — |
| Go back | Layout › Back to previous view | `Ctrl+Page Up` | Restore the earlier camera, including same-page moves. |
| Go forward | Layout › Forward to next view | `Ctrl+Page Down` | Use view history independently of page order. |
| Margins and columns… | Layout › Margins and columns | — | Direct panel opener. |
| Ruler guides… | Layout › Ruler guides | — | Edit page guides. Image guides have a different owner. |
| Create guides… | Reserved for Layout › Create guides… | Soon | Omit the unsupported row. Keep individual ruler guides available. |
| Numbering and section options… | Layout › Numbering and sections | — | Retain the complete section options panel. |

### View

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Outline view | View › Preview options › Outline view | `Ctrl+Y` | — |
| Overprint Preview | View › Preview options › Overprint preview | `Ctrl+Alt+Shift+Y` | Preview ink interaction without changing any overprint attributes. |
| Pixel Preview | View › Preview options › Pixel preview | `Ctrl+Alt+Y` | — |
| Proof view | View › Proof view | `W` | Show the current state. W applies only with canvas focus. |
| Perspective grid | Draw › Perspective › Perspective grid | — | Carry the complete grid submenu into the drawing editor. |
| Story view | Type › Stories › Story view | — | — |
| Story map | Type › Stories › Story map | — | — |
| Go to next overset story | Type › Stories › Go to next overset story | — | — |
| Zoom in | View › Zoom in | `Ctrl+=` | — |
| Zoom out | View › Zoom out | `Ctrl+-` | — |
| Zoom to 100% | View › Zoom to 100% | `Ctrl+1` | Use the editor’s 1× scale. Physical sizes are separate. |
| Actual size | View › Physical size › Size at 96 CSS px per inch | — | Name the CSS reference to avoid promising a calibrated size. |
| Calibrated size | View › Physical size › Calibrated size | — | Use the active screen calibration. |
| Fit page in window | View › Fit page | `Ctrl+0` | — |
| Fit spread in window | View › Fit spread | `Ctrl+Alt+0` | — |
| Fit selection in window | View › Fit selection | `Ctrl+Alt+=` | If unavailable, explain that an object must be selected. |
| Fit document | View › Fit document | `Ctrl+Alt+Shift+0` | — |
| Calibrate screen size… | View › Physical size › Calibrate screen… | — | — |
| Go to object tree | View › Go to object tree | `Alt+Shift+O` | — |
| Rotate view | View › Rotate view | — | Keep both 15° directions and Reset rotation. The page itself stays fixed. |
| Editing aids | View › Editing aids | — | Ten existing overlays plus heading anchors and issue markers. |
| Show heading anchors | View › Editing aids › Show heading anchors | — | — |
| Show issue markers | View › Editing aids › Show issue markers | — | — |
| X-Ray | View › Diagnostics › X-Ray | — | — |
| Typography debugger | View › Diagnostics › Typography debugger | — | — |
| Snap to points | View › Grids and snapping › Snap to points | — | — |
| Smart guides | View › Grids and snapping › Smart guides | `Ctrl+U` | — |
| Show grid | View › Grids and snapping › Show grid | `Ctrl+'` | — |
| Snap to grid | View › Grids and snapping › Snap to grid | `Ctrl+Shift+'` | — |
| Show pixel grid | View › Grids and snapping › Show pixel grid | — | — |
| Snap to pixel | View › Grids and snapping › Snap to pixel | — | — |
| Guides & grid preferences… | View › Grids and snapping › Guides and grid preferences… | — | — |
| Slide Sorter | Plugins › Presentations › Slide sorter | — | Deck editing. |
| Slide Master | Plugins › Presentations › Slide master | — | Deck master editing. |
| Focus workspace | View › Focus workspace | `Ctrl+.` | Show the restore shortcut before hiding chrome. |
| Slices from guides | Image › Slices, notes and counts › Slices from guides | — | — |
| Delete all slices | Image › Slices, notes and counts › Delete all slices | — | — |
| Delete all notes | Image › Slices, notes and counts › Delete all notes | — | — |
| Clear count | Image › Slices, notes and counts › Clear count | — | — |
| New count group | Image › Slices, notes and counts › New count group | — | — |
| Clear ruler | Image › Image guides and rulers › Clear image ruler | — | — |
| Show guides | Image › Image guides and rulers › Show image guides | — | — |
| Lock guides | Image › Image guides and rulers › Lock image guides | — | — |
| Snap to guides | Image › Image guides and rulers › Snap to image guides | — | — |
| Clear guides | Image › Image guides and rulers › Clear image guides | — | Affects only the active image. Page guides remain intact. |
| New guide… | Image › Image guides and rulers › New image guide… | — | — |
| Rulers | Image › Image guides and rulers › Ruler units | — | Retain pixels, inches, centimetres and millimetres. |

### Plugins

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Animations | Plugins › Presentations › Animations | — | Section within a single presentation directory. |
| Data | Plugins › Data | — | Connect, Bind, Preview, Validate and Publish in workflow order. |
| Design | Plugins › Presentations › Themes | — | Section within a single presentation directory. |
| Doc | Plugins › Documents | — | Keep Doc and Word as lookup terms. |
| Draw | Plugins › Draw | — | Directory remains available when the selection has no editable path. |
| Image | Plugins › Image | — | Separate the photo editor from its containing page frame. |
| Pdf | Plugins › PDF | — | Retain PDF and Illustrator artwork routes. |
| Sheet | Plugins › Spreadsheets | — | Keep Sheet as an alias. |
| Slide | Plugins › Presentations › Slide editing | — | Section within a single presentation directory. |
| Slide Show | Plugins › Presentations › Presenting | — | Section within a single presentation directory. |
| Web | Plugins › Web | — | — |

### Window

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Workspace | Window › Workspace | — | Promote the heading to a workspace chooser. Keep Reset current workspace at the bottom. |
| Comments | Window › Comments | — | — |
| Document map | Window › Document map | — | — |
| Layers | Window › Layers | — | — |
| Library | Window › Library | — | — |
| Links | Window › Links | — | — |
| Pages | Window › Pages | — | — |
| Properties | Window › Properties | — | — |
| Stories | Window › Stories | — | — |
| Panels | Window › Find panel… | — | Replace the heading with the finder. Keep category submenus below. |
| Color | Window › Color | — | — |
| Styles | Window › Styles | — | — |
| Type & Tables | Window › Type and tables | — | — |
| Object & Layout | Window › Pages and layout + Objects and images | — | Two shorter directories. All 24 panels are mapped below. |
| Interactive | Window › Interactive | — | — |
| Output | Window › Output and review | — | Retain existing output panels and add real review actions. |
| Utilities | Window › Find panel… | — | Distribute the 21 entries by task. Retain each name as a finder alias. |

### Help

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Search commands… | Help › Search commands… | `Ctrl+K` | Show the localized route, actual shortcut and disabled reason. Ask the assistant only by explicit choice. |
| Documentation | Help › Documentation | — | Mark as an external site. |
| IDML format reference | Help › IDML format reference | — | Mark as an external site. |
| Keyboard shortcuts | Help › Keyboard shortcuts | — | Open the shortcut directory with a key recorder and context filters. |
| Report an issue… | Help › Report an issue… | — | Open a user-reviewed report. Never send on selection. |
| paged editor · engine 0.90.0-dev | Help › About Paged… | — | Show the running versions. Copy version details is a second action. |

### Draw

| Current entry | Proposed route | Key or status | Scope and changes |
| --- | --- | --- | --- |
| Blend | Draw › Blend | — | — |
| Compound path | Draw › Compound path | — | — |
| Graphic style | Draw › Graphic style | — | — |
| Live paint | Draw › Live paint | — | — |
| Objects on path | Draw › Objects on path | — | — |
| Path | Draw › Path | — | — |
| Pattern | Draw › Pattern | — | — |
| Update linked recipes | Draw › Update linked recipes | — | Resolve linked artwork in the owning document. |
| Repeat | Draw › Repeat | — | — |
| Stroke | Draw › Stroke | — | — |
| Symbol | Draw › Symbol | — | — |
| Type on a path | Draw › Type on a path | — | Keep both path-text operations and the editable-path requirement. |
| Image trace… | Draw › Trace image… | — | Preserve the tracing dialog and vector output. |
| Re-trace image | Draw › Trace image… | — | Re-trace image is a direct variant for an existing trace. Keep its distinct command and previous settings. |
| Text to vector… | Draw › Text to vector… | — | — |
| Type | Draw › Path › Create outlines | — | Preserve the existing conversion command and Draw › Type alias. |

### Submenu details

Use these groups inside the destinations above. Retain the steps, predicates, shortcuts and checked states attached to each original action. Headings within a group divide related controls without adding a level of navigation.

#### Import, export and editing

| Proposed group | Actions to preserve or expose |
| --- | --- |
| File › Import artwork | SVG… · PDF or AI as vectors… |
| File › Other formats | SVG page… · SVG selection… · Asset export… · PowerPoint deck… · Export presentation… · Save as presentation template… |
| File › Automate | Batch… · Run document command… |
| Edit › Select same | Fill · Stroke · Stroke weight · Stroke weight within… · Opacity · Blending mode · Appearance · Graphic style · Symbol instance · Shape kind · Geometry (Global Edit) |
| Edit › Edit colors | Recolor artwork… · Generative recolor… |
| Edit › Settings | Keep vocabulary for Tab hides panels, modifier hints, adaptive layout, language, contrast, models and the Comfortable, Professional and Compact interface densities. |
| Image › Transform pixels | Free transform · Free distort · Perspective · Warp… · Puppet warp… · Content-aware scale… |
| Image › Selection | Keep the full selection toolbox. Add Selection to path and Path to selection beside the related work-path and mask controls. |
| Image › Brushes and fill | Keep brush and fill operations. Add Content-aware fill with the editable pixel selection as its target. |
| Image › Export image | Keep Apply adjustments to the file, Save the adjusted file, Export as and Export slices distinct from Commit image edits. |
| Image › Image history | New snapshot · History options… · Image undo and redo scope |

#### Object and Draw

| Proposed group | Actions to preserve or expose |
| --- | --- |
| Object › Transform | Transform each… · Reflect horizontally · Reflect vertically · Reflect… · Transform again · Rotate 90° or 15° in either direction · Scale up or down 10% · Four nudges · Step and repeat… |
| Object › Paths · Path | Insert point… · Remove point… · Move point… · Close path · Join paths · Outline stroke… · Offset path… |
| Object › Paths · Pathfinder | Unite · Subtract · Intersect · Exclude · Divide · Trim · Merge · Crop · Outline · Minus back · Keep or remove faces… |
| Object › Paths · Frame details | Type on a path with Attach… and Detach · Stroke with Dashes… · Corners with Rounded, Inverse rounded, Bevel, Fancy and None |
| Object › Masks | Clipping mask with Make, Release and Edit contents · Opacity mask with Make… and Release |
| Object › Effects | Effects browser · Transparency · Picture adjustments · Global light… · Preserve every contributed effect family. |
| Draw › Distort and warp | Puppet warp · Envelope distort with Make with warp, Make with mesh, Make with top object, Edit contents, Envelope mesh tool and Expand |
| Draw › Perspective | Attach to active plane · Release with perspective · Perspective grid |
| Draw › Path | Outline stroke options… · Offset path… · Simplify… · Join endpoints · Average endpoints · Reverse path direction · Create outlines |
| Draw › Stroke | Width profile… · Brushes… · Brush options… · Remove brush · New brush from selection |
| Draw › Compound path | Make · Release |
| Draw › Repeat | Radial · Grid · Mirror · Update · Expand · Release |
| Draw › Pattern | Make from selection · Edit tile field · Release · Save as pattern swatch |
| Draw › Graphic style | Save from selection · Apply · Redefine · Break link · Import library · Export library |
| Draw › Symbol | Define from selection · Place instance · Redefine · Break link · Reset transform · Replace symbol · Symbol options… |
| Draw › Live paint | Make · Regenerate · Release |
| Draw › Blend | Make · Update · Replace spine · Reverse spine · Reverse front to back · Expand · Release |
| Draw › Objects on path | Make · Update · Expand · Release |
| Draw › Type on a path | Attach · Detach. Keep the Draw command owner distinct from frame text commands. |

#### The 23 former Type › Format actions

| Destination | Section | Existing actions |
| --- | --- | --- |
| Type › Character formatting | Emphasis | Bold · Italic · Underline · Strikethrough |
| Type › Character formatting | Case and position | All caps · Small caps · Subscript · Superscript |
| Type › Character formatting | Size and tracking | Increase font size · Decrease font size · Increase tracking · Decrease tracking |
| Type › Paragraph formatting | Alignment | Align left · Align center · Align right · Justify |
| Type › Paragraph formatting | Indents | Increase indent · Decrease indent |
| Type › Paragraph formatting | Line spacing | Line spacing 1 · Line spacing 1.5 · Line spacing 2 · Increase leading · Decrease leading |

The precise leading field remains in Character. Offer a shortcut from Paragraph formatting that focuses that same field. Preserve a mixed value across a range until the user supplies a replacement.

#### View controls

| Proposed group | Contents |
| --- | --- |
| View › Preview options | Outline view · Overprint preview · Pixel preview |
| View › Rotate view | 15° clockwise · 15° counterclockwise · Reset rotation |
| View › Editing aids | Frame edges · Margins and columns · Ruler guides · Baseline grid · Text threads · Overset markers · Hidden characters · Nonprinting items · Data bindings · Design constraints · Heading anchors · Issue markers |
| View › Grids and snapping | Smart guides · Snap to points · Show grid · Snap to grid · Show pixel grid · Snap to pixel · Guides and grid preferences… |
| Image › Image guides and rulers | Show, lock, snap to, clear or add image guides · Clear image ruler · Pixels, inches, centimetres or millimetres |
| Image › Slices, notes and counts | Slices from guides · Delete all slices · Delete all notes · Clear count · New count group |

### Window category migration

Keep all 95 captured category entries searchable by their original titles. The eight direct panels stay in the Window menu. The category split below preserves every old panel, including those now best opened at their point of use.

| Window submenu | Original entries retained |
| --- | --- |
| Color | Color · Color group options · Color groups · Color settings · Color wheel · Gradient options · Gradients · Ink manager · Swatch options · Swatches · Theme |
| Styles | Cell styles · Character styles · Components · Object styles · Paragraph styles · Style options · Table styles |
| Type and tables | Bullets and numbering · Character · Condition options · Condition sets · Conditions · Find results · Fonts · Glyphs · Index · Numbering list options · Paragraph · Story status · Table · Tabs · Text fields · Text frame · Text variables |
| Pages and layout | Artboards · Document setup · Guides · Layout variants · Margins and columns · Master options · Master pages · Navigator · Numbering and section options · Page list · Spreads |
| Objects and images | Align · Anchored object · Appearance · Effects · Frame fitting · Generate image · Object · Object options · Pathfinder · Picture adjustments · Stroke · Text wrap · Transparency |
| Interactive | Articles · Bookmarks · Cross-references · Hyperlinks |
| Output and review | Asset export · Design constraints · Export center · Export settings · Export tagging · Health · Output readiness · Outputs · Preflight · Publication contract · Separations |

#### Former Utilities entries

| Original entry | Primary destination | Additional routes or search terms |
| --- | --- | --- |
| Actions | Window › Data and automation › Actions | Record, replay, skipped edits |
| AI assistant | Search commands › Ask assistant | Explicit online action after a request review |
| Attributes | Window › Properties › Output | Overprint and nonprinting. Path direction lives with Paths. |
| Compatibility report | Window › Output and review › Import report | Compatibility report, import loss, IDML warning |
| Control | Edit › Settings › Customize quick controls | Control, toolbar, pinned geometry |
| Data | Window › Data and automation › Records table | Data, filters, published records |
| History | Edit › History | Also Window › Diagnostics › History |
| Info | Window › Properties › Selection details | Info, coordinates, word count. Also open from the status bar. |
| Inspector | Window › Properties › All properties and bindings | Inspector, property paths, inheritance |
| Journal | Help › Diagnostics › Journal | Also Window › Diagnostics. Scope by recorded session. |
| Keyboard shortcuts | Help › Keyboard shortcuts | Also Edit › Settings › Shortcuts. Index actual key combinations. |
| Models | Edit › Settings › Models | Model storage, installation and execution location |
| Object tree | View › Go to object tree | Also Window › Document map › Objects |
| Outline | Window › Document map › Headings | Outline, structure, headings |
| Problems | Window › Diagnostics › Activity and errors | Problems, failed commands and saves. Preflight retains publication issues. |
| Review | Window › Output and review › Review | Open comments, then comparison and approvals only when supported. |
| Script | Window › Data and automation › Script | Script, JavaScript, automation |
| Template | Window › Data and automation › Template | Authoring, editable fields, limits and locks |
| Template form | Window › Data and automation › Template form | Author preview. A customer receives only the host-approved form. |
| Typography debugger | View › Diagnostics › Typography debugger | Why this break, line spacing, composition |
| X-Ray | View › Diagnostics › X-Ray | Explain this, source, override, inheritance |

### Release checks

1. Snapshot the offered command and panel IDs for each supported profile, language and editing context before changing the layout. Compare them with the surviving actionable routes after the move. Resolve every lost ID and every accidental addition.
2. Run each old path through search. It must reveal the same authorized command at its new location. Reveal must leave the document, toggle state and selection unchanged.
3. Exercise the frame, image, story and cell routes on one spread. Reopen each with Shift+F10. Confirm the editor rebuilds the menu for the current target and explains any unavailable action.
4. Verify an anonymous embed, a constrained template and a full editing workspace. Excluded modules must stay out of search, recent commands, keyboard dispatch and saved layouts.
5. Check menu fit at 1280 × 720, with German labels, enlarged text and a narrow embed. Preserve F10 entry, arrows, Escape, submenu focus and the route back to the original caret.

## 34 · Configuration inventory

The [configuration inventory](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/scripts/settings-inventory.json) is a source contract. The 57 entries below include persisted preferences, UI state, current-view choices, feature flags, user data and launch parameters. A persisted value does not automatically warrant another Settings row. Per-tool options are declared by their tools and belong in the family views.

| Source ID | Storage | Proposed home and behavior |
|---|---|---|
| [`paged.ml.settings`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/ml/service.ts) | localStorage | Models and processing · retain licence acknowledgements by version |
| [`paged.theme`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/theme-context.tsx) | localStorage | Interface appearance · keep the saved theme |
| [`paged.density`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/density.ts) | localStorage | Density and contrast · preserve the active density preset |
| [`paged.contrast`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/contrast.ts) | localStorage | Density and contrast · respect the system preference |
| [`paged.units`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/ui/src/inputs/document-unit.ts) | localStorage | Units and measurement · display conversion only |
| [`paged.workflowMode`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/workflow-mode-context.tsx) | localStorage | Workspace selector · restore an allowed context |
| [`paged.cockpit.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/cockpit-persistence.ts) | localStorage | Workspace behavior · migrate saved groups by ID |
| [`paged.cockpit.docks.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/cockpit-persistence.ts) | localStorage | Workspace behavior · migrate tab positions and dock sizes |
| [`paged.adaptiveWorkspace`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/cockpit/workspace-class.ts) | localStorage | Workspace behavior · distinguish automatic collapse from user closure |
| [`paged.toolRail.lastUsed`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ToolRail.tsx) | localStorage | Customize tools · retain a permitted variant per family |
| [`paged.palette.recents.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/CommandPalette.tsx) | localStorage | Search commands · clear recents independently |
| [`paged.inspector.disclosure.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/inspector/inspector-disclosure.ts) | localStorage | Section disclosure · restore per panel and context |
| [`paged.demoGuide.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/playground/guide-prefs.ts) | localStorage | Hints and learning · keep guide placement independent |
| [`paged.exportPdf.options.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ExportPdfDialog.tsx) | localStorage | Export PDF · show the retained options in the job summary |
| [`paged.exportPdf.presets.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/ExportPdfDialog.tsx) | localStorage | Export PDF · named presets are user data |
| [`paged.newDocument.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/chrome/NewDocumentDialog.tsx) | localStorage | New document · remember only validated values |
| [`paged.session.lastDocument.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/session-continuity.ts) | localStorage | Open recent · verify the destination before resuming |
| [`paged.export.image.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/cockpit/export-targets.ts) | localStorage | Export page images · retain image settings separately from PDF |
| [`paged.history.depth`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/panels/history-panel.tsx) | localStorage | Undo history · preview any destructive trim |
| [`paged.keyboard.tabHidesPanels`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/focus/tab-hides-panels.ts) | localStorage | Keyboard navigation · avoid stealing Tab during editing |
| [`paged.modifierHints.always`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/overlays/modifier-hints.tsx) | localStorage | Hints and learning · modifier help on demand |
| [`paged.modifierHints.uses`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/overlays/modifier-hints.tsx) | localStorage | Hints and learning · reset hint frequency independently |
| [`paged.actions.v1`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/actions/store.ts) | localStorage | Actions · preserve the user's recorded actions on preference reset |
| [`paged.library`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app/mount.tsx) | localStorage | Library · name the storage location and availability |
| [`paged.locale`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app/locale.ts) | localStorage | Interface language · show browser and explicit choices |
| [`paged.recovery`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/app/recovery-start.ts) | localStorage | Recover unsaved work · never delete drafts as a side effect of resetting appearance |
| [`view.textThreads`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Text and production aids · show linked story direction |
| [`view.frameEdges`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Editing aids · identify frame handles and edges |
| [`view.marginsColumns`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Editing aids · margins and columns |
| [`view.guides`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Editing aids · distinguish guide visibility from snapping |
| [`view.baselineGrid`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Text and production aids · baseline grid |
| [`view.oversetMarkers`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Text and production aids · preserve a route to overset in proof |
| [`view.hiddenCharacters`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Text and production aids · hidden characters |
| [`view.nonprinting`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Editing aids · separate nonprinting content from output |
| [`view.snapToPoints`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Snapping · independent point targets |
| [`view.headingAnchors`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Inspect overlays · heading anchors |
| [`view.dataMarkers`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Inspect overlays · data markers |
| [`view.constraints`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Inspect overlays · constraints |
| [`view.outline`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Page display and proof · identify the effective renderer |
| [`view.overprintPreview`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Proof settings · explicitly identify simulated overprint |
| [`view.pixelPreview`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Pixel preview · identify the preview mode |
| [`view.showGrid`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Grid spacing · showing the grid is independent from snapping |
| [`view.pixelGrid`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Pixel preview · reveal at useful magnification |
| [`view.snapToGrid`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Snapping · document grid |
| [`view.snapToPixel`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Snapping · distinguish pixel alignment from point snapping |
| [`view.smartGuides`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | memory | Smart guides · make the target visible |
| [`view.screenMode`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/screen-mode-context.tsx) | memory | Focus workspace · restore the previous chrome |
| [`view.formattingAffects`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/formatting-affects-context.tsx) | memory | Fill target · text or container |
| [`view.activeWell`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/formatting-affects-context.tsx) | memory | Fill target · foreground fill or stroke |
| [`url.solo`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/profiles/from-url.ts) | url | Launch configuration · constrain to the requested module |
| [`url.profile`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/profiles/from-url.ts) | url | Launch configuration · validate capability preset before opening |
| [`url.debug`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/debug-flags.ts) | url | Developer setup · exclude diagnostics from release controls |
| [`url.script`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/playground/PlaygroundController.tsx) | url | Demo setup · restrict to the appropriate example environment |
| [`url.embed`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/apps/canvas/src/playground/IframeScriptBridge.tsx) | url | Documentation bridge · validate the configured host |
| [`paged.view.calibration`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/zoom-calibration.ts) | localStorage | Display calibration · record the display and provide reset |
| [`paged.view.editingAids`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-toggles.ts) | localStorage | Editing aids · restore individual choices after proof |
| [`paged.viewPreferences`](https://github.com/paged-media/paged/blob/41efd746a602ed4b99b078126197eb816d9a477e/apps/editor/packages/shell/src/state/view-preferences.ts) | localStorage | Grid spacing and Smart guides · keep measured distances and tolerance distinct |

**Reset contract** — Show the current scope, affected keys and protected data before resetting. Personal settings can be restored without deleting publications, recovery drafts, recorded actions, licensed resources or export presets. Host policy remains in effect after a reset.
