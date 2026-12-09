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
  `src/es/prelude.js`, an error's `description`; `dom/errors.toml`), the conformance cases
  `enum-aliases`, `active-script` and `uxp-require`, `docs/reference/ids-dom.json`,
  `ids-conformance.json`; `paged-compat-ids-census` (`.jsxlib` libraries, `sources.toml`,
  `docs/reference/ids-census.json`); the recorder's UXP lane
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
   script, has no row and counts no member use (`Census::define`; the default globs and
   IdExtenso's `include` name it). IdExtenso's libraries are not JavaScript Boa parses, so the
   lexical scan records the same two definitions the parser's walk does: a function as an
   object literal's key (`{ unload: function`) and a function assigned to a member
   (`.name = function`); the 29 scripts scanned lexically gain them too. The members' counts are
   unchanged; only the rows lose the names their source defines. `scriptsCoveredServer` goes
   from 245 to 262 of 355 by this correction alone, `scriptsCovered` from 359 to 383 of 798;
   `weightedMembers` does not move. The census says nothing of whether IdExtenso's framework
   runs under paged, and the members its libraries use are not counted, as before.
6. **The recorder's UXP lane answers.** ADR 1359 left `uxp-require` pending because the lane's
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

## Consequences

- **Coverage.** `weightedMembers` 78.0 % (from 76.8 %), `weightedMembersServer` 88.0 % (from
  86.8 %), `scriptsCovered` 39.5 % (from 35.0 %), `scriptsCoveredServer` 61.4 % (218 of 355,
  from 198), moved by the aliases, the UXP names, `activeScript` and `description`.
- **Conformance.** 54 cases, 53 passing in every dimension; `xml-import` keeps its one
  recorded difference (ADR 1359).
- **`xml-import` keeps its U+FEFF difference.** InDesign's `contents` of a story with tagged
  text carries a U+FEFF marker at each end of every tagged range, and InDesign counts the
  markers as characters: `characters`, `insertionPoints`, `index` and find results all step
  over them. paged's story has no marker characters. Adding them to `contents` alone would make
  `contents` disagree with every index the same script reads (a script that finds a word in
  `contents` and then reaches `characters[i]` would land beside it); matching InDesign means
  the markers as characters of paged's story, with the indices of every text API moved by
  them, which is core work, not the adapter's. The difference stays recorded in the ratchet.
- **The queue is a reading aid, not a gate.** It changes whenever the census or the served
  names do; nothing commits its output. The coverage ratchet in `ids-dom.json` is the gate.
