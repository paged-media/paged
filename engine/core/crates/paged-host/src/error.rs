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

//! The one error the host answers with.
//!
//! Every surface maps an [`Error`] by its [`ErrorKind`]: the command line
//! to its error status, a script to an exception, a service to a status.
//! The message is the same everywhere: [`Error`]'s `Display` is the
//! outermost sentence, and [`std::error::Error::source`] walks the causes
//! under it, so a caller that reports the chain (anyhow's `{:?}`, `{:#}`)
//! prints what the command line has always printed.

use std::fmt;

/// What kind of failure an [`Error`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ErrorKind {
    /// The request is wrong: an option value, a binding, a page or an
    /// element that does not exist, a profile that is not CMYK, no
    /// document loaded.
    Invalid,
    /// A file could not be read or written.
    Io,
    /// The engine refused or failed the operation; the message carries
    /// its words.
    Engine,
    /// The output's name and its format do not agree, or nothing here
    /// writes it (engine ADR 1526): wrong before any document is read, a
    /// usage error on the command line.
    Output,
}

/// A host failure: its kind, its message and the causes under it.
pub struct Error {
    kind: ErrorKind,
    inner: anyhow::Error,
}

/// The host's `Result`.
pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    /// An error of `kind` saying `message`.
    pub fn new(kind: ErrorKind, message: impl fmt::Display) -> Self {
        Self {
            kind,
            inner: anyhow::anyhow!("{message}"),
        }
    }

    /// [`ErrorKind::Invalid`], saying `message`.
    pub fn invalid(message: impl fmt::Display) -> Self {
        Self::new(ErrorKind::Invalid, message)
    }

    /// [`ErrorKind::Engine`], saying `message`.
    pub fn engine(message: impl fmt::Display) -> Self {
        Self::new(ErrorKind::Engine, message)
    }

    /// An error of `kind` saying `message`, caused by `source`.
    pub fn caused(
        kind: ErrorKind,
        source: impl std::error::Error + Send + Sync + 'static,
        message: impl fmt::Display + Send + Sync + 'static,
    ) -> Self {
        Self {
            kind,
            inner: anyhow::Error::new(source).context(message),
        }
    }

    /// The file operation `what` failed with `source`.
    pub fn io(source: std::io::Error, what: impl fmt::Display + Send + Sync + 'static) -> Self {
        Self::caused(ErrorKind::Io, source, what)
    }

    pub fn kind(&self) -> ErrorKind {
        self.kind
    }

    /// The same error under one more sentence, as anyhow's `context`.
    pub fn context(self, message: impl fmt::Display + Send + Sync + 'static) -> Self {
        Self {
            kind: self.kind,
            inner: self.inner.context(message),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if f.alternate() {
            write!(f, "{:#}", self.inner)
        } else {
            write!(f, "{}", self.inner)
        }
    }
}

impl fmt::Debug for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(&self.inner, f)
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        self.inner.source()
    }
}

impl From<std::io::Error> for Error {
    fn from(source: std::io::Error) -> Self {
        Self {
            kind: ErrorKind::Io,
            inner: anyhow::Error::new(source),
        }
    }
}

/// `context` on a host `Result`, as anyhow's.
pub trait ResultExt<T> {
    fn context(self, message: impl fmt::Display + Send + Sync + 'static) -> Result<T>;
    fn with_context<M: fmt::Display + Send + Sync + 'static>(
        self,
        message: impl FnOnce() -> M,
    ) -> Result<T>;
}

impl<T> ResultExt<T> for Result<T> {
    fn context(self, message: impl fmt::Display + Send + Sync + 'static) -> Result<T> {
        self.map_err(|e| e.context(message))
    }

    fn with_context<M: fmt::Display + Send + Sync + 'static>(
        self,
        message: impl FnOnce() -> M,
    ) -> Result<T> {
        self.map_err(|e| e.context(message()))
    }
}

/// A file operation's `Result` as a host one, under `what`.
pub(crate) trait IoContext<T> {
    fn io_context<M: fmt::Display + Send + Sync + 'static>(
        self,
        what: impl FnOnce() -> M,
    ) -> Result<T>;
}

impl<T> IoContext<T> for std::io::Result<T> {
    fn io_context<M: fmt::Display + Send + Sync + 'static>(
        self,
        what: impl FnOnce() -> M,
    ) -> Result<T> {
        self.map_err(|e| Error::io(e, what()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Wrapped in anyhow, as the command line's `main` reports it, the
    /// chain reads as an anyhow chain built in place would.
    #[test]
    fn the_chain_reads_as_anyhow_s() {
        let io = std::io::Error::new(std::io::ErrorKind::NotFound, "gone");
        let host = Error::io(io, "read a.idml").context("open");
        assert_eq!(host.kind(), ErrorKind::Io);
        let wrapped = anyhow::Error::from(host);
        let built = anyhow::Error::new(std::io::Error::new(std::io::ErrorKind::NotFound, "gone"))
            .context("read a.idml")
            .context("open");
        assert_eq!(format!("{wrapped:?}"), format!("{built:?}"));
        assert_eq!(format!("{wrapped:#}"), format!("{built:#}"));
        assert_eq!(wrapped.to_string(), "open");
    }
}
