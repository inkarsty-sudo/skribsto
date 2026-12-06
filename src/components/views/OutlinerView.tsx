import { useMemo, useState } from "react";
import { useCodex } from "../../stores/codexStore";
import { useProject } from "../../stores/projectStore";
import { useUI } from "../../stores/uiStore";
import { useI18n } from "../../lib/i18n";
import type { DocumentNode } from "../../types";

type SortKey = "title" | "status" | "wordCount" | "targetWords" | "updatedAt";
type SortDir = 1 | -1;

const COLUMNS: { key: SortKey; labelKey: string; align?: "right" }[] = [
  { key: "title", labelKey: "outliner.colTitle" },
  { key: "status", labelKey: "outliner.colStatus" },
  { key: "wordCount", labelKey: "outliner.colWords", align: "right" },
  { key: "targetWords", labelKey: "outliner.colTarget", align: "right" },
  { key: "updatedAt", labelKey: "outliner.colUpdated" },
];

function valueOf(node: DocumentNode, key: SortKey): string | number {
  switch (key) {
    case "title":
      return node.title.toLowerCase();
    case "status":
      return node.status;
    case "wordCount":
      return node.wordCount;
    case "targetWords":
      return node.targetWords ?? -1;
    case "updatedAt":
      return node.updatedAt;
  }
}

/** Spreadsheet view of every scene, sortable by column. */
export function OutlinerView() {
  const { t } = useI18n();
  const current = useProject((s) => s.current)!;
  const select = useProject((s) => s.select);
  const setViewMode = useUI((s) => s.setViewMode);
  const entries = useCodex((s) => s.entries);
  const [sortKey, setSortKey] = useState<SortKey>("title");
  const [sortDir, setSortDir] = useState<SortDir>(1);

  const rows = useMemo(() => {
    const scenes = current.nodes.filter((n) => !n.deletedAt && n.docType === "scene");
    const sorted = [...scenes].sort((a, b) => {
      const left = valueOf(a, sortKey);
      const right = valueOf(b, sortKey);
      if (left < right) return -sortDir;
      if (left > right) return sortDir;
      return a.sortOrder - b.sortOrder;
    });
    return sorted;
  }, [current.nodes, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((dir) => (dir === 1 ? -1 : 1));
    } else {
      setSortKey(key);
      setSortDir(1);
    }
  };

  const nameOf = (id: string | null) =>
    id ? (entries?.find((entry) => entry.id === id)?.name ?? "—") : "—";

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-[var(--editor-bg)]">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-[var(--editor-bg)]">
            <tr className="border-b border-edge">
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  className={`px-4 py-2.5 text-left font-normal ${
                    column.align === "right" ? "text-right" : ""
                  }`}
                >
                  <button
                    type="button"
                    className="label-caps transition-colors hover:text-muted"
                    onClick={() => toggleSort(column.key)}
                  >
                    {t(column.labelKey)}
                    {sortKey === column.key ? (sortDir === 1 ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
              <th className="px-4 py-2.5 text-left">
                <span className="label-caps">POV</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 font-serif italic text-faint">
                  {t("outliner.empty")}
                </td>
              </tr>
            )}
            {rows.map((node) => (
              <tr
                key={node.id}
                className="cursor-pointer border-b border-edge/60 transition-colors hover:bg-layer"
                onClick={() => {
                  void select(node.id);
                  setViewMode("editor");
                }}
              >
                <td className="max-w-0 truncate px-4 py-2 font-serif">
                  {node.title}
                </td>
                <td className="px-4 py-2 text-xs text-muted">
                  {t(`status.${node.status}`)}
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs text-muted">
                  {node.wordCount.toLocaleString("en-US")}
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs text-faint">
                  {node.targetWords ? node.targetWords.toLocaleString("en-US") : "—"}
                </td>
                <td className="px-4 py-2 font-mono text-[11px] text-faint">
                  {node.updatedAt.slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-4 py-2 text-xs text-muted">{nameOf(node.povCharacterId)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
