import { z } from "zod";
import { placement } from "./linked-view-contract.js";

/** The distances the map block offers for its nearest places, in kilometres; 0 is anywhere. */
const radius = z.union([z.literal(0), z.literal(5), z.literal(20), z.literal(50), z.literal(100), z.literal(300)])
  .describe("Distance of the nearest places list, in km: 5, 20, 50 (default), 100, 300, or 0 for anywhere.");
const databaseId = z.string().min(1).max(100).describe("A database you can read that has coordinates: a Place column, Latitude and Longitude numbers, or a text column such as Coordinates or GPS.");

export const mapBlockCreate = z.object({
  blockId: z.string().uuid().describe("A fresh UUID; reuse it only to retry the same call."),
  databaseId,
  radius: radius.optional(),
  placement: placement.optional().describe("Where to put the block; omit to append."),
}).strict();

export const mapBlockUpdate = z.object({
  blockId: z.string().uuid().describe("The block's ID from read_page (mapBlocks), or a fresh UUID with path for a block that has none."),
  expectedRevision: z.string().min(1).max(64).describe("contentRevision from read_page."),
  path: z.array(z.number().int().min(0)).min(1).max(50).optional().describe("Only for a block whose blockId is null: its path from read_page."),
  databaseId: databaseId.optional(),
  radius: radius.optional(),
}).strict();
