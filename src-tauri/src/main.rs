// Prevents an extra console window on Windows in release builds (harmless on
// Linux, kept for cross-platform parity of the codebase).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    skribsto_lib::run();
}
