/**
 * Cloud sync (Supabase) state.
 *
 * Same race-guard pattern as the other stores: every async action carries an
 * epoch and re-checks it before committing, so a slow response from a
 * previous project can never overwrite fresh state.
 */
import { create } from "zustand";
import {
  clearSyncCredentials,
  downloadCloudProject,
  formatTauriError,
  getProjectSync,
  getSyncState,
  listCloudProjects,
  saveSyncCredentials,
  syncProject,
} from "../lib/tauri";
import { useUI } from "./uiStore";
import { useProject } from "./projectStore";
import { translate } from "../lib/i18n";
import type {
  CloudProject,
  ProjectSyncInfo,
  SyncReport,
  SyncState,
} from "../types";

let syncEpoch = 0;

interface SyncStore {
  /** Global credential state (null until first load). */
  state: SyncState | null;
  /** Per-project facts for the currently open book (null = none/no project). */
  projectInfo: ProjectSyncInfo | null;
  loading: boolean;
  saving: boolean;
  syncing: boolean;
  lastReport: SyncReport | null;
  cloudProjects: CloudProject[] | null;
  cloudLoading: boolean;
  downloading: boolean;
  error: string | null;

  /** Loads global state + (optionally) the open project's sync info. */
  load: (root?: string | null) => Promise<void>;
  loadProjectInfo: (root: string | null) => Promise<void>;
  saveCredentials: (url: string, key: string) => Promise<boolean>;
  disconnect: () => Promise<void>;
  syncNow: (root: string) => Promise<void>;
  refreshCloud: () => Promise<void>;
  /** Downloads and OPENS the project. Returns the new folder or null. */
  download: (cloudId: string, parentDir: string) => Promise<string | null>;
  clearError: () => void;
}

export const useSyncStore = create<SyncStore>((set, get) => ({
  state: null,
  projectInfo: null,
  loading: false,
  saving: false,
  syncing: false,
  lastReport: null,
  cloudProjects: null,
  cloudLoading: false,
  downloading: false,
  error: null,

  load: async (root) => {
    const epoch = ++syncEpoch;
    set({ loading: true, error: null });
    try {
      const state = await getSyncState();
      if (epoch !== syncEpoch) return;
      set({ state, loading: false });
    } catch (err) {
      if (epoch !== syncEpoch) return;
      set({ loading: false, error: formatTauriError(err) });
      return;
    }
    await get().loadProjectInfo(root ?? null);
  },

  loadProjectInfo: async (root) => {
    if (!root) {
      set({ projectInfo: null });
      return;
    }
    const epoch = ++syncEpoch;
    try {
      const info = await getProjectSync(root);
      if (epoch !== syncEpoch) return;
      set({ projectInfo: info });
    } catch {
      // A project without sync info is normal (never synced) — stay quiet.
      if (epoch !== syncEpoch) return;
      set({ projectInfo: null });
    }
  },

  saveCredentials: async (url, key) => {
    const epoch = ++syncEpoch;
    set({ saving: true, error: null });
    try {
      const state = await saveSyncCredentials(url, key);
      if (epoch !== syncEpoch) return false;
      set({ saving: false, state });
      useUI.getState().toast("success", translate("sync.saved"));
      return true;
    } catch (err) {
      if (epoch !== syncEpoch) return false;
      const message = formatTauriError(err);
      set({ saving: false, error: message });
      return false;
    }
  },

  disconnect: async () => {
    const epoch = ++syncEpoch;
    try {
      await clearSyncCredentials();
      if (epoch !== syncEpoch) return;
      set({ state: { configured: false, url: null, backend: null }, error: null });
    } catch (err) {
      if (epoch !== syncEpoch) return;
      set({ error: formatTauriError(err) });
    }
  },

  syncNow: async (root) => {
    const epoch = ++syncEpoch;
    set({ syncing: true, error: null });
    try {
      const report = await syncProject(root);
      if (epoch !== syncEpoch) return;
      set({ syncing: false, lastReport: report });
      const info = await getProjectSync(root);
      if (epoch !== syncEpoch) return;
      set({ projectInfo: info });
      useUI.getState().toast(
        "success",
        translate("sync.done") +
          ` — ${report.pushedFiles + report.pulledFiles} files, ` +
          `${report.pushedRecords + report.pulledRecords} records`,
      );
    } catch (err) {
      if (epoch !== syncEpoch) return;
      const message = formatTauriError(err);
      set({ syncing: false, error: message });
      useUI.getState().toast("error", message);
    }
  },

  refreshCloud: async () => {
    const epoch = ++syncEpoch;
    set({ cloudLoading: true, error: null });
    try {
      const cloudProjects = await listCloudProjects();
      if (epoch !== syncEpoch) return;
      set({ cloudProjects, cloudLoading: false });
    } catch (err) {
      if (epoch !== syncEpoch) return;
      set({ cloudLoading: false, error: formatTauriError(err) });
    }
  },

  download: async (cloudId, parentDir) => {
    const epoch = ++syncEpoch;
    set({ downloading: true, error: null });
    try {
      const root = await downloadCloudProject(cloudId, parentDir);
      if (epoch !== syncEpoch) return null;
      set({ downloading: false });
      useUI
        .getState()
        .toast("success", translate("sync.downloaded"));
      await useProject.getState().open(root);
      return root;
    } catch (err) {
      if (epoch !== syncEpoch) return null;
      const message = formatTauriError(err);
      set({ downloading: false, error: message });
      useUI.getState().toast("error", message);
      return null;
    }
  },

  clearError: () => set({ error: null }),
}));