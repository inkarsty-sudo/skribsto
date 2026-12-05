/**
 * Plugin host: runs enabled plugins and owns the v1 API surface.
 *
 * Plugins are local, user-installed scripts — **full trust, like the
 * app itself** (this is not a sandbox). What the API *doesn't* hand
 * out is the point: no keyring, no raw IPC, no project paths beyond
 * what the plugin already sees in its inputs. Registrations are keyed
 * by plugin id, so disabling one drops every command and hook it
 * registered without needing its cooperation.
 */
import { translate } from "./i18n";
import { useUI } from "../stores/uiStore";

/** Mirror of the backend PLUGIN_API_VERSION — manifests must match. */
export const PLUGIN_API_VERSION = 1;

export interface PluginCommand {
  pluginId: string;
  id: string;
  label: string;
  run: () => void;
}

export interface ExportInput {
  format: string;
  fileName: string;
  content: string;
}

export type ExportHook = (input: ExportInput) => string | void;

const commands = new Map<string, PluginCommand>();
const exportHooks = new Map<string, ExportHook[]>();

/** Snapshot for the command palette (reads a version counter). */
export function getPluginCommands(): PluginCommand[] {
  return [...commands.values()];
}

/** Drop every registration a plugin made (disable / switch / reload). */
export function unloadPlugin(pluginId: string): void {
  for (const key of [...commands.keys()]) {
    if (key.startsWith(`${pluginId}:`)) commands.delete(key);
  }
  exportHooks.delete(pluginId);
}

export function unloadAllPlugins(): void {
  commands.clear();
  exportHooks.clear();
}

/**
 * Run a plugin's source against the frozen API. Returns an error
 * string on failure (nothing is left registered); null on success.
 */
export function loadPlugin(pluginId: string, source: string): string | null {
  unloadPlugin(pluginId);
  const api = makeApi(pluginId);
  try {
    // eslint-disable-next-line no-new-func -- plugins are user code by design
    const factory = new Function("api", `"use strict";\n${source}`);
    factory(api);
    return null;
  } catch (err) {
    unloadPlugin(pluginId);
    return err instanceof Error ? err.message : String(err);
  }
}

function makeApi(pluginId: string) {
  const prefix = `skribsto.plugin.${pluginId}.`;

  const commandsApi = Object.freeze({
    register(command: { id: string; label: string; run: () => void }) {
      const key = `${pluginId}:${command.id}`;
      commands.set(key, {
        pluginId,
        id: command.id,
        label: command.label,
        run: command.run,
      });
      return () => {
        commands.delete(key);
      };
    },
  });

  const hooksApi = Object.freeze({
    register(name: string, hook: ExportHook) {
      if (name !== "export") return () => {};
      const list = exportHooks.get(pluginId) ?? [];
      list.push(hook);
      exportHooks.set(pluginId, list);
      return () => {
        const current = exportHooks.get(pluginId) ?? [];
        exportHooks.set(
          pluginId,
          current.filter((entry) => entry !== hook),
        );
      };
    },
  });

  const storageApi = Object.freeze({
    async get(key: string): Promise<unknown> {
      try {
        return JSON.parse(localStorage.getItem(prefix + key) ?? "null");
      } catch {
        return null;
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      try {
        localStorage.setItem(prefix + key, JSON.stringify(value));
      } catch {
        /* quota or private mode: plugins degrade, never crash */
      }
    },
  });

  return Object.freeze({
    version: 1,
    id: pluginId,
    commands: commandsApi,
    hooks: hooksApi,
    storage: storageApi,
    toast: (kind: "success" | "error" | "info", message: string) =>
      useUI.getState().toast(kind, message),
    t: (key: string) => translate(key),
    log: (...args: unknown[]) => console.log(`[plugin:${pluginId}]`, ...args),
  });
}

/**
 * Chain every plugin's export hook over the text formats. A hook may
 * return a new content (replacing) or nothing (pass-through); a hook
 * that throws is logged and skipped — one bad plugin never breaks an
 * export.
 */
export function runExportHooks(input: ExportInput): string {
  let content = input.content;
  for (const [pluginId, hooks] of exportHooks) {
    for (const hook of hooks) {
      try {
        const out = hook({ ...input, content });
        if (typeof out === "string") content = out;
      } catch (err) {
        console.error(`[plugin:${pluginId}] export hook failed`, err);
      }
    }
  }
  return content;
}
