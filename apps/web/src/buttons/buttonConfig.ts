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
