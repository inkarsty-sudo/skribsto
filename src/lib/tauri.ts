/**
 * Typed wrappers around Tauri's `invoke` — the single place the frontend
 * talks to Rust. Command names match the Rust `#[tauri::command]` functions
 * (snake_case on the wire).
 */
import { invoke } from "@tauri-apps/api/core";
import type { AppErrorPayload, AppInfo, DbStatus } from "../types";

/** True when running inside the Tauri webview (false in a plain browser). */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** App metadata + resolved XDG directories + platform info. */
export async function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

/**
 * Create/open + migrate the global app database and report its schema.
 * Proves SQLite, FTS5 and the migration runner work on this machine.
 */
export async function dbSelfTest(): Promise<DbStatus> {
  return invoke<DbStatus>("db_self_test");
}

/** Normalize whatever the IPC layer rejects with into a readable string. */
export function formatTauriError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    const payload = err as Partial<AppErrorPayload>;
    return payload.code ? `[${payload.code}] ${payload.message}` : String(payload.message);
  }
  return String(err);
}
