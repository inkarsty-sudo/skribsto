//! The AI engine (Phase 6): provider wire protocols, key storage, and the
//! token-budgeted smart-context assembler.
//!
//! Hard rules:
//! - API keys never enter `project.json`, the project DB, or any log.
//! - Every provider speaks through `providers::stream_chat`, so adding a
//!   new OpenAI-compatible endpoint is a base-URL change, not new code.
//! - Context assembly is deterministic and inspectable ("Inspect prompt").

pub mod audit;
pub mod board;
pub mod context;
pub mod plot;
pub mod continuity;
pub mod credentials;
pub mod providers;
pub mod whatif;