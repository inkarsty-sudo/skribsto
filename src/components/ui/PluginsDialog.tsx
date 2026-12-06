/**
 * Plugin manager: what is installed under `<book>/plugins/`, whether
 * it is enabled, and any load error — plus the bundled example.
 *
 * Plugins are local, user-installed scripts (full trust, like the app
 * itself). The API they receive hands out no secrets; this dialog is
 * the one place to see and flip them.
 */
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader, Package, Plus, Upload, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { usePluginStore } from "../../stores/pluginStore";
import { useProject } from "../../stores/projectStore";
import { PLUGIN_API_VERSION } from "../../lib/pluginHost";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PluginsDialog({ open, onOpenChange }: Props) {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root) ?? "";
  const manifests = usePluginStore((s) => s.manifests);
  const errors = usePluginStore((s) => s.errors);
  const toggle = usePluginStore((s) => s.toggle);
  const installExample = usePluginStore((s) => s.installExample);
  const installFromUrl = usePluginStore((s) => s.installFromUrl);
  const urlBusy = usePluginStore((s) => s.urlBusy);
  const [githubUrl, setGithubUrl] = useState("");

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-panel border border-edge bg-layer p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <Dialog.Title className="flex items-center gap-2 font-serif text-lg">
              <Package className="h-4 w-4 text-accent" aria-hidden />
              {t("plugins.heading")}
            </Dialog.Title>
            <Dialog.Close
              className="btn-icon !h-7 !w-7 text-faint hover:text-ink"
              aria-label={t("common.close")}
              title={t("common.close")}
            >
              <X size={16} strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-1 text-xs leading-5 text-muted">
            {t("plugins.trust")}
          </Dialog.Description>

          <div className="mt-4 space-y-2">
            {manifests.length === 0 ? (
              <p className="py-4 text-center font-serif text-sm italic text-faint">
                {t("plugins.empty")}
              </p>
            ) : (
              manifests.map((manifest) => (
                <div
                  key={manifest.id}
                  className="rounded border border-edge px-3 py-2.5"
                >
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">
                      {manifest.name}
                    </span>
                    <span className="font-mono text-[10px] text-faint">
                      v{manifest.version}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={manifest.enabled}
                      aria-label={t(manifest.enabled ? "plugins.disable" : "plugins.enable")}
                      title={t(manifest.enabled ? "plugins.disable" : "plugins.enable")}
                      className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
                        manifest.enabled ? "bg-accent" : "bg-layer-2"
                      }`}
                      onClick={() => void toggle(root, manifest.id, !manifest.enabled)}
                    >
                      <span
                        className={`absolute top-0.5 h-3 w-3 rounded-full bg-layer transition-all ${
                          manifest.enabled ? "left-3.5" : "left-0.5"
                        }`}
                      />
                    </button>
                  </div>
                  {manifest.description ? (
                    <p className="mt-0.5 text-[11px] leading-4 text-muted">
                      {manifest.description}
                    </p>
                  ) : null}
                  <p className="mt-1 font-mono text-[9px] text-faint">
                    {manifest.id} · {t("plugins.api").replace("{n}", String(manifest.api))}
                  </p>
                  {errors[manifest.id] ? (
                    <p className="mt-1 text-[10px] text-danger">
                      {t("plugins.error").replace("{msg}", errors[manifest.id])}
                    </p>
                  ) : null}
                </div>
              ))
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                className="btn-ghost !px-2.5 !py-1.5 !text-xs"
                onClick={() => void installExample(root)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {t("plugins.installExample")}
              </button>
              <span className="font-mono text-[10px] text-faint">
                {t("plugins.apiVersion").replace("{n}", String(PLUGIN_API_VERSION))}
              </span>
            </div>

            {/* Install from a public GitHub repository (item 23). */}
            <div className="space-y-1.5 rounded border border-edge bg-layer-2 px-3 py-2.5">
              <p className="label-caps text-faint">{t("plugins.githubUrl")}</p>
              <p className="text-[10px] leading-4 text-faint">
                {t("plugins.githubHint")}
              </p>
              <div className="flex items-end gap-2">
                <label className="block min-w-0 flex-1">
                  <input
                    value={githubUrl}
                    onChange={(e) => setGithubUrl(e.target.value)}
                    placeholder="https://github.com/owner/plugin"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t("plugins.githubUrl")}
                    className="w-full input px-2.5 py-1.5 font-mono text-xs text-ink"
                  />
                </label>
                <button
                  type="button"
                  className="btn-primary shrink-0 !px-3 !py-1.5 text-xs disabled:opacity-50"
                  disabled={urlBusy || !githubUrl.trim() || !root}
                  onClick={() => {
                    void installFromUrl(root, githubUrl.trim()).then((ok) => {
                      if (ok) setGithubUrl("");
                    });
                  }}
                >
                  {urlBusy ? (
                    <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Upload className="h-3.5 w-3.5" aria-hidden />
                  )}
                  <span className="ml-1">{t("plugins.install")}</span>
                </button>
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
