import { errorMessage, type Message } from "../shared/messages.ts";
import type { Snapshot } from "../shared/models.ts";
import { requireSite, siteFor, titleUrl } from "../sites/index.ts";
import { send } from "../players/session.ts";
import { apply, makeSnapshot, read, type ApplyOptions } from "../sync/player.ts";
import { roomController } from "../sync/rooms.js";
import { readEvents, clearPauseWrites } from "../sync/events.ts";
import { createSettingsStore } from "./settings.ts";

const pending = new Set<number>();

const preferences = createSettingsStore();
const rooms = roomController({
  preferences,
  readEvents,
  async samplePresence(tabId: number) {
    try {
      const { state } = await read(tabId, null, undefined, null, { timeout: 0 });
      return {
        season: state.selection.season ?? "",
        episode: state.selection.episode ?? "",
        time: state.ready && Number.isFinite(state.time) ? Math.min(86400, Math.max(0, Math.floor(state.time))) : null,
        paused: state.ready ? Boolean(state.paused || state.buffering) : null,
      };
    } catch {
      return null;
    }
  },
  async capture(tabId: number) {
    if (pending.has(tabId)) throw new Error("Плеер выполняет другую команду.");
    const url = titleUrl((await chrome.tabs.get(tabId)).url);
    const { state, adapter } = await read(tabId, null, undefined, url);
    return { state: makeSnapshot(url, adapter, state), sampledAt: state.sampledAt };
  },
  async synchronize(
    tabId: number, state: Snapshot, toleranceMs: number,
    playback: NonNullable<ApplyOptions["playback"]>, active: NonNullable<ApplyOptions["active"]>,
  ) {
    if (pending.has(tabId)) throw new Error("Плеер выполняет другую команду.");
    pending.add(tabId);
    try {
      const currentUrl = titleUrl((await chrome.tabs.get(tabId)).url);
      return await apply(tabId, currentUrl, state, { toleranceMs, playback, active });
    } finally {
      pending.delete(tabId);
    }
  },
});

type PlayerMessage = Message<"player-options" | "apply" | "open" | "capture" | "seek" | "play" | "pause">;

async function handle({ tabId, command, player, value }: PlayerMessage) {
  const tab = await chrome.tabs.get(tabId);
  if (command === "player-options") return siteFor(tab.url)?.manualPlayers ?? [];
  const url = titleUrl(tab.url);
  if (command === "apply") return (await apply(tabId, url, value)).message;
  if (command === "open") {
    const site = requireSite(url);
    if (!site.manualPlayers.some(item => item.id === player)) {
      throw new Error(site.manualSelectionHint ?? "Неизвестный плеер.");
    }
    await site.locate(tabId, player, true);
    await read(tabId, player, undefined, url);
    return "Плеер выбран.";
  }
  const { adapter, state } = await read(tabId, null, undefined, url);
  if (command === "capture") {
    const snapshot = makeSnapshot(url, adapter, state);
    await chrome.storage.session.set({ snapshot });
    return snapshot;
  }
  if (command === "seek") {
    if (!state.ready || !Number.isFinite(value) || value < 0 || value > state.duration) {
      throw new Error("Запустите видео и укажите таймкод в пределах его длительности.");
    }
    await send(adapter, command, value);
  } else if (command === "play" || command === "pause") {
    await send(adapter, command);
  } else {
    throw new Error("Неизвестная команда.");
  }
  setTimeout(() => rooms.observe(tabId, {
    player: adapter.player, user: true,
    paused: command === "pause" ? true : command === "play" ? false : undefined,
  }), 0);
  return "Команда передана плееру.";
}

chrome.runtime.onMessage.addListener((message: Message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
  if (message.command === "settings-get" || message.command === "settings-save") {
    const operation = message.command === "settings-get" ? preferences.get() :
      preferences.save(message.value.field, message.value.value);
    operation.then(result => reply({ result }), error => reply({ error: errorMessage(error) }));
    return true;
  }
  if (message.command === "room-create" || message.command === "room-join" ||
      message.command === "room-info" || message.command === "room-leave") {
    (async () => {
      if (message.command === "room-create" || message.command === "room-join") {
        titleUrl((await chrome.tabs.get(message.tabId)).url);
      }
      const result = await rooms.command(message);
      if (message.command !== "room-info") clearPauseWrites(message.tabId);
      return result;
    })().then(result => reply({ result }), error => reply({ error: errorMessage(error) }));
    return true;
  }
  if (message.command === "player-options") {
    handle(message).then(result => reply({ result }), error => reply({ error: errorMessage(error) }));
    return true;
  }
  if (pending.has(message.tabId)) {
    reply({ error: "Предыдущая команда ещё выполняется." });
    return false;
  }
  pending.add(message.tabId);
  handle(message).then(result => reply({ result }), error => reply({ error: errorMessage(error) }))
    .finally(() => pending.delete(message.tabId));
  return true;
});
