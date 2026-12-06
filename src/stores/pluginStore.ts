/**
 * Installed plugins: the manifest list, per-plugin load errors, and
 * the load/toggle/install flows. Loading is sequential and idempotent
 * — every load starts by unloading that plugin's previous state.
 */
import { create } from "zustand";
import {
  formatTauriError,
  installExamplePlugin,
  installPluginFromUrl,
  listPlugins,
  readPluginSource,
  setPluginEnabled,
} from "../lib/tauri";
import {
  loadPlugin,
  unloadAllPlugins,
  unloadPlugin,
} from "../lib/pluginHost";
import { useUI } from "./uiStore";
import type { PluginManifest } from "../types";

interface PluginState {
  manifests: PluginManifest[];
  /** pluginId → load error (nulls are dropped from the record). */
  errors: Record<string, string>;
  loading: boolean;
  /** GitHub-URL install in flight (dialog shows a spinner). */
  urlBusy: boolean;
  /** Bumped whenever registrations change; the palette re-reads. */
  commandsVersion: number;

  load: (root: string) => Promise<void>;
  toggle: (root: string, id: string, enabled: boolean) => Promise<void>;
  installExample: (root: string) => Promise<void>;
  installFromUrl: (root: string, url: string) => Promise<boolean>;
  unloadAll: () => void;
}

async function runEnabled(root: string, manifests: PluginManifest[]) {
  const errors: Record<string, string> = {};
  for (const manifest of manifests.filter((entry) => entry.enabled)) {
    try {
      const source = await readPluginSource(root, manifest.id);
      const error = loadPlugin(manifest.id, source);
      if (error) errors[manifest.id] = error;
    } catch (err) {
      errors[manifest.id] = formatTauriError(err);
    }
  }
  return errors;
}

// Newest-load-wins: switching books mid-load must not leave the old
// book's plugins registered under the new one.
let loadSeq = 0;

export const usePluginStore = create<PluginState>((set, get) => ({
  manifests: [],
  errors: {},
  loading: false,
  urlBusy: false,
  commandsVersion: 0,

  load: async (root) => {
    const mine = ++loadSeq;
    set({ loading: true });
    try {
      unloadAllPlugins();
      const manifests = await listPlugins(root);
      const errors = await runEnabled(root, manifests);
      if (mine !== loadSeq) return; // superseded — the newer load owns the state
      set({
        manifests,
        errors,
        loading: false,
        commandsVersion: get().commandsVersion + 1,
      });
    } catch (err) {
      if (mine !== loadSeq) return;
      set({ loading: false, errors: { "": formatTauriError(err) } });
    }
  },

  toggle: async (root, id, enabled) => {
    try {
      const manifests = await setPluginEnabled(root, id, enabled);
      if (!enabled) {
        unloadPlugin(id);
        const errors = { ...get().errors };
        delete errors[id];
        set({ manifests, errors, commandsVersion: get().commandsVersion + 1 });
        return;
      }
      const errors = await runEnabled(root, manifests);
      set({
        manifests,
        errors,
        commandsVersion: get().commandsVersion + 1,
      });
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  installExample: async (root) => {
    try {
      const manifests = await installExamplePlugin(root);
      const errors = await runEnabled(root, manifests);
      set({
        manifests,
        errors,
        commandsVersion: get().commandsVersion + 1,
      });
      useUI.getState().toast("success", "Example plugin installed.");
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
    }
  },

  installFromUrl: async (root, url) => {
    if (get().urlBusy) return false;
    set({ urlBusy: true });
    try {
      const manifests = await installPluginFromUrl(root, url);
      const errors = await runEnabled(root, manifests);
      set({
        manifests,
        errors,
        commandsVersion: get().commandsVersion + 1,
      });
      useUI.getState().toast("success", "Plugin installed from GitHub.");
      return true;
    } catch (err) {
      useUI.getState().toast("error", formatTauriError(err));
      return false;
    } finally {
      set({ urlBusy: false });
    }
  },

  unloadAll: () => {
    unloadAllPlugins();
    set({
      manifests: [],
      errors: {},
      commandsVersion: get().commandsVersion + 1,
    });
  },
}));
