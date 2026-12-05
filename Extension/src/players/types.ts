import type { Selection } from "../shared/models.ts";
import type { Target } from "./browser.ts";
import type { DriverCommand, DriverValue, DriverResult } from "./session.ts";

export interface PlayerState {
  selection: Selection;
  time: number;
  duration: number;
  ready: boolean;
  rate?: number | null;
  buffering?: boolean;
  sampledAt?: number;
  mediaTime?: number;
  mediaDuration?: number;
  paused: boolean;
  fallbackVoice?: string | null;
  canSelectTranslation?: boolean;
}

export interface PlayerSession {
  player: string;
  engine: "videohub" | "kodik" | "native";
  func: (command: DriverCommand, value: DriverValue) => Promise<DriverResult | null>;
  world: "MAIN" | "ISOLATED";
  target: Target | null;
  mediaTarget?: Target | null;
  selection?: Selection;
  frameOpen?: boolean;
  oldDesign?: boolean;
}

