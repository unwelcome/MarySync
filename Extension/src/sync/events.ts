import type { PlayerEvent } from "../shared/models.ts";
import { eventSiteFor } from "../sites/index.ts";
import { isPauseWriteEcho } from "./playback.ts";

const pauseWrites = new Map<number, { player: string; paused?: boolean; at: number; until: number }[]>();
chrome.tabs.onRemoved.addListener(tabId => pauseWrites.delete(tabId));

export function clearPauseWrites(tabId: number) {
  pauseWrites.delete(tabId);
}

export function markPauseWrite(tabId: number, player: string, paused?: boolean) {
  const at = performance.timeOrigin + performance.now();
  const writes = (pauseWrites.get(tabId) ?? []).filter(write => write.until >= at - 1500);
  writes.push({ player, paused, at, until: at + 2000 });
  pauseWrites.set(tabId, writes);
}

async function drainPlayerEvents(tabId: number, joinedAt: number) {
  const frames = (await chrome.webNavigation.getAllFrames({ tabId })) ?? [];
  const page = frames.find(frame => frame.frameId === 0)?.url;
  const site = eventSiteFor(page);
  if (!site) return [];
  const players = new Map<string, string>();
  for (const frame of frames) {
    if (frame.documentLifecycle !== "active" || !frame.url) continue;
    const player = site.eventPlayer(frame);
    if (player) players.set(frame.documentId, player);
  }
  if (!players.size) return [];
  const batch = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [...players.keys()] },
    func: () => (globalThis as typeof globalThis & { marySyncPlayerEvents?: Omit<PlayerEvent, "player">[] })
      .marySyncPlayerEvents?.splice(0) ?? [],
  });
  const freshSince = Math.max(joinedAt, Date.now() - 1500);
  return batch.flatMap(frame => {
    const player = players.get(frame.documentId ?? "");
    if (!player) return [];
    return ((frame.result ?? []) as Omit<PlayerEvent, "player">[])
      .flatMap(event => event.at !== undefined && event.at >= freshSince ? [{ ...event, at: event.at, player }] : []);
  }).sort((a, b) => a.at - b.at);
}

export async function readEvents(tabId: number, joinedAt: number) {
  const events = await drainPlayerEvents(tabId, joinedAt);
  const writes = pauseWrites.get(tabId) ?? [];
  return events.map(event => isPauseWriteEcho(event, writes) ? { ...event, paused: undefined } : event);
}
