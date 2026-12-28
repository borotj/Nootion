import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { type DatabaseData, type DatabaseRow, type DatabaseViewInfo } from "@nootion/shared";
import { GalleryView } from "../src/database/MoreViews";
import { RowSliceContext } from "../src/database/progressive";

// The cards' editor, peek and table modules need a DOM; the grid and its paging do not.
vi.hoisted(() => vi.stubGlobal("document", { querySelector: () => null, documentElement: {} }));
vi.mock("../src/database/Cell", () => ({ Cell: () => null }));
vi.mock("../src/database/DatabaseTable", () => ({ orderedColumns: () => [] }));
vi.mock("../src/database/RowBodies", () => ({ RowBody: () => null, hasBody: () => false, useRowBodies: () => () => undefined }));
vi.mock("../src/components/RowPeek", () => ({ useOpenRow: () => () => {} }));
vi.mock("../src/components/PageCover", () => ({ CoverFill: () => null }));
vi.mock("../src/lib/session", () => ({ useSession: () => ({ loading: true }) }));
vi.mock("../src/lib/api", () => ({ useOnline: () => false, useConnectivityGeneration: () => 0 }));
vi.mock("../src/database/hooks", () => ({ galleryRefreshOf: () => 0, isNativeDatabaseSnapshot: () => false }));
vi.mock("../src/lib/print", () => ({ usePrinting: () => false }));

const view = { id: "v", name: "Gallery", type: "gallery", position: 0, config: { rowLimit: 5, showPreview: false } } as unknown as DatabaseViewInfo;
const rows = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, title: `Item ${i}`, values: {}, cover: null }) as unknown as DatabaseRow);
const data = { id: "d", title: "Synthetic", properties: [], rows, related: {}, rollupTargets: {}, people: {} } as unknown as DatabaseData;

const gallery = (total: number) =>
  renderToStaticMarkup(
    h(QueryClientProvider, { client: new QueryClient() },
      h(MemoryRouter, null,
        h(RowSliceContext.Provider, { value: { total, grouped: false, request: () => {} } },
          h(GalleryView, { data, view, rows, ctx: {} as never, rowHref: () => "/", editable: false })))),
  );

it("offers the rows the server has not sent yet in a limited gallery", () => {
  const html = gallery(17);
  expect(html).toContain("data-show-more");
  expect(html).toContain("data-row-paging");
});

it("shows no paging when every row of the view is on screen", () => {
  expect(gallery(5)).not.toContain("data-row-paging");
});
