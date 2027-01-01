import { buttonConfigSchema, emptyButtonConfig, type ButtonConfig } from "@nootion/shared";

/**
 * A button block's settings. `unreadable` means they are there but this app doesn't know their shape, usually
 * because a newer version wrote them: the label is kept, and nothing may be saved over them.
 */
export function readButtonConfig(value: unknown): { config: ButtonConfig; unreadable: boolean } {
  const parsed = buttonConfigSchema.safeParse(value ?? {});
  if (parsed.success) return { config: parsed.data, unreadable: false };
  const label = (value as { label?: unknown }).label;
  return { config: { ...emptyButtonConfig(), label: typeof label === "string" ? label : "" }, unreadable: true };
}

/**
 * Whether saving a button also approves its steps for its public link: only a link that runs with the saver's rights
 * and was still open, so that changes made by someone else, or by an agent, are never approved unseen.
 */
export function savingApproves(link: { paused: boolean; author: { id: string } | null } | null | undefined, userId: string | undefined): boolean {
  return !!link && !link.paused && !!userId && link.author?.id === userId;
}
