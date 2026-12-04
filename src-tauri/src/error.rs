//! Unified, serializable application error.
//!
//! Every `#[tauri::command]` returns [`AppResult<T>`] = `Result<T, AppError>`.
//! [`AppError`] serializes to `{ "code": "<machine-readable>", "message":
//! "<human-readable>" }` so the frontend can toast friendly errors and react
//! to specific failure modes (e.g. `db`, `ai`, `notFound`).

use thiserror::Error;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),

    /// File exists where it shouldn't / missing where it should exist.
    #[error("Not found: {message}")]
    NotFound { message: String },

    /// User input failed validation (bad path, malformed frontmatter, ...).
    #[error("Invalid input: {message}")]
    Validation { message: String },

    /// XDG / config problems (e.g. no home directory resolvable).
    #[error("Configuration error: {message}")]
    Config { message: String },

    /// AI provider problems (network, auth, bad JSON from model, ...).
    #[error("AI provider error: {message}")]
    Ai { message: String },

    /// Cloud sync problems (network, rejected key, missing cloud schema).
    #[error("Sync error: {message}")]
    Sync { message: String },
}

impl AppError {
    /// Stable machine-readable identifier for frontend switching.
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Io(_) => "io",
            AppError::Json(_) => "json",
            AppError::Db(_) => "db",
            AppError::NotFound { .. } => "notFound",
            AppError::Validation { .. } => "validation",
            AppError::Config { .. } => "config",
            AppError::Ai { .. } => "ai",
            AppError::Sync { .. } => "sync",
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        AppError::NotFound {
            message: message.into(),
        }
    }

    pub fn validation(message: impl Into<String>) -> Self {
        AppError::Validation {
            message: message.into(),
        }
    }

    pub fn config(message: impl Into<String>) -> Self {
        AppError::Config {
            message: message.into(),
        }
    }

    pub fn ai(message: impl Into<String>) -> Self {
        AppError::Ai {
            message: message.into(),
        }
    }

    pub fn sync(message: impl Into<String>) -> Self {
        AppError::Sync {
            message: message.into(),
        }
    }
}

impl serde::Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let mut st = serializer.serialize_struct("AppError", 2)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_serializes_with_code_and_message() {
        let err = AppError::validation("scene title too long");
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["code"], "validation");
        assert_eq!(json["message"], "Invalid input: scene title too long");
    }

    #[test]
    fn codes_are_stable() {
        assert_eq!(AppError::from(std::io::Error::new(std::io::ErrorKind::Other, "x")).code(), "io");
        assert_eq!(AppError::not_found("y").code(), "notFound");
        assert_eq!(AppError::ai("z").code(), "ai");
    }
}
