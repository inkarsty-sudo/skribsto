/**
 * Inspector → Spelling tab: the switchboard for the checker plus the
 * current document's misspellings. Clicking a word opens the floating
 * suggestions popover (suggestions, ignore once, add to dictionary)
 * right there.
 */
import { Check } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { SPELL_LANGS } from "../../lib/spellcheck";
import { useProject } from "../../stores/projectStore";
import { useSpellStore } from "../../stores/spellStore";
import { SpellIssuesList } from "../editor/SpellIssuesList";

export function SpellTab() {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root ?? null);
  const selectedId = useProject((s) => s.selectedId);
  const enabled = useSpellStore((s) => s.enabled);
  const lang = useSpellStore((s) => s.lang);
  const status = useSpellStore((s) => s.status);
  const issues = useSpellStore((s) =>
    selectedId ? s.issuesByDoc[selectedId] : undefined,
  );
  const setEnabled = useSpellStore((s) => s.setEnabled);
  const setLanguage = useSpellStore((s) => s.setLanguage);

  return (
    <div className="space-y-4">
      <label className="flex cursor-pointer items-center gap-2 rounded border border-edge bg-layer-2 px-2.5 py-2 text-sm text-ink hover:bg-layer">
        <input
          type="checkbox"
          className="h-3.5 w-3.5"
          checked={enabled}
          onChange={(e) => root && void setEnabled(root, e.target.checked)}
        />
        <span className="min-w-0 flex-1 truncate">{t("spell.enable")}</span>
        {status === "downloading" && (
          <span className="shrink-0 text-[10px] text-faint">
            {t("spell.statusDownloading")}
          </span>
        )}
        {status === "error" && (
          <span className="shrink-0 text-[10px] text-danger">
            {t("spell.statusError")}
          </span>
        )}
      </label>

      {enabled && (
        <label className="block">
          <span className="label-caps">{t("spell.language")}</span>
          <select
            value={lang}
            onChange={(e) => root && void setLanguage(root, e.target.value)}
            className="mt-1 w-full input-underline py-1 text-sm text-ink"
          >
            {SPELL_LANGS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          {status === "ready" && (
            <span className="mt-1 flex items-center gap-1 text-[10px] text-faint">
              <Check className="h-3 w-3 text-accent" aria-hidden />
              {t("spell.statusReady")}
            </span>
          )}
        </label>
      )}

      {enabled && status === "ready" && (
        <div>
          <p className="label-caps mb-1">
            {t("spell.issues").replace("{n}", String(issues?.length ?? 0))}
          </p>
          {!selectedId ? (
            <p className="text-[11px] text-faint">{t("spell.noDocument")}</p>
          ) : (
            <SpellIssuesList
              issues={issues ?? []}
              docId={selectedId}
              maxRowsClass="max-h-72"
            />
          )}
          <p className="mt-2 text-[10px] leading-4 text-faint">
            {t("spell.tabHint")}
          </p>
        </div>
      )}
    </div>
  );
}
