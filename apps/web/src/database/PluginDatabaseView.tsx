import { useQueryClient } from "@tanstack/react-query";
import { t, type DatabaseData, type DatabaseRow, type DatabaseViewInfo, type ViewConfig } from "@nootion/shared";
import { databaseView, usePlugins } from "../plugins/registry";

/** A view drawn by a plugin (the map), from the rows the view shows. Without the plugin, its settings are kept. */
export function PluginDatabaseView({ data, view, rows, editable, save }: {
  data: DatabaseData;
  view: DatabaseViewInfo;
  rows: DatabaseRow[];
  editable: boolean;
  save?: (patch: Partial<ViewConfig>) => void;
}) {
  const plugins = usePlugins();
  const qc = useQueryClient();
  const renderer = databaseView(view.type);
  if (plugins.isLoading) return null;
  if (!renderer?.accepts(data.properties))
    return <div className="rounded border border-dashed border-neutral-300 px-3 py-2 text-sm text-neutral-500 dark:border-neutral-700">🧩 {t("view.mapUnavailable")}</div>;
  return (
    <renderer.component
      key={view.id}
      databaseId={data.id}
      rowIds={rows.map((r) => r.id)}
      settings={{ mapRadius: view.config.mapRadius }}
      saveSettings={save && ((patch) => save(patch as Partial<ViewConfig>))}
      editable={editable}
      onRowsChanged={() => void qc.invalidateQueries({ queryKey: ["database"] })}
    />
  );
}
