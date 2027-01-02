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

//! The comments of a workbook that is a document of its own (sheet ADR 546):
//! what a person does with the thread of a cell. In a placed workbook the
//! document has the comments and `page::threads` keeps the two together.

use serde::Deserialize;
use sheet_xlsx::threaded::Author;

use super::annotations::ThreadInfo;
use super::{SessionError, SheetSession};
use crate::page::threads::{excel_time, NO_PROVIDER};

/// One change to the comments of a sheet.
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum ThreadEdit {
    /// Start the thread of a cell, or answer it: a cell has one, as in Excel.
    Say {
        row: u32,
        col: u32,
        text: String,
        author: String,
        /// The time, in ms since 1970.
        now: f64,
        /// Where the comment's id starts from.
        seed: u32,
    },
    /// Another text for the comment `id`.
    Reword { id: String, text: String },
    /// Delete the comment `id`; the first one takes its thread with it.
    Delete { id: String },
    /// Resolve the thread of a cell, or open it again.
    Resolve { row: u32, col: u32, done: bool },
}

impl SheetSession {
    /// Make `edit`; `false` when its comment or its thread is not there.
    pub fn edit_thread(&mut self, sheet: u16, edit: &ThreadEdit) -> Result<bool, SessionError> {
        match edit {
            ThreadEdit::Say {
                row,
                col,
                text,
                author,
                now,
                seed,
            } => {
                let by = Author {
                    display_name: author,
                    user_id: author,
                    provider_id: NO_PROVIDER,
                };
                let time = excel_time(None, *now);
                let here = |t: &ThreadInfo| t.row == *row && t.col == *col;
                if self.list_threads(sheet)?.iter().any(here) {
                    self.reply_thread(sheet, *row, *col, &by, &time, text, *seed)?;
                } else {
                    self.add_thread(sheet, *row, *col, &by, &time, text, *seed)?;
                }
                Ok(true)
            }
            ThreadEdit::Reword { id, text } => self.edit_thread_comment(sheet, id, text),
            ThreadEdit::Delete { id } => self.delete_thread_comment(sheet, id),
            ThreadEdit::Resolve { row, col, done } => {
                self.set_thread_done(sheet, *row, *col, *done)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> SheetSession {
        SheetSession::new()
    }

    fn said(text: &str, seed: u32) -> ThreadEdit {
        let json = format!(
            r#"{{"op":"say","row":2,"col":1,"text":"{text}","author":"Ada","now":1767225600000,"seed":{seed}}}"#
        );
        serde_json::from_str(&json).unwrap()
    }

    fn texts(s: &SheetSession) -> Vec<String> {
        let all = s.list_threads(0).unwrap();
        all.into_iter()
            .flat_map(|t| t.comments)
            .map(|c| c.text)
            .collect()
    }

    #[test]
    fn a_cell_has_one_thread_and_the_file_keeps_it() {
        let mut s = session();
        assert!(s.edit_thread(0, &said("Is this net?", 1)).unwrap());
        assert!(s.edit_thread(0, &said("Gross.", 2)).unwrap());
        let reread = SheetSession::load_xlsx(&s.save_xlsx().unwrap()).unwrap();
        let threads = reread.list_threads(0).unwrap();
        assert_eq!(threads.len(), 1);
        assert_eq!((threads[0].row, threads[0].col), (2, 1));
        assert_eq!(texts(&reread), ["Is this net?", "Gross."]);
        let first = &threads[0].comments[0];
        assert_eq!(first.display_name.as_deref(), Some("Ada"));
        assert!(first.timestamp.starts_with("2026-01-01T00:00:00"));
    }

    #[test]
    fn a_comment_is_reworded_resolved_and_deleted() {
        let mut s = session();
        s.edit_thread(0, &said("Is this net?", 1)).unwrap();
        s.edit_thread(0, &said("Gross.", 2)).unwrap();
        let ids: Vec<String> = s.list_threads(0).unwrap()[0]
            .comments
            .iter()
            .map(|c| c.id.clone())
            .collect();
        let reword = ThreadEdit::Reword {
            id: ids[1].clone(),
            text: "Net.".into(),
        };
        assert!(s.edit_thread(0, &reword).unwrap());
        let resolve = |done| ThreadEdit::Resolve {
            row: 2,
            col: 1,
            done,
        };
        assert!(s.edit_thread(0, &resolve(true)).unwrap());
        assert!(s.list_threads(0).unwrap()[0].resolved);
        assert!(s.edit_thread(0, &resolve(false)).unwrap());
        assert_eq!(texts(&s), ["Is this net?", "Net."]);
        let delete = |id: &str| ThreadEdit::Delete { id: id.into() };
        assert!(s.edit_thread(0, &delete(&ids[0])).unwrap());
        assert!(texts(&s).is_empty());
        assert!(!s.edit_thread(0, &delete(&ids[0])).unwrap());
    }
}
