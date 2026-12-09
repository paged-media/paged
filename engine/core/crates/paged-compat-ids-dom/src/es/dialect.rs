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

//! ExtendScript's syntax beyond ECMAScript, rewritten into ECMAScript that
//! means the same, every rewrite keeping each line on its line:
//!
//! - a triple-quoted string (`"""…"""`, `'''…'''`, escapes processed)
//!   becomes an ordinary string whose line breaks are `\n` escapes followed
//!   by a line continuation;
//! - an assignment that is the right operand of `||` or `&&` without
//!   parentheses (`doc || doc = app.activeDocument`), which ExtendScript
//!   reads as `doc || (doc = …)`, gets the parentheses;
//! - a `catch (e) {` block first shapes the caught error as ExtendScript
//!   shapes it (its number, message, line and file, `super::errors`);
//! - `$.line` and `$.fileName` become the line and file of the code that
//!   reads them, which the engine does not record for a property read;
//! - E4X's attribute step, `x.@name` and `x.@*`, becomes the method call
//!   that means the same (`xml.js`, engine ADR 1371);
//! - the completion value: a script whose last statement is a declaration,
//!   an `if` or a `with` completes with that statement's own value, or
//!   `undefined`, never the value of a statement before it (ExtendScript
//!   and ECMAScript 2015; Boa keeps the earlier value).

use super::lex::{self, Edit, Kind, Token};

/// The global the `catch` rewrite calls.
pub(crate) const SHAPE_FN: &str = "__pagedShapeError";

/// A triple-quoted string as an ordinary string literal, on the same lines.
fn triple(text: &str) -> String {
    let quote = &text[..1];
    let body = &text[3..text.len().saturating_sub(3).max(3)];
    let mut out = String::with_capacity(body.len() + 8);
    out.push_str(quote);
    let mut chars = body.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                out.push('\\');
                if let Some(n) = chars.next() {
                    out.push(n);
                }
            }
            '\n' => out.push_str("\\n\\\n"),
            c if c.to_string() == quote => {
                out.push('\\');
                out.push(c);
            }
            c => out.push(c),
        }
    }
    out.push_str(quote);
    out
}

fn is_assignment(op: &str) -> bool {
    matches!(
        op,
        "=" | "+="
            | "-="
            | "*="
            | "/="
            | "%="
            | "<<="
            | ">>="
            | ">>>="
            | "&="
            | "|="
            | "^="
            | "**="
    )
}

/// The index of the token after a simple assignment target starting at
/// `i` (`name`, `a.b`, `a[0].c`), or `None`.
fn target_end(src: &str, toks: &[Token], i: usize) -> Option<usize> {
    let first = toks.get(i)?;
    if first.kind != Kind::Ident {
        return None;
    }
    let word = first.text(src);
    if word != "this" && lex::KEYWORDS.contains(&word) {
        return None;
    }
    let mut j = i + 1;
    loop {
        match toks.get(j).map(|t| t.text(src)) {
            Some(".") if toks.get(j + 1).is_some_and(|t| t.kind == Kind::Ident) => j += 2,
            Some("[") => {
                let mut depth = 0i32;
                loop {
                    match toks.get(j)?.text(src) {
                        "[" | "(" | "{" => depth += 1,
                        "]" | ")" | "}" => depth -= 1,
                        _ => {}
                    }
                    j += 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            _ => return Some(j),
        }
    }
}

/// Whether a token can end an expression (so a line break after it may
/// end the statement).
fn ends_expression(src: &str, t: &Token) -> bool {
    match t.kind {
        Kind::Punct => matches!(t.text(src), ")" | "]" | "}" | "++" | "--"),
        Kind::Ident => !lex::KEYWORDS.contains(&t.text(src)) || t.text(src) == "this",
        _ => true,
    }
}

/// Whether a token after a line break continues the expression before it
/// (ECMAScript inserts no semicolon before it).
fn continues_expression(src: &str, t: &Token) -> bool {
    t.kind == Kind::Punct && !matches!(t.text(src), "{" | "!" | "~" | "++" | "--")
        || t.kind == Kind::Regex
        || (t.kind == Kind::Ident && matches!(t.text(src), "in" | "instanceof"))
}

/// The byte offset where the expression starting at token `i` ends.
fn expression_end(src: &str, toks: &[Token], i: usize) -> usize {
    let mut depth = 0i32;
    let mut j = i;
    let mut end = toks.get(i).map_or(src.len(), |t| t.end);
    while let Some(t) = toks.get(j) {
        let text = t.text(src);
        if depth == 0 && j > i {
            if matches!(text, ";" | "," | ")" | "]" | "}") {
                break;
            }
            let prev = &toks[j - 1];
            if t.newline_before && ends_expression(src, prev) && !continues_expression(src, t) {
                break;
            }
        }
        match text {
            "(" | "[" | "{" if t.kind == Kind::Punct => depth += 1,
            ")" | "]" | "}" if t.kind == Kind::Punct => {
                depth -= 1;
                if depth < 0 {
                    break;
                }
            }
            _ => {}
        }
        end = t.end;
        j += 1;
    }
    end
}

/// The edits of the three token rewrites (triple quotes, `|| x = y`,
/// `catch`).
fn edits(src: &str, file: &str) -> Vec<Edit> {
    let all = lex::tokens(src);
    let mut out = Vec::new();
    for t in &all {
        if t.kind == Kind::Triple {
            out.push(Edit {
                at: t.start,
                remove: t.end - t.start,
                text: triple(t.text(src)),
            });
        }
    }
    let toks: Vec<Token> = all
        .into_iter()
        .filter(|t| t.kind != Kind::Comment)
        .collect();
    for (i, t) in toks.iter().enumerate() {
        let text = t.text(src);
        if t.kind == Kind::Punct && (text == "||" || text == "&&") {
            let Some(after) = target_end(src, &toks, i + 1) else {
                continue;
            };
            let Some(op) = toks.get(after) else { continue };
            if op.kind != Kind::Punct || !is_assignment(op.text(src)) || after + 1 >= toks.len() {
                continue;
            }
            out.push(Edit {
                at: toks[i + 1].start,
                remove: 0,
                text: "(".into(),
            });
            out.push(Edit {
                at: expression_end(src, &toks, after + 1),
                remove: 0,
                text: ")".into(),
            });
        }
        if t.kind == Kind::Ident && text == "catch" {
            let shape = toks.get(i + 1..i + 5).filter(|w| {
                w[0].is(src, "(")
                    && w[1].kind == Kind::Ident
                    && w[2].is(src, ")")
                    && w[3].is(src, "{")
            });
            if let Some(w) = shape {
                let name = w[1].text(src);
                out.push(Edit {
                    at: w[3].end,
                    remove: 0,
                    text: format!(" {name} = {SHAPE_FN}({name});"),
                });
            }
        }
        if let Some(edit) = here_literal(src, &toks, i, file) {
            out.push(edit);
        }
        if let Some(edit) = attribute_step(src, &toks, i) {
            out.push(edit);
        }
    }
    out
}

/// E4X's attribute step at token `i`, written without spaces: `.@name` as
/// `.attribute("name")`, `.@*` as `.attributes()` (engine ADR 1371).
fn attribute_step(src: &str, toks: &[Token], i: usize) -> Option<Edit> {
    let [dot, at, name] = toks.get(i..i + 3)? else {
        return None;
    };
    if !dot.is(src, ".") || !at.is(src, "@") || at.start != dot.end || name.start != at.end {
        return None;
    }
    let call = if name.kind == Kind::Ident {
        format!("attribute(\"{}\")", name.text(src))
    } else if name.is(src, "*") {
        "attributes()".to_string()
    } else {
        return None;
    };
    Some(Edit {
        at: at.start,
        remove: name.end - at.start,
        text: call,
    })
}

/// Whether the `{` at token `i` opens a block (a statement or a function
/// body) rather than an object literal.
fn opens_block(src: &str, toks: &[Token], i: usize) -> bool {
    let Some(prev) = i.checked_sub(1).map(|p| &toks[p]) else {
        return true;
    };
    matches!(
        prev.text(src),
        ")" | ";" | "{" | "}" | "=>" | "else" | "try" | "finally" | "do"
    )
}

/// The token where the statement holding token `i` starts: ExtendScript
/// counts `$.line` from there. Walks back over what encloses `i` within the
/// statement (parentheses, brackets, object literals) to the `;`, the
/// block's `{` or `}`, or the line break that ends the statement before.
fn statement_start(src: &str, toks: &[Token], i: usize) -> usize {
    let mut j = i;
    while j > 0 {
        let t = &toks[j - 1];
        match t.text(src) {
            ";" if t.kind == Kind::Punct => return j,
            "{" if t.kind == Kind::Punct => {
                if opens_block(src, toks, j - 1) {
                    return j;
                }
                j -= 1;
            }
            ")" | "]" | "}" if t.kind == Kind::Punct => {
                // Skip what the bracket closes; a block before is the end
                // of the statement before.
                let mut depth = 0i32;
                let mut k = j - 1;
                loop {
                    match toks[k].text(src) {
                        ")" | "]" | "}" => depth += 1,
                        "(" | "[" | "{" => depth -= 1,
                        _ => {}
                    }
                    if depth == 0 || k == 0 {
                        break;
                    }
                    k -= 1;
                }
                if t.is(src, "}") && opens_block(src, toks, k) {
                    return j;
                }
                j = k;
            }
            _ => {
                let here = &toks[j];
                if here.newline_before
                    && ends_expression(src, t)
                    && !continues_expression(src, here)
                {
                    return j;
                }
                j -= 1;
            }
        }
    }
    0
}

/// `$.line` and `$.fileName` read at token `i`, as the literal the reading
/// code's own position gives: the line of the statement that reads it and
/// the file the author wrote, which the engine does not record for a
/// property read.
fn here_literal(src: &str, toks: &[Token], i: usize, file: &str) -> Option<Edit> {
    let w = toks.get(i..i + 3)?;
    if !(w[0].is(src, "$") && w[1].is(src, ".")) {
        return None;
    }
    let member = w[2].text(src);
    if member != "line" && member != "fileName" {
        return None;
    }
    let after = toks.get(i + 3).map(|t| t.text(src));
    let before = i.checked_sub(1).map(|p| toks[p].text(src));
    if before == Some(".") || after.is_some_and(|a| is_assignment(a) || a == "++" || a == "--") {
        return None;
    }
    let text = if member == "line" {
        let start = toks[statement_start(src, toks, i)].start;
        (src[..start].matches('\n').count() + 1).to_string()
    } else {
        serde_json::to_string(file).unwrap_or_else(|_| "\"\"".into())
    };
    Some(Edit {
        at: w[0].start,
        remove: w[2].end - w[0].start,
        text: format!("({text})"),
    })
}

/// The token rewrites of one file's text (see the module documentation);
/// `file` is what `$.fileName` reads in it.
pub(crate) fn rewrite(src: &str, file: &str) -> String {
    let edits = edits(src, file);
    if edits.is_empty() {
        return src.to_string();
    }
    lex::apply(src, edits)
}

/// The kind of a script's last statement, as the completion rewrite needs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Last {
    /// A `var`, `let` or `const` declaration.
    Declaration,
    /// An `if` or a `with` statement, by its keyword.
    Branch(&'static str),
    Other,
}

/// The kind of the last top-level statement and the number of them, or
/// `None` when the source does not parse.
fn last_statement(src: &str) -> Option<(Last, usize)> {
    use boa_engine::ast::declaration::Declaration;
    use boa_engine::ast::scope::Scope;
    use boa_engine::ast::{Statement, StatementListItem};
    use boa_engine::interner::Interner;
    use boa_engine::parser::{Parser, Source};
    let mut interner = Interner::default();
    let script = Parser::new(Source::from_bytes(src))
        .parse_script(&Scope::new_global(), &mut interner)
        .ok()?;
    let items = script.statements().statements();
    let kind = match items.last() {
        Some(StatementListItem::Statement(s)) => match s.as_ref() {
            Statement::Var(_) => Last::Declaration,
            Statement::If(_) => Last::Branch("if"),
            Statement::With(_) => Last::Branch("with"),
            _ => Last::Other,
        },
        Some(StatementListItem::Declaration(d)) => match d.as_ref() {
            Declaration::Lexical(_) => Last::Declaration,
            _ => Last::Other,
        },
        None => Last::Other,
    };
    Some((kind, items.len()))
}

/// `src` with its completion value made ExtendScript's (see the module
/// documentation); unchanged when it does not parse or nothing changes.
pub(crate) fn completion(src: &str) -> String {
    let Some((last, count)) = last_statement(src) else {
        return src.to_string();
    };
    match last {
        Last::Other => src.to_string(),
        // After the last declaration: a new last line, never an error's.
        Last::Declaration => format!("{src}\nvoid 0;"),
        Last::Branch(keyword) => {
            let toks = lex::significant(src);
            let mut depth = 0i32;
            let mut start = None;
            for (i, t) in toks.iter().enumerate() {
                match t.text(src) {
                    "(" | "[" | "{" if t.kind == Kind::Punct => depth += 1,
                    ")" | "]" | "}" if t.kind == Kind::Punct => depth -= 1,
                    word if depth == 0 && t.kind == Kind::Ident && word == keyword => {
                        let prev = i.checked_sub(1).map(|p| toks[p].text(src));
                        if !matches!(prev, Some("else" | ")" | ":" | ".")) {
                            start = Some(t.start);
                        }
                    }
                    _ => {}
                }
            }
            let Some(at) = start else {
                return src.to_string();
            };
            let candidate = lex::apply(
                src,
                vec![Edit {
                    at,
                    remove: 0,
                    text: "void 0; ".into(),
                }],
            );
            // Kept only when the parser agrees it is one statement more,
            // the same statement still last.
            match last_statement(&candidate) {
                Some((again, n)) if again == last && n == count + 1 => candidate,
                _ => src.to_string(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn triple_quoted_strings_keep_their_lines() {
        let out = rewrite(
            "var s = \"\"\"one\ntwo\\t\"x\" \"\"\";\nvar t = '''it's''';",
            "",
        );
        assert_eq!(
            out,
            "var s = \"one\\n\\\ntwo\\t\\\"x\\\" \";\nvar t = 'it\\'s';"
        );
        assert_eq!(out.lines().count(), 3);
    }

    #[test]
    fn an_attribute_step_is_a_method_call() {
        assert_eq!(
            rewrite("x.@id == 1 && x.Item.@*.length()", ""),
            "x.attribute(\"id\") == 1 && x.Item.attributes().length()"
        );
        assert_eq!(rewrite("a. @b; \"x.@y\"", ""), "a. @b; \"x.@y\"");
    }

    #[test]
    fn an_assignment_after_or_gets_its_parentheses() {
        assert_eq!(rewrite("doc || doc = app.x;", ""), "doc || (doc = app.x);");
        assert_eq!(
            rewrite("a && a.b[0] = f(1, 2)\nnext()", ""),
            "a && (a.b[0] = f(1, 2))\nnext()"
        );
        assert_eq!(rewrite("x = a || b;", ""), "x = a || b;");
        assert_eq!(rewrite("if (a || b == c) {}", ""), "if (a || b == c) {}");
        assert_eq!(rewrite("g(a || b = 1, 2)", ""), "g(a || (b = 1), 2)");
        assert_eq!(
            rewrite("a || b = c ? d\n  : e;", ""),
            "a || (b = c ? d\n  : e);"
        );
        assert_eq!(rewrite("s = 'a || b = c'", ""), "s = 'a || b = c'");
    }

    #[test]
    fn a_catch_block_shapes_its_error_first() {
        assert_eq!(
            rewrite("try { f() } catch (e) { log(e) }", ""),
            format!("try {{ f() }} catch (e) {{ e = {SHAPE_FN}(e); log(e) }}")
        );
        assert_eq!(rewrite("// catch (e) {", ""), "// catch (e) {");
    }

    #[test]
    fn dollar_line_and_file_name_are_where_they_are_read() {
        assert_eq!(
            rewrite(
                "a;\nx = [$.line, $.fileName];\n$.line = 2; o.$.line",
                "/s/a.jsx"
            ),
            "a;\nx = [(2), (\"/s/a.jsx\")];\n$.line = 2; o.$.line"
        );
        // The line of the statement that reads it.
        let line = |src: &str| {
            let out = rewrite(src, "");
            out[out.find("((").map_or(0, |i| i + 1)..]
                .chars()
                .skip(1)
                .take_while(char::is_ascii_digit)
                .collect::<String>()
        };
        assert_eq!(line("a;\nvar x = [1,\n  ($.line)];"), "2");
        assert_eq!(line("f(function () {\n  return ($.line);\n});"), "2");
        assert_eq!(line("o = {\n  a: ($.line)\n};"), "1");
        assert_eq!(line("if (x) {\n  y();\n}\nz(1,\n ($.line))"), "4");
        assert_eq!(line("a = 1\nb = g(\n ($.line))"), "2");
    }

    #[test]
    fn the_completion_value_is_extendscripts() {
        assert_eq!(completion("1; var x = 2;"), "1; var x = 2;\nvoid 0;");
        assert_eq!(
            completion("1; if (false) { 2 }"),
            "1; void 0; if (false) { 2 }"
        );
        assert_eq!(
            completion("if (a) { 1 } else if (b) { 2 }"),
            "void 0; if (a) { 1 } else if (b) { 2 }"
        );
        assert_eq!(completion("x = 1;"), "x = 1;");
        assert_eq!(completion("var = ;"), "var = ;");
    }
}
