//! Tauri command surface. One module per domain area; each command returns
//! `AppResult<T>` so failures reach the frontend as `{ code, message }`.

pub mod system;
