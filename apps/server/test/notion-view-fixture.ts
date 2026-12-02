/** Synthetic saved views shared by conversion and later HTTP import fixtures. */
export const viewFixture = {
  properties: [
    { id: "title", name: "Name", type: "title" },
    { id: "score", name: "Score", type: "number" },
    { id: "status", name: "Status", type: "status", options: [{ id: "todo", name: "Todo" }, { id: "done", name: "Done" }], groups: [{ name: "To-do" }, { name: "Complete" }] },
    { id: "date", name: "Due", type: "date" },
    { id: "files", name: "Images", type: "files" },
  ],
  views: [
    {
      object: "view", id: "10000000-0000-4000-8000-000000000001",
      parent: { type: "database_id", database_id: "20000000-0000-4000-8000-000000000001" },
      data_source_id: "30000000-0000-4000-8000-000000000001",
      name: "Scored tasks", type: "table",
      filter: { and: [{ property: "score", number: { greater_than: 2 } }, { property: "Status", status: { equals: "Todo" } }] },
      sorts: [{ property: "score", direction: "descending" }],
      configuration: { type: "table", properties: [
        { property_id: "title", visible: true, width: 260 },
        { property_id: "score", visible: true, width: 110 },
        { property_id: "status", visible: false },
      ] },
    },
    {
      object: "view", id: "10000000-0000-4000-8000-000000000002",
      parent: { type: "database_id", database_id: "20000000-0000-4000-8000-000000000002" },
      data_source_id: "30000000-0000-4000-8000-000000000001",
      name: "Mixed conditions", type: "gallery",
      filter: { and: [{ property: "score", number: { greater_than: 2 } }, { or: [
        { property: "Status", status: { equals: "Todo" } },
        { property: "Score", number: { is_empty: true } },
      ] }] },
      sorts: [{ property: "score", direction: "ascending" }, { property: "Missing", direction: "descending" }],
      configuration: { type: "gallery", properties: [
        { property_id: "title", visible: true }, { property_id: "score", visible: false },
      ], cover: { type: "property", property_id: "files" }, cover_size: "large" },
    },
    {
      object: "view", id: "10000000-0000-4000-8000-000000000003",
      parent: { type: "database_id", database_id: "20000000-0000-4000-8000-000000000002" },
      data_source_id: "30000000-0000-4000-8000-000000000001",
      name: "Schedule", type: "calendar", filter: null, sorts: null,
      configuration: { type: "calendar", date_property_id: "date", view_range: "week", properties: [
        { property_id: "title", visible: true }, { property_id: "score", visible: false },
      ] },
    },
  ],
} as const;
