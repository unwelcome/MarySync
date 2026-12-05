import type { Selection } from "../shared/models.ts";
import { inject } from "./browser.ts";
import { videoHubMedia } from "./native.js";
import type { PlayerSession, PlayerState } from "./types.ts";

interface Commands {
  seek: number;
  rate: number;
  season: string;
  episode: string;
  voice: string;
  checkSource: Selection;
  translationSource: Selection;
}

export type DriverCommand = keyof Commands | "read" | "play" | "pause";
export type DriverValue = Commands[keyof Commands] | null;
export type DriverResult = Partial<PlayerState> & { error?: string; ok?: boolean };

async function invoke(session: PlayerSession, command: DriverCommand, value: DriverValue) {
  const result = session.target && await inject(session.target, session.func, [command, value], session.world);
  if (result?.error) throw new Error(result.error);
  return result;
}

export function send(session: PlayerSession, command: "play" | "pause"): Promise<void>;
export function send<K extends keyof Commands>(session: PlayerSession, command: K, value: Commands[K]): Promise<void>;
export async function send(session: PlayerSession, command: Exclude<DriverCommand, "read">, value: DriverValue = null) {
  if (command === "rate" && session.engine === "videohub") {
    if (!session.mediaTarget || !(await inject(session.mediaTarget, videoHubMedia, [command, value]))) {
      throw new Error("VideoHub пока не может применить выбранную скорость.");
    }
    return;
  }
  const result = await invoke(session, command, value);
  if (session.selection && !result) throw new Error("Запустите видео в плеере YummyAnime и повторите действие.");
}

export async function readPlayer(session: PlayerSession): Promise<PlayerState | null> {
  const result = await invoke(session, "read", null);
  const selection = session.selection ?? result?.selection;
  if (!selection || (!session.selection && !result)) return null;

  const state: PlayerState = {
    time: 0, duration: 0, paused: true, ready: false, ...result,
    selection,
    fallbackVoice: session.selection ? null : result?.fallbackVoice,
  };
  if (state.ready && session.mediaTarget) {
    const media = await inject(session.mediaTarget, videoHubMedia, ["read", null]);
    if (media) {
      state.rate = media.rate;
      state.paused = media.paused;
      state.buffering = media.buffering;
      state.mediaTime = media.time;
      state.mediaDuration = media.duration;
      // The embedded frame can use a different timeline from the title.
      if (Number.isFinite(media.time) && Math.abs(media.duration - state.duration) <= 1) {
        state.time = media.time;
        state.sampledAt = media.sampledAt;
      }
    }
  }
  return state;
}
