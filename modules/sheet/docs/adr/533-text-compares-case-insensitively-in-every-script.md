# ADR 533 — Text compares case-insensitively in every script, through three folds

- **Status:** Accepted, 2026-11-28; the second and third fold added the same day. Amends the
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

## What is still different

- **Order is a collation in Excel, a code-point order here.** `="ä"<"b"`, `="ä"<"az"` and
  `="é"<"f"` are `TRUE` in Excel and `FALSE` here; `="straße"<"strassf"` is `FALSE` in Excel and
  `TRUE` here. Excel's sheet sort puts `Ａ`, `A`, `ä`, `az`, `b`, `fh`, `ﬁ`, `fj`, `sr`, `ss`,
  `ß`, `SS`, `st` in that order; `SORT` keeps equal texts in their first order (`Ａ,A,ﬁ,fi,ß,ss,SS`),
  where paged breaks the tie by the raw text.
- **Excel's comparison knows more equivalences than a fold.** It takes a composed and a
  decomposed accented letter for one (`é` = `e` + combining acute, `Å` = the ångström sign), a
  compatibility character for its plain form (`①` = `1`, `²` = `2`, `…` = `...`, `™` = `TM`,
  `Ĳ` = `IJ`, a no-break space = a space) and ignores a soft hyphen, a zero-width joiner or
  space and the Arabic tatweel. paged compares these as different. `MATCH("1",…)` finds `①` in
  Excel too.
- **`TEXTBEFORE` and `TEXTAFTER` with the instance omitted** (`TEXTBEFORE(text, delimiter, , 1)`)
  are `#VALUE!` here and read as instance 1 in Excel: the argument, not the fold.
- **Not measured:** data validation lists, the conditional-format rule "contains", the filter's
  value list, sheet, table and defined-name lookup by a full-width or kana spelling (they stay on
  the names fold), and Excel for Windows.

## Consequences

- Evidence: `sheet-core/src/casefold.rs` (unit tests of the measured pairs),
  `sheet-calc/tests/it/text_folds.rs` (the formulas above through the engine),
  `sheet-js/src/core/filter.rs` (the custom filter and Find), the lexer and parser tests for
  names, and the conformance suite, unchanged in its results.
- A workbook that relied on `"Ä"<>"ä"`, on `"ß"<>"ss"` or on `"Ａ"<>"A"` computes differently;
  Excel computes it the new way.
