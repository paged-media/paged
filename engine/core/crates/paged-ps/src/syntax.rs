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

//! PostScript's syntax on its own: the tokens of a file the interpreter's
//! scanner reads, for files in PostScript syntax that are settings rather
//! than programs to run (an Acrobat Distiller `.joboptions`; engine ADR
//! 1359). Nothing is executed: `//name` stays a name.

use crate::file::PsFile;
use crate::object::{Obj, V};

/// One token.
#[derive(Debug, Clone, PartialEq)]
pub enum Token {
    Int(i64),
    Real(f64),
    /// A literal name, `/Name`, without its slash.
    Name(String),
    /// An executable name: an operator or a word such as `true`, `[`,
    /// `]`, `<<` and `>>`.
    Word(String),
    /// A string, literal, hexadecimal or ASCII85, decoded.
    Str(Vec<u8>),
    /// A procedure, `{ … }`, with its tokens.
    Proc(Vec<Token>),
}

/// Why a file is not PostScript syntax.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyntaxError;

impl std::fmt::Display for SyntaxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("not PostScript syntax")
    }
}

impl std::error::Error for SyntaxError {}

fn token(o: &Obj) -> Token {
    match &o.v {
        V::Int(i) => Token::Int(i64::from(*i)),
        V::Real(r) => Token::Real(*r),
        V::Bool(b) => Token::Word(b.to_string()),
        V::Name(n) if o.exec => Token::Word(n.to_string()),
        V::Name(n) => Token::Name(n.to_string()),
        V::Str(s) => Token::Str(s.bytes()),
        V::Array(a) if o.exec => Token::Proc(a.items().iter().map(token).collect()),
        _ => Token::Word(String::new()),
    }
}

/// Every token of `bytes`, in order.
pub fn tokens(bytes: &[u8]) -> Result<Vec<Token>, SyntaxError> {
    let mut f = PsFile::from_vec(bytes.to_vec());
    let mut out = Vec::new();
    loop {
        match crate::scanner::next(&mut f, &mut |_| None) {
            Ok(Some(o)) => out.push(token(&o)),
            Ok(None) => return Ok(out),
            Err(_) => return Err(SyntaxError),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dictionary_reads_as_its_tokens() {
        let t =
            tokens(b"<< /A 1 /B 1.5 /C (x) /D [ /E ] /F true >> setdistillerparams % c\n").unwrap();
        assert_eq!(
            t,
            [
                Token::Word("<<".into()),
                Token::Name("A".into()),
                Token::Int(1),
                Token::Name("B".into()),
                Token::Real(1.5),
                Token::Name("C".into()),
                Token::Str(b"x".to_vec()),
                Token::Name("D".into()),
                Token::Word("[".into()),
                Token::Name("E".into()),
                Token::Word("]".into()),
                Token::Name("F".into()),
                Token::Word("true".into()),
                Token::Word(">>".into()),
                Token::Word("setdistillerparams".into()),
            ]
        );
        assert_eq!(tokens(b"<< (open"), Err(SyntaxError));
    }
}
