import { z } from "zod";
import { OPTION_COLORS } from "@nootion/shared";

const path = z.array(z.number().int().min(0)).min(1).max(50);
const revision = z.string().min(1).max(64).describe("Current page revision, from list_page_blocks or read_page.");

/** Where blocks go: exactly one of before a block, after a block, or at the end of a container ([] for the page). */
const position = z
  .object({
    beforePath: path.optional(),
    afterPath: path.optional(),
    parentPath: z.array(z.number().int().min(0)).max(50).optional().describe("Append inside this container: [] for the page, or a column, quote, callout, toggle body or column group."),
  })
  .strict()
  .refine((v) => [v.beforePath, v.afterPath, v.parentPath].filter((x) => x !== undefined).length === 1, { message: "Give exactly one of beforePath, afterPath or parentPath." });

const newBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pageLink"), pageId: z.string().min(1).max(100) }).strict(),
  z.object({ type: z.literal("attachment"), attachmentId: z.string().uuid() }).strict(),
  z.object({ type: z.literal("tableOfContents") }).strict(),
  z.object({ type: z.literal("column") }).strict(),
]);

export const blockInsert = z
  .object({
    expectedRevision: revision,
    position,
    markdown: z.string().min(1).max(500_000).optional().describe("Markdown of the blocks to insert."),
    block: newBlock.optional().describe("Or one block Markdown cannot write: a link to a page, a file already attached to this page, a table of contents, or an empty column (inside a column group)."),
  })
  .strict()
  .refine((v) => (v.markdown === undefined) !== (v.block === undefined), { message: "Give exactly one of markdown or block." });

export const blockUpdate = z
  .object({
    expectedRevision: revision,
    path,
    markdown: z.string().max(500_000).optional().describe("New Markdown of this block."),
    color: z.enum([...OPTION_COLORS, ...OPTION_COLORS.map((c) => `${c}-bg`)] as [string, ...string[]]).nullable().optional().describe("Text color (red) or background (red-bg) of the block; null removes it."),
    confirmLoss: z.boolean().optional().describe("Accept losing what Markdown cannot write back. Default false."),
  })
  .strict()
  .refine((v) => v.markdown !== undefined || v.color !== undefined, { message: "Give markdown, color or both." });

export const blockMove = z
  .object({
    expectedRevision: revision,
    path: path.describe("First block to move."),
    count: z.number().int().min(1).max(200).optional().describe("Number of adjacent blocks, 1 by default."),
    position,
    copy: z.boolean().optional().describe("Duplicate instead of moving."),
    targetPageId: z.string().min(1).max(100).optional().describe("Another page to move or copy to; position is then in that page."),
    targetExpectedRevision: z.string().min(1).max(64).optional().describe("Revision of the target page, required with targetPageId."),
  })
  .strict();
