//! Tauri command surface. One module per domain area; each command returns
//! `AppResult<T>` so failures reach the frontend as `{ code, message }`.

pub mod ai;
pub mod bookmarks;
pub mod branches;
pub mod browse;
pub mod codex;
pub mod document;
pub mod export;
pub mod knowledge;
pub mod plot;
pub mod plugins;
pub mod project;
pub mod publishing;
pub mod search;
pub mod share;
pub mod settings;
pub mod snapshots;
pub mod slop;
pub mod spellcheck;
pub mod stats;
pub mod storage;
pub mod sync;
pub mod system;
pub mod universe;
pub mod update;
