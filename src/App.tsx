import { useEffect } from "react";
import { ProjectLauncher } from "./components/launcher/ProjectLauncher";
import { Workspace } from "./components/workspace/Workspace";
import { Toasts } from "./components/ui/Toasts";
import { useProject } from "./stores/projectStore";
import { useUI } from "./stores/uiStore";

export default function App() {
  const theme = useUI((s) => s.theme);
  const current = useProject((s) => s.current);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <>
      {current ? <Workspace /> : <ProjectLauncher />}
      <Toasts />
    </>
  );
}
