import { useEffect } from "react";
import { ProjectLauncher } from "./components/launcher/ProjectLauncher";
import { Workspace } from "./components/workspace/Workspace";
import { FolderPicker } from "./components/ui/FolderPicker";
import { Toasts } from "./components/ui/Toasts";
import { UpdateNotice } from "./components/ui/UpdateNotice";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { useProject } from "./stores/projectStore";
import { useUI } from "./stores/uiStore";

export default function App() {
  const theme = useUI((s) => s.theme);
  const current = useProject((s) => s.current);
  const setPaletteOpen = useUI((s) => s.setPaletteOpen);
  const setZen = useUI((s) => s.setZen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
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

  // One boundary around everything: a render crash anywhere (issue #82's
  // white screen) degrades to a recovery card instead of a blank app.
  return (
    <ErrorBoundary>
      {current ? <Workspace /> : <ProjectLauncher />}
      <Toasts />
      <FolderPicker />
      <UpdateNotice />
    </ErrorBoundary>
  );
}
