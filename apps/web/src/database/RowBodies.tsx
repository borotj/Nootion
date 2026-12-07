import { createContext, useContext } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { EditorContent, useEditor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import { BODY_PREVIEW_BATCH, t, type ClientPluginInfo, type DatabaseRow, type DatabaseViewInfo, type RowBodyPreview } from "@nootion/shared";
import { api, useOnline } from "../lib/api";
import { baseExtensions } from "../editor/extensions";
import { usePlugins } from "../plugins/registry";

/** Inside a row body shown by a view: views found there show no bodies of their own (no endless nesting). */
const InsideRowBody = createContext(false);

/**
 * The bodies of the shown rows, read live from their pages, in batches. `undefined`: not loaded (yet);
 * `null`: not shown here (unreadable row, public page, offline).
 */
export function useRowBodies(databaseId: string, view: DatabaseViewInfo, rows: DatabaseRow[], enabled: boolean) {
  const nested = useContext(InsideRowBody);
  const online = useOnline();
  const on = enabled && online && !nested;
  const batches: DatabaseRow[][] = [];
  if (on) for (let i = 0; i < rows.length; i += BODY_PREVIEW_BATCH) batches.push(rows.slice(i, i + BODY_PREVIEW_BATCH));
  const results = useQueries({
    queries: batches.map((batch) => ({
      // A row edited since gets its body again: its last edit time is part of the key.
      queryKey: ["row-bodies", databaseId, view.id, view.config.bodyPreview, view.config.bodyPreviewBlocks ?? null, batch.map((r) => `${r.id}@${r.updatedAt}`)],
      queryFn: () =>
        api<{ rows: Record<string, RowBodyPreview> }>(
          `/databases/${encodeURIComponent(databaseId)}/views/${encodeURIComponent(view.id)}/bodies?rows=${batch.map((r) => encodeURIComponent(r.id)).join(",")}`,
        ),
      staleTime: 30_000,
    })),
  });
  return (id: string): RowBodyPreview | undefined => {
    if (!on) return null;
    for (const r of results) if (r.data && id in r.data.rows) return r.data.rows[id];
    return results.some((r) => r.isError) ? null : undefined;
  };
}

/** A row's body, read-only, as the page shows it (headings, marks, links, mentions, images). */
export function RowBody({ body, excerpt = false, className = "" }: { body: RowBodyPreview | undefined; excerpt?: boolean; className?: string }) {
  if (body === undefined)
    return (
      <div className={`text-neutral-400 ${className}`} data-row-body-loading>
        {t("common.loading")}
      </div>
    );
  if (!body || !body.content.content?.some(hasText)) return null;
  return <Body content={body.content as JSONContent} excerpt={excerpt} className={className} />;
}

const hasText = (node: unknown): boolean => {
  const n = node as { type?: string; text?: string; content?: unknown[] };
  return (n.type === "text" && !!n.text?.trim()) || (n.type !== "paragraph" && n.type !== "text") || !!n.content?.some(hasText);
};

function Body({ content, excerpt, className }: { content: JSONContent; excerpt: boolean; className: string }) {
  const plugins = usePlugins();
  if (!plugins.data && !plugins.isError) return null;
  return <BodyEditor content={content} excerpt={excerpt} className={className} plugins={plugins.data ?? []} />;
}

function BodyEditor({ content, excerpt, className, plugins }: { content: JSONContent; excerpt: boolean; className: string; plugins: ClientPluginInfo[] }) {
  const navigate = useNavigate();
  const editor = useEditor(
    {
      editable: false,
      content,
      extensions: baseExtensions({ collaborative: false, plugins, navigate }),
      editorProps: { attributes: { class: `nootion-content row-body${excerpt ? " row-body-excerpt" : ""}` } },
    },
    [content, plugins, excerpt],
  );
  return (
    <InsideRowBody.Provider value>
      <div className={className} data-row-body={excerpt ? "excerpt" : "full"}>
        <EditorContent editor={editor} />
      </div>
    </InsideRowBody.Provider>
  );
}
