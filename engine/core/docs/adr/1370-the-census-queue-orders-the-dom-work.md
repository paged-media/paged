# ADR 1370 — The census queue orders the DOM work; enumerations answer their aliases

- **Status:** Accepted 2026-12-09. Amends
  [ADR 1359](1359-indesigns-presets-and-output-map-onto-pageds-and-coverage-counts-scripts.md)
  (what the census counts as served) and
  [ADR 1349](1349-indesigns-text-find-change-and-grep-map-onto-pageds-model.md) (lower-case
  enumeration names were values of their own).
- **Scope:** Phase 8, coverage track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md):
  `paged-compat-ids-dom` (dom-gen's `--queue` and `--served`; `src/gen/`, the enumerations'
  `alias`; `src/uxp/mod.rs`, `UXP_MEMBERS`; `src/dom/scripts.rs`, `app.activeScript`;
  `src/es/prelude.js`, an error's `description`; `dom/errors.toml`; `src/dom/footnotes.rs`,
  `storyOffset`; `src/dom/ucf.rs`; `src/dom/scales.rs`), `paged-host-api` (`ucf`), the
  conformance cases `enum-aliases`, `active-script`, `uxp-require`, `footnote-story-offset`,
  `ucf-package` and `graphic-scales`,
  `docs/reference/ids-dom.json`,
  `ids-conformance.json`; `paged-compat-ids-census` (`.jsxlib` libraries, the `#include`s
  followed, `sources.toml`, `docs/reference/ids-census.json`); the recorder's UXP lane
  (`tooling/oracle/indesign/scripting/run-script.sh`).

## Context

ADR 1359 made the census count whole scripts: a script is covered when every member it uses
is served. Its last coverage was `scriptsCoveredServer` 55.8 % (198 of the server's 355
scripts) with `weightedMembersServer` at 86.8 %: most members were served, but most scripts
still missed one or two. Which member to bind next was a matter of reading the census by hand,
and the most used member is often not the one that lets the most scripts through.

Two kinds of names the census counted as unserved were not missing at all. InDesign's
enumerations answer every value under a lower-case alias as well (`ContentType.graphicType` is
`ContentType.GRAPHIC_TYPE`); the description listed a few such aliases as values of their own
(`SaveOptions.no`, `NothingEnum.nothing`), the rest not at all. And the UXP layer's names
(`console`, the members of `require("uxp")` and `require("os")`) are the runtime's, like
ExtendScript's `$`, but the census did not know them.

## Decision

1. **The queue.** `dom-gen --queue [N]` prints the unserved members in the order that covers
   the most server scripts soonest, greedily: each step takes the member that completes the
   most still-uncovered server scripts together with the steps before it, then the one that
   brings the most scripts closest (a script missing k members counts 1/k), then the most
   used. Each row says how many server scripts the member keeps out, how many it completes,
   the server coverage after it and its usage. `dom-gen --served` prints the names the census
   counts as served: the runtime's own, the object model's runnable members, the enumerations
   with their values and aliases, the collection protocol. The work of Phase 8 follows the
   queue; a member that cannot be served honestly is named in the status with its weight.
2. **Every enumeration value answers its alias.** The alias is the upper-case name in camel
   case (`GRAPHIC_TYPE` → `graphicType`, `ACROBAT_4` → `acrobat4`); a value whose alias
   InDesign spells otherwise says so in `dom/enums/*.toml` (`alias = "…"`). InDesign 20.0.1
   has four: `XMLFileEncoding.shiftJIS`, `PDFColorSpace.repurposeRGB` and `repurposeCMYK`,
   `BitmapCompression.automaticJPEG2000`. The alias is the same value (it prints its
   upper-case name and has its number); `for … in` lists the upper-case names. The lower-case
   entries ADR 1349 listed as values (`SaveOptions.no`, `NothingEnum.nothing`) are aliases now;
   dom-gen refuses an alias that names another value. The `enum-aliases` case reads every
   alias of every enumeration the description has, in InDesign and in paged.
3. **The census knows the UXP layer's names.** `UXP_MEMBERS` lists what the UXP layer answers:
   `console`'s members and those of the modules `require` gives (`uxp` with its `script` and
   `storage`, `localFileSystem`, the entries and their constants, `os`). A test holds the list
   to what a UXP run's own listing (`UXP_LISTING`) shows, so the census cannot count a name the
   runtime does not answer.
4. **`app.activeScript`** is the file of the script running, the innermost `doScript`'s, else
   the run's own, as a new `File`. Script text and a function have no file, and InDesign
   answers 30490 ("The current active script is not associated with a file."). **An error's
   `description`** is its message under a second name, as ExtendScript's errors have it. The
   `active-script` case holds both.
5. **The census reads a framework's libraries for their definitions.** ADR 1359 leaves a name
   out of a script's row when a script of the same source defines it. IdExtenso keeps its
   definitions in `.jsxlib` files, which the census did not read, so its own API
   (`$$.unload()`, the first entry of the queue, in 14 server scripts) counted as InDesign
   members. A `.jsxlib` file is now read for the names it defines, as a library: it is no
   script and has no row (`Census::define`; the default globs and IdExtenso's `include` name
   it). IdExtenso's libraries are not JavaScript Boa parses, so the lexical scan records the
   same two definitions the parser's walk does: a function as an object literal's key
   (`{ unload: function`) and a function assigned to a member (`.name = function`); the 29
   scripts scanned lexically gain them too. By itself this took
   `$$.unload()` out of the server scripts' rows: `scriptsCoveredServer` 245 → 262 of 355. That
   overstated them, since the members the libraries themselves use were counted nowhere: a
   script whose framework touches a member paged does not serve does not run. Item 6 closes it.
6. **A script takes in what it includes, transitively.** A script's row holds the members of
   every file it `#include`s (or `//@include`s), and of what those include, as its own uses:
   IdExtenso's scripts `#include '../$$.jsxinc'`, which includes `core/$$.Root.jsxlib`,
   `$$.Env.jsxlib`, `$$.JSON.jsxlib` and the rest; their InDesign members (`$$.Env.jsxlib`
   reads `app.activeWindow`, `layoutWindows` and `activeDocument`) are now the script's. An
   include is looked for beside the including file, then in each `#includepath` folder, the
   file name's case ignored (the Mac's file system ignores it); a library (`.jsxlib`) is parsed,
   or scanned lexically, for its uses as well as its definitions, and is still no script.
   IdExtenso's own loader is `#include`; every `$.evalFile` the census sees computes its path,
   so none is followed. Of the census's includes 294 are followed and 111 name no file of their
   source (examples in comments, `path/to/$$.jsxinc`, and `.jsxres` resources the census does
   not read); `totals` publishes both. **Weighting:** ADR 1344 weighs a member by the scripts
   that use it, so an included file's members count once for each script that includes it, in
   the rows and in `members`. ADR 1359's definitions still leave a row; a value assigned to a
   member (`String.CRLF = String.CR + String.LF`) is a use, not a definition, as it was.
   The rule moved the four numbers once, recorded with `dom-gen --allow-fall`; they rise from
   this baseline again:

   | | before (item 5) | after (transitive) |
   |---|---|---|
   | `scriptsCovered` | 383 of 798 (48.0 %) | 331 of 798 (41.5 %) |
   | `scriptsCoveredServer` | 262 of 355 (73.8 %) | 218 of 319 (68.3 %) |
   | `weightedMembers` | 79.6 % | 66.2 % |
   | `weightedMembersServer` | 89.9 % | 78.7 % |

   Member uses go from 16 915 to 33 944. 36 scripts leave the server's count, desktop scripts
   by ADR 1359's rule now that their framework's `activeWindow` and `layoutWindows` are theirs;
   IdExtenso's constants (`DQ`, `LINEs`, `CRLF`, `__class__`, its Random module's `out`)
   block others. This is the measure of whether a script runs.
7. **The recorder's UXP lane answers.** ADR 1359 left `uxp-require` pending because the lane's
   wrapper never wrote its result. InDesign 20.0.1 runs a UXP script after the `doScript` that
   starts it returns, and keeps the script's context only while its top-level promise is
   pending: the wrapper started its work as a floating async function, which never resumed. The
   wrapper now awaits it at the top level, and passes `require("uxp").script.args` on. Probes
   of InDesign 20.0.1's UXP: `app.scriptArgs` is undefined (a script reads `script.args`,
   `name=value` strings); `localFileSystem.getEntryWithUrl("file:" + path)` reads and writes
   under the home folder; `getDataFolder` is refused to scripts; `os` has `platform`, `arch`,
   `homedir`, `release`, `cpus`, `totalmem`, `freemem` and `networkInterfaces`, and no `tmpdir`
   or `EOL` (paged's has those two, not the last five). `uxp-require` reads its arguments from
   `script.args`, compares the `os` functions both have, and moves into the public cases.
8. **The transitive queue's single blockers.** From item 6's baseline the queue's first server
   scripts wait on one member each. A footnote's **`storyOffset`** is the insertion point
   before its reference character, in its story (the reference is one character of paged's
   story, ADR 1349, so a footnote added before it moves it as InDesign's does); a footnote
   object keeps the offset it was read at, so a script reads it fresh from `story.footnotes`
   after an edit before it. **`app.packageUCF(folder, file, mimeType)`** and
   **`app.unpackageUCF(file, folder)`** pack a folder of the sandbox as a UCF container and
   unpack one into a folder (made with its subfolders). The container is the engine's
   (`paged_host_api::ucf`: the `mimetype` entry first and stored, the files after it deflated
   in name order; a path leaving the folder, or more than 1 GiB unpacked, is refused). Both
   answer `undefined`; a container that is not there is InDesign's error 1 and makes no
   folder (InDesign 20.0.1). A page item's **`absoluteHorizontalScale`** and
   **`absoluteVerticalScale`** are its transform's scales in percent; a graphic's are its
   picture's transform inside the frame composed with the frame's, and its
   **`horizontalScale`** and **`verticalScale`** the picture's inside the frame alone. Both
   decompose as paged's own scale rows do (`decompose_transform`), a mirrored axis negative.
   Writing a graphic's scale scales the picture along that axis of its own, about its
   top-left, as InDesign keeps it; 0 % is InDesign's error 11268. Not yet, and counted: a
   negative scale (InDesign mirrors the picture) and writing a page item's scale (InDesign
   applies it to the path and the content and reads 100 % after). The cases
   `footnote-story-offset`, `ucf-package` and `graphic-scales`, recorded with InDesign
   20.0.1, hold them; ExtendScript's XML objects, the other blockers that weigh most, are
   ADR 1371's item 7.

## Consequences

- **Coverage.** The aliases, the UXP names, `activeScript` and `description` took
  `weightedMembers` to 78.0 % (from 76.8 %), `weightedMembersServer` to 88.0 % (from 86.8 %),
  `scriptsCovered` to 39.5 % (from 35.0 %) and `scriptsCoveredServer` to 61.4 % (218 of 355,
  from 198); ADRs 1371–1374 and item 5 to 79.6 %, 89.9 %, 48.0 % and 73.8 % (262 of 355).
  Item 6 sets the baseline the ratchet rises from: 66.2 %, 78.7 %, 41.5 % and 68.3 % (218 of
  319). Item 8 and ADR 1371's item 7 take them to 67.7 %, 80.3 %, 42.4 % and 70.5 % (225 of
  319): the server's two, the ones the programme holds, above 80 % and 70 %. What raw
  `weightedMembers` lacks (10 960 of 33 944 uses) is mostly ScriptUI's, which a server does not
  run, and the desktop's: `show` 194, `preferredSize` 110, `orientation` 109, `enabled` 108,
  `addEventListener` 107, `activeWindow` 94, `margins` 93, `setup` 92, `layoutWindows` 92,
  `onClick` 87, `helpTip` 79 (the census counts by name, so `orientation` and `margins` are
  ScriptUI's as much as a guide's or a page's).
- **Conformance.** 65 cases, 61 passing in every dimension. `xml-import` keeps its one
  recorded difference (below). `corner-options`, `paths` and `transparency` (ADRs 1371, 1372,
  1374) pass every dimension but the PDF's: on CI the rendered page's p99 ΔE is 4.76 for the
  corners against a bar of 2.5 (mean ΔE 0.71, SSIM 0.995), and the other two are above the bar
  as well. They are recorded as fails rather than met by loosening the bar. The cause is
  paged's, and it is not the rasteriser: paged's PDFs are byte-identical on CI's Linux and
  macOS runners (the corners' SHA-256 begins `9bf6525930d82d32`), both runners fail them (poppler
  26.01.0 and 26.11.0), and poppler 26.08.0 on a workstation measures CI's bytes to the same
  digits. The shapes match (in `transparency` every area covers the same pixels); the colours
  do not. InDesign writes the tints as DeviceCMYK (`0 0 0 0.3 k`) under the document's press
  profile. paged writes them converted to RGB, through the declared profile (Coated FOGRA39)
  when the host has it installed (`paged-color`'s `profiles::resolve_by_name` looks in Adobe's
  profile directory) and through its fallback when not: on CI 30 % black becomes grey 171
  against the 189 InDesign's file renders to, and 100 % black becomes 0 against 35/31/32. A
  workstation with InDesign installed has the profile, which is why the cases passed there.
  paged's PDF therefore depends, silently, on a resource the host may lack: core work for the
  PDF export (keep DeviceCMYK where the preset does not convert colour, as InDesign does, and
  report a missing declared profile rather than fall back unnoticed). The Open Sans text rules
  out the template's Minion Pro, the first suspect. A smaller difference stands beside it:
  paged sets the corner case's "Rounded" 9 pt left of InDesign's.
- **`xml-import` keeps its U+FEFF difference.** InDesign's `contents` of a story with tagged
  text carries a U+FEFF marker at each end of every tagged range, and InDesign counts the
  markers as characters: `characters`, `insertionPoints`, `index` and find results all step
  over them. paged's story has no marker characters. Adding them to `contents` alone would make
  `contents` disagree with every index the same script reads (a script that finds a word in
  `contents` and then reaches `characters[i]` would land beside it); matching InDesign means
  the markers as characters of paged's story, with the indices of every text API moved by
  them, which is core work, not the adapter's. The difference stays recorded in the ratchet.
- **What the queue names next.** Guides first: `guides` on a document, spread and page, and
  the `Guide` (`orientation`, `location` in the rulers' coordinates, `parent`, `remove`,
  `isValid`); paged's model and operations have them (the spreads collection's guides,
  `InsertGuide`, `MoveGuide`, `DeleteGuide`), the adapter has to keep a guide's identity
  across paged's positional ids. Then a section's `pageNumberStart` and `continueNumbering`
  (paged's sections need their start), `masterPageItems` and `override` (with the master's
  page origin of a right-hand page), `linkXmp`, `crossReferenceFormats`,
  `insertAnchoredObject` (a free frame anchored into text), `createOutlines`, and the scales
  not yet written (a frame's, a negative one). Many of the queue's single blockers are a
  framework's own names the census cannot resolve (basil.js's `b.layer`, IdExtenso's `out`
  and `Log`), not InDesign's.
- **The queue is a reading aid, not a gate.** It changes whenever the census or the served
  names do; nothing commits its output. The coverage ratchet in `ids-dom.json` is the gate.
