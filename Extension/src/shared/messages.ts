import type { Snapshot } from "./models.ts";

export type Mode = "host" | "shared";
export type Theme = "light" | "dark";
export type Settings = { nickname: string; server: string; theme: Theme };
export type Setting = keyof Settings;
export type Participant = {
  id: string;
  role: "host" | "guest";
  nickname: string;
  presence: { season: string; episode: string; time: number | null; paused: boolean | null };
};
export type RoomInfo = {
  role?: "host" | "guest";
  mode?: Mode;
  status: "connecting" | "reconnecting" | "connected" | "failed";
  issue?: string | null;
  toleranceMs?: number;
  personalPaused: boolean;
  buffering: boolean;
  participants?: Participant[] | null;
  participantId?: string;
  invitation: string | null;
};
export type Commands = {
  "settings-get": [null, Settings];
  "settings-save": [{ field: Setting; value: string }, string];
  "room-info": [null, RoomInfo | null];
  "room-create": [{ toleranceMs: number; mode: Mode }, null];
  "room-join": [string, null];
  "room-leave": [null, null];
  "player-options": [null, readonly { id: string; label: string }[]];
  capture: [null, Snapshot];
  apply: [object, string];
  open: [null, string];
  play: [null, string];
  pause: [null, string];
  seek: [number, string];
};

export type Message<K extends keyof Commands = keyof Commands> = {
  [Command in K]: { tabId: number; command: Command; value: Commands[Command][0]; player: string | null };
}[K];

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
