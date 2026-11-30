import { z } from "zod";
import { placement } from "./linked-view-contract.js";

export const columnGroupCreate = z.object({
  blockId: z.uuid().describe("New native group UUID."),
  columnIds: z.array(z.uuid()).min(2).max(3).describe("Two or three distinct new native column UUIDs."),
  expectedRevision: z.string().min(1).max(64).describe("Fresh page revision from list_dashboard_layout."),
  widths: z.array(z.number().positive().max(1)).min(2).max(3).optional().describe("Positive fractions, same count as columnIds, summing to one at four-decimal precision; omit for equal native widths."),
  placement: placement.omit({ parentColumnId: true }).optional(),
}).strict();
