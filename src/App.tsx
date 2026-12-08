import { lazy, Suspense, useEffect } from "react";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { ProjectLauncher } from "./components/launcher/ProjectLauncher";
// The workspace (TipTap editor + every view) is the bulk of the bundle;
// the launcher is what a cold start shows, so ship that first and pull
// the editor chunk in only when a project actually opens.
const Workspace = lazy(() =>
  import("./components/workspace/Workspace").then((m) => ({ default: m.Workspace })),
);
import { FolderPicker } from "./components/ui/FolderPicker";
import { Toasts } from "./components/ui/Toasts";
import { UpdateNotice } from "./components/ui/UpdateNotice";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { useProject } from "./stores/projectStore";
import { useUI } from "./stores/uiStore";
import { useSpellStore } from "./stores/spellStore";
import { isMobilePlatform, resolveFolderPick, useFolderPick } from "./lib/folderPick";
import { isTauri } from "./lib/tauri";
import { syncStatusBar } from "./lib/statusBar";

/** Topmost Android overlay, in the order back should dismiss them. */
function closeTopOverlay(): boolean {
  const ui = useUI.getState();
  if (useFolderPick.getState().open) {
    resolveFolderPick(null); // cancel the pending pickFolder() promise
    return true;
  }
  if (ui.findOpen) { ui.setFindOpen(false); return true; }
  if (ui.paletteOpen) { ui.setPaletteOpen(false); return true; }
  if (ui.bookmarksOpen) { ui.setBookmarksOpen(false); return true; }
  if (ui.exportOpen) { ui.setExportOpen(false); return true; }
  if (ui.syncOpen) { ui.setSyncOpen(false); return true; }
  if (ui.pluginsOpen) { ui.setPluginsOpen(false); return true; }
  if (ui.citationsOpen) { ui.setCitationsOpen(false); return true; }
  if (ui.anthologyOpen) { ui.setAnthologyOpen(false); return true; }
  if (ui.shortcutsOpen) { ui.setShortcutsOpen(false); return true; }
  if (ui.inboxOpen) { ui.setInboxOpen(false); return true; }
  if (useSpellStore.getState().popover) {
    useSpellStore.getState().closePopover();
    return true;
  }
  return false;
}

function anyOverlayOpen(): boolean {
  const ui = useUI.getState();
  return (
    useFolderPick.getState().open ||
    ui.findOpen ||
    ui.paletteOpen ||
    ui.bookmarksOpen ||
    ui.exportOpen ||
    ui.syncOpen ||
    ui.pluginsOpen ||
    ui.citationsOpen ||
    ui.anthologyOpen ||
    ui.shortcutsOpen ||
    ui.inboxOpen ||
    useSpellStore.getState().popover !== null
  );
}

export default function App() {
  const theme = useUI((s) => s.theme);
  const current = useProject((s) => s.current);
  const setPaletteOpen = useUI((s) => s.setPaletteOpen);
  const setZen = useUI((s) => s.setZen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // System bars follow the app theme (Android only; no-op elsewhere).
    syncStatusBar();
  }, [theme]);

  // Global keyboard habits: Ctrl/Cmd+K palette, F11 zen.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(!useUI.getState().paletteOpen);
      } else if (event.key === "F11") {
        event.preventDefault();
        setZen(!useUI.getState().zen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setPaletteOpen, setZen]);

  // Android hardware/gesture back: while an overlay is open, the back
  // button dismisses it; otherwise the listener is unregistered so the
  // system keeps its default behaviour (background the app). Registering
  // only-while-needed avoids owning the "nothing to close" case at all.
  useEffect(() => {
    if (!isTauri() || !isMobilePlatform()) return;
    let disposed = false;
    let handle: Awaited<ReturnType<typeof onBackButtonPress>> | null = null;
    const sync = () => {
      if (disposed) return;
      if (anyOverlayOpen() && !handle) {
        void onBackButtonPress(() => {
          closeTopOverlay();
        }).then((registered) => {
          if (disposed) {
            void registered.unregister();
          } else {
            handle = registered;
          }
        });
      } else if (!anyOverlayOpen() && handle) {
        const current = handle;
        handle = null;
        void current.unregister();
      }
    };
    const unsubUi = useUI.subscribe(sync);
    const unsubSpell = useSpellStore.subscribe(sync);
    const unsubFolder = useFolderPick.subscribe(sync);
    sync();
    return () => {
      disposed = true;
      unsubUi();
      unsubSpell();
      unsubFolder();
      if (handle) void handle.unregister();
    };
  }, []);

  // One boundary around everything: a render crash anywhere (issue #82's
  // white screen) degrades to a recovery card instead of a blank app.
  return (
    <ErrorBoundary>
      {current ? (
        <Suspense
          fallback={
            <div
              role="status"
              aria-busy
              className="flex min-h-screen items-center justify-center bg-surface"
            >
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-edge border-t-accent" />
            </div>
          }
        >
          <Workspace />
        </Suspense>
      ) : (
        <ProjectLauncher />
      )}
      <Toasts />
      <FolderPicker />
      <UpdateNotice />
    </ErrorBoundary>
  );
}
