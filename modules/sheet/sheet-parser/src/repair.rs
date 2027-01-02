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

//! What an entry may leave out (sheet ADR 551): the last closing bracket.
//! `=SUM(1,2` is entered as `=SUM(1,2)`, as in Excel. Anything else that does
//! not parse is the person's to correct.

use sheet_core::ast::Formula;

use crate::{parse, ParseCtx, ParseError};

/// Parse `body` (without its `=`) as an entry: as [`parse`] does, and with
/// its last closing bracket added when exactly that one is missing. The error
/// is always the one of the text as it was typed.
pub fn parse_entry(body: &str, ctx: &dyn ParseCtx) -> Result<Formula, ParseError> {
    parse(body, ctx).or_else(|err| {
        if !wants_one_bracket(body) {
            return Err(err);
        }
        parse(&format!("{body})"), ctx).map_err(|_| err)
    })
}

/// Whether `body` opens one bracket more than it closes. Text in quotation
/// marks, quoted sheet names and `[…]` are not read; one of them left open is
/// another mistake.
fn wants_one_bracket(body: &str) -> bool {
    let mut open = 0i32;
    let mut until: Option<char> = None;
    let mut nested = 0u32;
    for ch in body.chars() {
        match until {
            Some(']') if ch == '[' => nested += 1,
            Some(']') if ch == ']' && nested > 0 => nested -= 1,
            Some(end) if ch == end => until = None,
            Some(_) => {}
            None => match ch {
                '"' | '\'' => until = Some(ch),
                '[' => until = Some(']'),
                '(' => open += 1,
                ')' => open -= 1,
                _ => {}
            },
        }
        if open < 0 {
            return false;
        }
    }
    until.is_none() && open == 1
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn only_the_last_bracket_is_added__feat__sheet_edit_typed_entry() {
        for body in [
            "SUM(1,2",
            "SUM(ABS(1),2",
            "PI(",
            "LEN(\"a)\"",
            "2*(1+2",
            "SUM(Table1[a(b]",
        ] {
            assert!(wants_one_bracket(body), "{body}");
        }
        for body in [
            "SUM(1,2)",
            "SUM(1,2))",
            "SUM(IF(TRUE,1,2",
            "LEN(\"ab",
            "1+",
            "'My (sheet'!A1",
            ")(",
        ] {
            assert!(!wants_one_bracket(body), "{body}");
        }
    }
}
