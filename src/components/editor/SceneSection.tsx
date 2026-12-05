import { useEffect, useState } from "react";
import { getDocument } from "../../lib/tauri";
import { useProject } from "../../stores/projectStore";
import { useI18n } from "../../lib/i18n";
import { ManuscriptEditor } from "./ManuscriptEditor";

interface Props {
  id: string;
  /** Hide the small header when a view already labels the scene. */
  showHeader?: boolean;
  scrollRef: React.RefObject<HTMLDivElement>;
}

/**
 * One scene's live editor, reused by the continuous (scrivenings) and
 * split views. Each instance autosaves its own document independently.
 */
export function SceneSection({ id, showHeader = true, scrollRef }: Props) {
  const { t } = useI18n();
  const root = useProject((s) => s.current?.root ?? "");
  const node = useProject((s) =>
    (s.current?.nodes ?? []).find((n) => n.id === id) ?? null,
  );
  const [body, setBody] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setBody(null);
    getDocument(root, id)
      .then((content) => {
        if (alive) setBody(content.body);
      })
      .catch(() => {
        if (alive) setBody("");
      });
    return () => {
      alive = false;
    };
  }, [root, id]);

  if (!node) return null;

  return (
    <section>
      {showHeader && (
        <p className="mb-4 flex items-baseline gap-3 text-xs">
          <span className="shrink-0 font-medium text-muted">{node.title}</span>
          <span
            className="min-w-0 flex-1 truncate font-mono text-[10px] text-faint"
            title={node.filePath}
          >
            {node.filePath}
          </span>
          <span className="shrink-0 font-mono text-faint">
            {t("scene.words").replace("{n}", node.wordCount.toLocaleString("en-US"))}
          </span>
        </p>
      )}
      {body === null ? (
        <p className="text-sm text-faint">{t("scene.reading")}</p>
      ) : (
        <ManuscriptEditor key={node.id} documentId={node.id} body={body} scrollParent={scrollRef} />
      )}
    </section>
  );
}
