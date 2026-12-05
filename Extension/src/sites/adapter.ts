import type { Selection } from "../shared/models.ts";
import type { Frame } from "../players/browser.ts";
import type { PlayerState, PlayerSession } from "../players/types.ts";

export interface Reading {
  state: PlayerState;
  adapter: PlayerSession;
}

export interface SourceContext {
  tabId: number;
  player: string;
  selection: Selection;
  checkActive: () => void;
  read: (player: string | null, accept?: (state: PlayerState, session: PlayerSession) => boolean, error?: string) => Promise<Reading>;
}

export interface SiteAdapter {
  name: string;
  matches: (url: URL) => boolean;
  matchesEventPage: (url: string) => boolean;
  players: readonly string[];
  manualPlayers: readonly { id: string; label: string }[];
  locate: (tabId: number, player: string | null, activate?: boolean) => Promise<PlayerSession | null>;
  eventPlayer: (frame: Frame) => string | undefined;
  applySource: (context: SourceContext) => Promise<Reading>;
  manualSelectionHint?: string;
}

export const selectionKeys = ["season", "episode", "voice"] as const;
export const selectionLabels = { season: "сезон", episode: "серия", voice: "перевод" };

export function sourceMatches(state: PlayerState, selection: Selection) {
  return !state.fallbackVoice && selectionKeys.every(key => state.selection[key] === selection[key]);
}
