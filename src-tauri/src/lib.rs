//! Skribsto application library: Tauri wiring, command surface, storage layer.
//!
//! Phase 1 scope:
//! - [`error`] — unified serializable [`AppError`].
//! - [`models`] — wire-format structs kept 1:1 with `src/types/index.ts`.
//! - [`db`] — XDG paths, SQLite connections, versioned migrations (FTS5).
//! - [`commands::system`] — app metadata + storage self-test.

use tauri::Manager;

pub mod ai;
pub mod commands;
pub mod db;
pub mod error;
pub mod fs;
pub mod models;

use std::path::PathBuf;

pub use error::{AppError, AppResult};

/// State managed by Tauri and injected into commands.
///
/// Holds the resolved XDG directories for this user:
/// - `config_dir` — `~/.config/skribsto` (user-level settings, provider profiles)
/// - `data_dir`   — `~/.local/share/skribsto` (global app database, recent projects)
/// - `cache_dir`  — `~/.cache/skribsto` (regenerable caches; safe to delete)
///
/// Note: API keys are NEVER stored here or in a project's `project.json`;
/// they go to the Linux keyring (Phase 6).
#[derive(Clone)]
pub struct AppState {
    pub config_dir: PathBuf,
    pub data_dir: PathBuf,
    pub cache_dir: PathBuf,
}

/// Entry point called by `main.rs`.
// Android loads this symbol as the activity's entry point; without the
// macro the .so builds fine but fails tauri's runtime symbol validation.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            // Android/iOS have no XDG hierarchy: app processes get no HOME
            // (or an unwritable one), so the freedesktop resolution used to
            // fail here and abort startup — the v0.7.0 "apk crashes on
            // launch" report (#68). Mobile builds take the app-owned
            // directories the platform hands us instead.
            #[cfg(mobile)]
            let paths = {
                let resolver = app.path();
                models::XdgPaths {
                    config_dir: resolver.app_config_dir().map_err(|e| e.to_string())?,
                    data_dir: resolver.app_data_dir().map_err(|e| e.to_string())?,
                    cache_dir: resolver.app_cache_dir().map_err(|e| e.to_string())?,
                }
            };
            #[cfg(not(mobile))]
            let paths = db::xdg_paths().map_err(|e| e.to_string())?;

            // Directory creation: desktop keeps failing fast (a broken home
            // should be loud); mobile warns and continues — a launch must
            // never die over mkdir.
            match db::init_dirs(&paths) {
                Ok(()) => {}
                #[cfg(mobile)]
                Err(err) => {
                    eprintln!("[skribsto] WARNING: could not create app directories: {err}");
                }
                #[cfg(not(mobile))]
                Err(err) => return Err(err.to_string().into()),
            }

            let state = AppState {
                config_dir: paths.config_dir.clone(),
                data_dir: paths.data_dir.clone(),
                cache_dir: paths.cache_dir.clone(),
            };

            // Warm up the global app database so first launch is instant and
            // migration failures surface immediately (rather than on first use).
            let app_db = state.data_dir.join("app.db");
            if let Err(err) = db::open_db(&app_db) {
                eprintln!("[skribsto] WARNING: could not initialize app database at {app_db:?}: {err}");
            }

            app.manage(state);

            // Item 8 — global capture hotkey: jot an idea from any app.
            // Desktop only (the plugin has no mobile backend); Android
            // still gets the in-app inbox via mod+shift+i and the palette.
            // Registration is best-effort: another program may own it.
            #[cfg(desktop)]
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                if let Err(err) = app.global_shortcut().register("CommandOrControl+Alt+I") {
                    eprintln!("[skribsto] global capture hotkey unavailable: {err}");
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init());

    // The OS-global capture shortcut (item 8) is a desktop affordance:
    // Android has no global-shortcut backend, so mobile builds skip the
    // plugin entirely — the in-app inbox stays on mod+shift+i and the
    // palette.
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
                if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                    use tauri::Emitter;
                    let _ = app.emit("idea-capture", ());
                }
            })
            .build(),
    );

    builder
        .invoke_handler(tauri::generate_handler![
            commands::system::app_info,
            commands::system::db_self_test,
            commands::project::create_project,
            commands::plugins::list_plugins,
            commands::plugins::read_plugin_source,
            commands::plugins::set_plugin_enabled,
            commands::plugins::install_example_plugin,
            commands::plugins::install_plugin_from_url,
            commands::publishing::get_publishing,
            commands::publishing::save_publishing,
            commands::publishing::set_publishing_cover,
            commands::publishing::clear_publishing_cover,
            commands::project::open_project,
            commands::project::list_recents,
            commands::project::forget_project,
            commands::project::reindex_project,
            commands::project::project_health_check,
            commands::project::project_exists,
            commands::document::list_documents,
            commands::document::get_document,
            commands::document::create_document,
            commands::document::update_document_meta,
            commands::document::set_document_content,
            commands::document::reorder_document,
            commands::document::rebalance_folder,
            commands::document::delete_document,
            commands::document::restore_document,
            commands::document::purge_document,
            commands::search::search_project,
            commands::search::search_everything,
            commands::bookmarks::toggle_bookmark,
            commands::bookmarks::list_bookmarks,
            commands::knowledge::list_knowledge,
            commands::knowledge::create_knowledge_item,
            commands::knowledge::update_knowledge_item,
            commands::knowledge::delete_knowledge_item,
            commands::knowledge::set_knowledge_status,
            commands::knowledge::clear_knowledge_status,
            commands::stats::stats_project,
            commands::settings::get_setting,
            commands::settings::set_setting,
            commands::slop::get_custom_slop_words,
            commands::slop::set_custom_slop_words,
            commands::codex::list_codex,
            commands::codex::set_codex_image,
            commands::codex::clear_codex_image,
            commands::codex::get_codex_image,
            commands::codex::get_codex,
            commands::codex::create_codex,
            commands::codex::update_codex,
            commands::codex::delete_codex,
            commands::codex::list_codex_links,
            commands::codex::link_codex,
            commands::codex::unlink_codex,
            commands::codex::entry_mentions,
            commands::codex::bible_suggestions,
            commands::codex::accept_bible_suggestion,
            commands::codex::dismiss_bible_suggestion,
            commands::codex::restore_bible_suggestions,
            commands::spellcheck::read_cached_dictionary,
            commands::spellcheck::save_cached_dictionary,
            commands::spellcheck::list_spell_ignores,
            commands::spellcheck::add_spell_ignore,
            commands::spellcheck::clear_spell_ignores,
            commands::branches::list_branches,
            commands::branches::create_branch,
            commands::branches::switch_branch,
            commands::branches::update_branch,
            commands::branches::rename_branch,
            commands::branches::delete_branch,
            commands::branches::get_branch,
            commands::ai::list_ai_profiles,
            commands::ai::save_ai_profile,
            commands::ai::delete_ai_profile,
            commands::ai::set_default_ai_profile,
            commands::ai::set_ai_key,
            commands::ai::has_ai_key,
            commands::ai::clear_ai_key,
            commands::ai::key_backend,
            commands::ai::test_ai_profile,
            commands::ai::detect_ollama,
            commands::ai::cancel_chat_stream,
            commands::ai::list_conversations,
            commands::ai::create_conversation,
            commands::ai::rename_conversation,
            commands::ai::delete_conversation,
            commands::ai::list_chat_messages,
            commands::ai::update_chat_message,
            commands::ai::delete_chat_message,
            commands::ai::clear_chat,
            commands::ai::preview_context,
            commands::ai::chat_stream,
            commands::ai::get_style_dna,
            commands::ai::set_style_dna,
            commands::ai::ai_transform,
            commands::ai::continue_writing,
            commands::ai::audit_prose,
            commands::ai::list_board_members,
            commands::ai::editorial_board,
            commands::plot::list_plot_beats,
            commands::plot::replace_plot_beats,
            commands::plot::add_plot_beat,
            commands::plot::update_plot_beat,
            commands::plot::move_plot_beat,
            commands::plot::delete_plot_beat,
            commands::plot::assign_document_to_beat,
            commands::ai::plot_suggest_assignments,
            commands::universe::list_universe_books,
            commands::universe::add_universe_book,
            commands::universe::remove_universe_book,
            commands::universe::list_universe_codex,
            commands::ai::continuity_check,
            commands::ai::whatif_simulate,
            commands::snapshots::create_snapshot,
            commands::snapshots::list_snapshots,
            commands::snapshots::get_snapshot,
            commands::snapshots::restore_snapshot,
            commands::snapshots::delete_snapshot,
            commands::snapshots::rename_snapshot,
            commands::export::export_manuscript,
            commands::export::save_export,
            commands::export::export_project_bundle,
            commands::export::save_export_binary,
            commands::sync::get_sync_state,
            commands::sync::save_sync_credentials,
            commands::sync::clear_sync_credentials,
            commands::sync::get_project_sync,
            commands::sync::sync_project,
            commands::sync::list_cloud_projects,
            commands::sync::download_cloud_project,
            commands::storage::get_storage_state,
            commands::storage::save_storage_webdav,
            commands::storage::save_storage_s3,
            commands::storage::clear_storage,
            commands::storage::get_storage_status,
            commands::storage::push_storage_bundle,
            commands::storage::pull_storage_bundle,
            commands::share::share_start,
            commands::share::share_stop,
            commands::share::share_status,
            commands::share::share_connect,
            commands::share::share_confirm_receive,
            commands::share::share_cancel,
            commands::browse::list_storage_roots,
            commands::browse::stage_folder,
            commands::browse::list_directory,
            commands::browse::default_export_path,
            commands::browse::stage_image_bytes,
            commands::update::check_for_update,
            commands::update::download_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Skribsto");
}
