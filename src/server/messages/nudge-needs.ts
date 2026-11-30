import type {MainSize} from "../lists/validation";

/** What an organizer's nudge asks for: an empty list, and any main sizes still missing. Never the size values. */
export type NudgeNeeds = {list: boolean; sizes: MainSize[]};

export type NudgeTemplate = "list-nudge" | "sizes-nudge" | "list-sizes-nudge";

export function needsNudge(needs: NudgeNeeds | undefined): needs is NudgeNeeds {
  return Boolean(needs && (needs.list || needs.sizes.length > 0));
}

/** The notice says what is missing: things for the list, sizes, or both. Organizer nudges and giver visits share it. */
export function nudgeTemplate(needs: NudgeNeeds): NudgeTemplate {
  if (needs.list) return needs.sizes.length > 0 ? "list-sizes-nudge" : "list-nudge";
  return "sizes-nudge";
}
