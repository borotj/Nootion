import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { atLeast, automationInput, buttonStepSchema, PAGE_TRIGGERS, t } from "@nootion/shared";
import { automations, pages } from "../db/schema.js";
import { HttpError, notFound, parseBody, requireUser } from "../http.js";
import { getPageRole, requirePageRole } from "../permissions.js";
import { listProperties } from "../databases.js";
import { SHOWN_RUNS, toAutomation } from "../automations.js";

/** A database's automations (or a page's: pages added under it), set up by the people who may edit it. */
export const automationRoutes: FastifyPluginAsync = async (app) => {
  const { db } = app;

  function requireDatabase(userId: string, databaseId: string) {
    const { page } = requirePageRole(db, userId, databaseId, "editor");
    if (page.kind !== "database") throw notFound();
    return page;
  }

  /** A page that isn't a database (nor a row): its automations watch the pages added under it. */
  function requirePage(userId: string, pageId: string) {
    const { page } = requirePageRole(db, userId, pageId, "editor");
    if (page.kind !== "page") throw notFound();
    return page;
  }

  /** Where an automation is set: a database or a page. */
  function requireTarget(userId: string, id: string) {
    const { page } = requirePageRole(db, userId, id, "editor");
    if (page.kind !== "database" && page.kind !== "page") throw notFound();
    return page;
  }

  /** The trigger's column must exist, with the right type; a page only has "a page is added". */
  function checkTrigger(targetId: string, input: ReturnType<typeof automationInput.parse>) {
    const isPage = db.select({ kind: pages.kind }).from(pages).where(eq(pages.id, targetId)).get()?.kind === "page";
    if (isPage !== PAGE_TRIGGERS.includes(input.trigger.type)) throw new HttpError(400, "bad_trigger", t("automation.badTrigger"));
    if (input.trigger.type === "page_added") {
      // No row to change: the steps act on the page added.
      if (input.steps.some((s) => s.type === "update_row")) throw new HttpError(400, "bad_step", t("automation.pageNoRow"));
      return;
    }
    const databaseId = targetId;
    if (input.trigger.type === "row_added") return;
    if (input.trigger.type === "schedule") {
      const trigger = input.trigger;
      if (trigger.frequency === "weekly" && !trigger.weekdays.length) throw new HttpError(400, "no_weekday", t("recurrence.noWeekday"));
      try {
        new Intl.DateTimeFormat("en", { timeZone: trigger.timeZone });
      } catch {
        throw new HttpError(400, "bad_time_zone", t("recurrence.badTimeZone"));
      }
      if (trigger.endDate && trigger.endDate < trigger.startDate) throw new HttpError(400, "bad_trigger", t("automation.badEndDate"));
      // No row to change: as in Notion, a schedule adds rows, creates pages or calls webhooks.
      if (input.steps.some((s) => s.type === "update_row")) throw new HttpError(400, "bad_step", t("automation.scheduleNoRow"));
      return;
    }
    const prop = listProperties(db, databaseId).find((p) => p.id === (input.trigger as { propertyId: string }).propertyId);
    if (!prop || (input.trigger.type === "date_reached" && prop.type !== "date")) throw new HttpError(400, "bad_trigger", t("automation.badTrigger"));
  }

  /**
   * An automation runs later as whoever saved it. Saved with an API token, it stays within the token's spaces then
   * too (see `spaces`), its steps may only name databases, pages and templates the token reaches, and it gains no
   * webhook: one a person set up is kept as long as it is written back unchanged.
   */
  function checkTargets(req: FastifyRequest, userId: string, input: ReturnType<typeof automationInput.parse>, existing: unknown[] = []) {
    if (!req.tokenScope) return;
    for (const step of input.steps) {
      if (step.type === "webhook" && !existing.some((e) => isDeepStrictEqual(e, step)))
        throw new HttpError(403, "automation_out_of_scope", "An automation saved with an API token can't add or change a webhook.");
      const targets = step.type === "add_row" ? [step.databaseId] : step.type === "create_page" ? [step.parentId, step.templateId] : [];
      for (const id of targets) if (id && !getPageRole(db, userId, id)) throw notFound();
    }
  }

  // Readers may list a database's (an agent with a read-only token reads the runs); only editors see a webhook's address and body.
  app.get<{ Params: { id: string }; Querystring: { runs?: string } }>("/databases/:id/automations", async (req) => {
    const user = requireUser(req);
    const { page: database } = requirePageRole(db, user.id, req.params.id, "viewer");
    if (database.kind !== "database") throw notFound();
    const editor = atLeast(getPageRole(db, user.id, database.id), "editor");
    // The latest runs of each: 5 by default, up to the 20 kept.
    const runs = Number.isInteger(Number(req.query.runs)) && Number(req.query.runs) > 0 ? Number(req.query.runs) : SHOWN_RUNS;
    const list = db.select().from(automations).where(eq(automations.databaseId, database.id)).orderBy(asc(automations.createdAt)).all();
    return {
      automations: list.map((a) => {
        const automation = toAutomation(db, a, runs);
        return editor ? automation : { ...automation, steps: automation.steps.map((s) => (s.type === "webhook" ? { type: "webhook" as const, url: "" } : s)) };
      }),
    };
  });

  app.get<{ Params: { id: string } }>("/pages/:id/automations", async (req) => {
    const user = requireUser(req);
    const page = requirePage(user.id, req.params.id);
    const list = db.select().from(automations).where(eq(automations.databaseId, page.id)).orderBy(asc(automations.createdAt)).all();
    return { automations: list.map((a) => toAutomation(db, a)) };
  });

  app.post<{ Params: { id: string } }>("/databases/:id/automations", async (req) => create(req, requireDatabase(requireUser(req).id, req.params.id).id));
  app.post<{ Params: { id: string } }>("/pages/:id/automations", async (req) => create(req, requirePage(requireUser(req).id, req.params.id).id));

  async function create(req: FastifyRequest, targetId: string) {
    const user = requireUser(req);
    const input = parseBody(automationInput, req.body);
    checkTrigger(targetId, input);
    checkTargets(req, user.id, input);
    const row = db
      .insert(automations)
      .values({
        id: randomUUID(),
        databaseId: targetId,
        name: input.name,
        enabled: input.enabled,
        trigger: input.trigger,
        steps: input.steps,
        createdBy: user.id,
        spaces: req.tokenScope?.workspaceIds ?? null,
      })
      .returning()
      .get();
    return { automation: toAutomation(db, row) };
  }

  function own(userId: string, id: string) {
    const row = db.select().from(automations).where(eq(automations.id, id)).get();
    if (!row) throw notFound();
    requireTarget(userId, row.databaseId);
    return row;
  }

  // Whoever changes an automation becomes the one it runs as.
  app.put<{ Params: { id: string } }>("/automations/:id", async (req) => {
    const user = requireUser(req);
    const current = own(user.id, req.params.id);
    const input = parseBody(automationInput, req.body);
    checkTrigger(current.databaseId, input);
    checkTargets(req, user.id, input, z.array(buttonStepSchema).parse(current.steps));
    const row = db
      .update(automations)
      .set({ name: input.name, enabled: input.enabled, trigger: input.trigger, steps: input.steps, createdBy: user.id, spaces: req.tokenScope?.workspaceIds ?? null })
      .where(eq(automations.id, current.id))
      .returning()
      .get();
    return { automation: toAutomation(db, row!) };
  });

  // Pausing doesn't change who it runs as.
  app.post<{ Params: { id: string } }>("/automations/:id/enabled", async (req) => {
    const user = requireUser(req);
    const current = own(user.id, req.params.id);
    const { enabled } = parseBody(automationInput.pick({ enabled: true }).required(), req.body);
    const row = db.update(automations).set({ enabled }).where(eq(automations.id, current.id)).returning().get();
    return { automation: toAutomation(db, row!) };
  });

  app.delete<{ Params: { id: string } }>("/automations/:id", async (req) => {
    const user = requireUser(req);
    const current = own(user.id, req.params.id);
    db.delete(automations).where(eq(automations.id, current.id)).run();
    return { ok: true };
  });
};
