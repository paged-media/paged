# ADR 533 — Text compares case-insensitively in every script, through three folds

- **Status:** Accepted, 2026-11-28; the second and third fold added the same day; the
  collation added 2026-11-30 (amendment below). Amends the
  frozen `sheet-core` (an additive module and a behaviour change of `coerce` and `criteria` for
  text outside ASCII).
- **Scope:** `sheet-core/src/casefold.rs` (new) and its callers in `sheet-core`, `sheet-calc`,
  `sheet-fn`, `sheet-js`, `sheet-xlsx` and `sheet-parser` (`rewrite.rs`, `pratt.rs`);
  `sheet-parser/src/lexer.rs` (names and unquoted sheet names take letters of any script, and a
  backslash).

## Context

Case was folded with the ASCII rule at each call site. `="Ä"="ä"` was `FALSE`, a lookup for
`übersicht` missed `Übersicht`, and a sheet named `Übersicht` could not be referenced without
quotes because the lexer took ASCII letters only. Excel folds case in every script, and not in one
way: the first version of this decision had one fold, and the measurement showed three.

## Decision

1. **Three folds, each built on the one before** (`sheet-core/src/casefold.rs`), because Excel
   compares text in three ways (measured below):
   - **Names** (`casefold`): one character for one, case only (`Ä` = `ä`, `ς` = `σ`, `Я` = `я`). A
     character whose capital is several characters (`ß`) stays itself, and so does the dotless `ı`.
     Sheets, tables, columns, defined names, `LET` and `LAMBDA` names, and the text functions'
     own case-insensitive mode (`TEXTBEFORE`, `TEXTAFTER`, `TEXTSPLIT`).
   - **Wide** (`casefold::wide`): still one for one, and width and kana type are ignored as well
     (`Ａ` = `a`, `ｱ` = `ア`, `あ` = `ア`, `ァ` = `ア`). `MATCH`, `VLOOKUP`, `HLOOKUP`, `SEARCH`,
     every wildcard pattern (criteria, `MATCH`, `XMATCH` in wildcard mode, the custom filter) and
     Find.
   - **Full** (`casefold::full`): wide, and a character may fold to several (`ß` = `ss`, `ﬁ` = `fi`,
     `ŉ` = `ʼn`, `İ` = `i̇`, a kana with its voicing mark = the voiced kana). The comparison
     operators, criteria without a wildcard (`COUNTIF`, `SUMIF`, `AVERAGEIF`, the `*IFS`, the
     database functions, the custom filter), `XLOOKUP` and `XMATCH`, `UNIQUE`, `SWITCH`, and the
     primary key of `coerce::compare` (`SORT`, approximate lookups).
2. **Left on ASCII on purpose:** keywords, error codes, function names, format codes and OPC
   part names, which are ASCII by definition.
3. **Names.** A defined name or an unquoted sheet name takes letters and digits of any script,
   `_`, `.` and `\`. A name may start with a backslash (measured: Excel defines `\abc`, `\_x`,
   `\A1`, `a\b` and a lone `\`, reads them back in a formula, and takes `\x` as a `LET` name).

## Measured against Excel

Excel for Mac 16.114 and 16.115, 2026-11-28, formulas typed into a new workbook. Excel for
Windows is not measured and may differ.

The comparison operators (`=`, `<>`, `<`, …), which the full fold reproduces:

| Formula                                                           | Excel   | paged   |
| ----------------------------------------------------------------- | ------- | ------- |
| `="Ä"="ä"`, `="É"="é"`, `="Я"="я"`, `="ς"="σ"`, `="ſ"="S"`        | `TRUE`  | `TRUE`  |
| `="ß"="ss"`, `="ß"="SS"`, `="ẞ"="ss"`                             | `TRUE`  | `TRUE`  |
| `="ﬁ"="fi"`, `="ﬀ"="FF"`, `="ﬃ"="ffi"`, `="ﬅ"="ﬆ"`                 | `TRUE`  | `TRUE`  |
| `="ŉ"="ʼn"`, `="ǰ"="J̌"`, `="և"="եւ"`, `="İ"="i̇"`                   | `TRUE`  | `TRUE`  |
| `="Ａ"="A"`, `="１"="1"`, ideographic space = space               | `TRUE`  | `TRUE`  |
| `="ｱ"="ア"`, `="あ"="ア"`, `="ア"="ァ"`, `="ッ"="ツ"`, `="ｶﾞ"="ガ"` | `TRUE`  | `TRUE`  |
| `="e"="é"`, `="Æ"="AE"`, `="œ"="oe"`                              | `FALSE` | `FALSE` |
| `="İ"="i"`, `="İ"="I"`, `="I"="ı"`, `="ı"="i"`                    | `FALSE` | `FALSE` |
| `="ᾳ"="αι"` (`FALSE`), `="ᾼ"="ᾳ"` (`TRUE`)                        | as said | as said |
| `="ヽ"="ゝ"`, `="ー"="-"`, `="co-op"="coop"`                       | `FALSE` | `FALSE` |
| `="ß"<"st"`, `="ß">"s"`, `="ß"<="ss"`, `="straße">"strassd"`      | `TRUE`  | `TRUE`  |
| `="ß"<"sr"`, `="ß"<"ss"`, `="ss"<"ß"`, `="straße"<"strasse"`      | `FALSE` | `FALSE` |
| `EXACT("ß","ss")`, `EXACT("Ａ","A")`                              | `FALSE` | `FALSE` |

The callers, over `A1:A3` = `ß`, `ss`, `SS`; `A4:A5` = `Ａ`, `A`; `A6:A7` = `ﬁ`, `fi`;
`A10:A12` = `あ`, `ｱ`, `ア`:

| Formula                                                                  | Excel          | paged          |
| ------------------------------------------------------------------------ | -------------- | -------------- |
| `COUNTIF(A1:A3,"ss")`, `"ß"`, `"=ss"`, `">sr"`, `"<st"`                  | `3`            | `3`            |
| `COUNTIF(A1:A3,"<>ss")`                                                  | `0`            | `0`            |
| `COUNTIF(A4:A5,"a")`, `COUNTIF(A6:A7,"fi")`; `COUNTIF(A10:A12,"ア")`     | `2`; `3`       | `2`; `3`       |
| `SUMIF`, `SUMIFS`, `COUNTIFS`, `MAXIFS`, `DCOUNTA` with the criterion `ss` | count `ß`    | count `ß`      |
| `COUNTIF(A1:A3,"s?")`, `"s*"`, `"??"`, `"*s"`                            | `2`            | `2`            |
| `COUNTIF(A1:A3,"?")`, `"ß*"`, `"*ß"`; `COUNTIF(A1:A3,"ß?")`              | `1`; `0`       | `1`; `0`       |
| `COUNTIF(A4:A5,"a*")`, `COUNTIF(A4:A5,"?")`; `COUNTIF(A6:A7,"f?")`       | `2`; `1`       | `2`; `1`       |
| `XLOOKUP("ss",A1:A1,…)`, `XMATCH("ss",A1:A1)`, `XMATCH("a",A4:A4)`       | found          | found          |
| `XMATCH("s?",A1:A1,2)` (`#N/A`), `XMATCH("?",A1:A1,2)` (`1`)             | as said        | as said        |
| `ROWS(UNIQUE(A1:A3))`, of `A4:A5`, `A6:A7`, `A10:A12`                    | `1`            | `1`            |
| `SWITCH("ß","ss",1,0)`, `SUMPRODUCT(--(A1:A3="ss"))`                     | `1`, `3`       | `1`, `3`       |
| `MATCH("ss",A1:A1,0)`, `MATCH("fi",A6:A6,0)`, `VLOOKUP("ss",…)`          | `#N/A`         | `#N/A`         |
| `MATCH("a",A4:A4,0)`, `MATCH("ア",A10:A10,0)`, `VLOOKUP("a",A4:B4,…)`    | found          | found          |
| `MATCH("s?",A1:A1,0)` (`#N/A`), `MATCH("?",A1:A1,0)` (`1`)               | as said        | as said        |
| `MATCH("I",…)` on `ı`, `MATCH("i",…)` on `İ`                             | `#N/A`         | `#N/A`         |
| `SEARCH("ss","ß")`, `SEARCH("fi","ﬁ")`, `SEARCH("s?","ß")`               | error          | error          |
| `SEARCH("a","Ａ")`, `SEARCH("ア","あ")`, `SEARCH("ｱ","xア")`             | `1`, `1`, `2`  | `1`, `1`, `2`  |
| `FIND("ss","ß")`, `FIND("a","Ａ")`                                       | error          | error          |
| `TEXTBEFORE("xßy","SS",,1)`, `TEXTAFTER("xＡy","a",,1)`                  | `#N/A`         | `#VALUE!`      |

In the sheet itself: Find for `a` finds `Ａ` and for `ア` finds `あ`, and `ss` or `fi` find
neither `ß` nor `ﬁ` (the wide fold, whole cell and part of a cell alike). The AutoFilter's custom
criterion `ss` shows `ß` and `ss`; `s?` shows `ss` only, `?` every one-character cell, `*ss*`
only `ss` (the criteria rules). Both are as paged does it.

## Amendment, 2026-11-30: Excel's order is a collation, and so is its equality

Measured in Excel for Mac 2026-11-30 (`corpus/fn-corpus/text3/collate.golden.tsv`, 229 cases,
recorded): Excel's comparison operators order text by the root collation of the Unicode
Collation Algorithm, compared to the secondary level: accents count and sort after their letter
(`"a"<"ä"<"ae"<"af"<"b"`), case, width and kana type do not, punctuation and spaces are letters
that sort before the digits and the digits before the letters (`" "<"_"<"-"<","<…<"$"<"€"<"0"`),
French accents compare forwards (`"coté"<"côte"`), and every Nordic and Turkish letter falls where
the root collation puts it (`å`, `ø` with `a`, `o`; `þ` after `z`; `ı` after `i`, `İ` with `i`;
`ş`, `ğ`, `ç` after `s`, `g`, `c`). The same comparison is its equality: `=`, criteria,
`XLOOKUP`/`XMATCH`, `UNIQUE` and `SWITCH` take a composed and a decomposed accent for one,
`²` for `2` and ignore a soft hyphen (`COUNTIF`, `XMATCH`, `UNIQUE`, `SWITCH` each measured), while
`MATCH` and `VLOOKUP` exact do not (they keep the wide fold) and `EXACT` stays exact.

1. **The order is `sheet-core/src/collate.rs`:** the text folded by the full fold (so `ß` is `ss`
   and the measured equalities above stay), then compared by ICU4X's `icu_collator` with its
   compiled CLDR root data, strength secondary (`CollatorBorrowed::new_root`, behind the crate's
   `unstable` feature: only the root data is linked, no tailoring). Printable ASCII takes a fast
   path through a rank table derived from the collator itself (a unit test checks it against the
   collator on 4,000 random pairs). `cmp` is a total preorder; `eq` and `key` (the collation's
   sort key, for the accelerators' maps) agree with it.
2. **Its callers:** the comparison operators, `coerce::compare` (`SORT`, `SORTBY`, the
   approximate `MATCH`/`XMATCH`/`VLOOKUP`/`HLOOKUP`/`LOOKUP` and conditional formatting), the
   criteria (`<`, `>` and plain equality), `XLOOKUP`/`XMATCH` equality, `UNIQUE`, `SWITCH`, the
   custom filter and the range sort. `coerce::compare` no longer breaks a tie by the raw text,
   so `SORT` and the range sort keep equal texts in their first order, as Excel does
   (`SORT` of `ss, ß, SS, ẞ, st, sr` is `sr|ss|ß|SS|ẞ|st`). `GROUPBY`/`PIVOTBY` keys stay on the
   names fold (not measured).
3. **Licence and size.** `icu_collator` is Unicode-3.0 (allowed by `engine/core/deny.toml`) and
   was in the dependency tree before (paged.data's store); no new crate entered `Cargo.lock`.
   The sheet wasm (`cargo build --target wasm32-unknown-unknown -p sheet-js --profile
   wasm-sheet`, measured before and after this amendment): 9,292,113 → 9,609,318 bytes raw,
   5,708,121 → 5,938,432 after `wasm-opt -Oz` (+230 KB, +4.0%), 2,182,524 → 2,271,280 gzipped
   (+89 KB).
4. **Agreement:** all 240 seeded random pairs over accented, Nordic, Turkish and German
   letters, digits, a hyphen, an apostrophe and a space (60 of them kept in the corpus), 105 of
   110 designed pairs, the sort orders of eight word lists in both directions, and the lookups.

## What is still different

- **Excel's comparison is not an order for `ß`, `ẞ`, `ﬀ` and `ﬁ` against their spelled-out
  forms.** They are equal (`="ß"="ss"` is `TRUE`), yet `"ßa">"ssb"`, `"aßb">"assc"` and
  `"straße">"strassf"` while `"ß"<"ssz"`, and `"ﬁb"<"fia"` while `"ﬁa"<"fib"`, `"ﬀa">"ffb"`.
  paged orders the folded text (`ß` as `ss`), so it differs on those pairs and on what follows
  from them (`SORT`, approximate `MATCH`, `COUNTIF(…,">strassf")` over `straße`): ten listed
  rows, a ruling.
- **`MATCH`, `VLOOKUP` and `HLOOKUP` exact take a compatibility character for its plain form**
  (`MATCH("²",{"x","2"},0)` is 2, `MATCH("1",…)` finds `①`); paged's one-for-one wide fold does
  not (a listed defect).
- **`TEXTBEFORE` and `TEXTAFTER` with the instance omitted** read as instance 1 since
  2026-11-30, as Excel does (the omitted-argument policy of `sheet-calc`, recorded in
  `textbefore.golden.tsv` and `textafter.golden.tsv`); `TEXTBEFORE("xßy","SS",,1)` is `#N/A` in
  both.
- **Not measured:** `GROUPBY`/`PIVOTBY` key order, data validation lists, the conditional-format
  rule "contains", the filter's
  value list, sheet, table and defined-name lookup by a full-width or kana spelling (they stay on
  the names fold), and Excel for Windows.

## Consequences

- Evidence: `sheet-core/src/casefold.rs` (unit tests of the measured pairs),
  `sheet-calc/tests/it/text_folds.rs` (the formulas above through the engine),
  `sheet-file/src/session/filter.rs` (the custom filter and Find), the lexer and parser tests for
  names, and the conformance suite, unchanged in its results.
- A workbook that relied on `"Ä"<>"ä"`, on `"ß"<>"ss"` or on `"Ａ"<>"A"` computes differently;
  Excel computes it the new way.
- 2026-11-30: the collation's evidence is `sheet-core/src/collate.rs` (its unit tests) and the
  recorded `text3/collate.golden.tsv` in the Excel oracle lane. A workbook that relied on
  `"ä">"z"`, on `"é"<>"e"&UNICHAR(769)` or on `SORT` breaking a case tie by the raw text
  computes differently; Excel computes it the new way.
