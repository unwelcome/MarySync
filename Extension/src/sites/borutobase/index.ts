import { activeFrames, documentTarget, inject, isVideoHubFrame } from "../../players/browser.ts";
import { kodik } from "../../players/kodik.js";
import { videoHub } from "../../players/videohub.js";
import { send } from "../../players/session.ts";
import { selectionKeys, selectionLabels, sourceMatches, type Reading, type SiteAdapter, type SourceContext } from "../adapter.ts";
import { borutoPage } from "./page.js";

const origin = "https://borutobase.ru";

async function applySource({ player, selection, checkActive, read }: SourceContext) {
  let current = await read(player);
  if (sourceMatches(current.state, selection)) return current;

  async function select(sample: Reading, key: keyof typeof selection, value: string | null) {
    if (value === sample.state.selection[key]) return sample;
    const label = selectionLabels[key];
    if (value === null) throw new Error(`Снимок и плеер расходятся по полю «${label}».`);
    const previous = sample.adapter.target?.documentIds?.[0];
    checkActive();
    await send(sample.adapter, key, value);
    return read(player, (state, next) => state.selection[key] === value &&
      (player !== "kodik" || previous !== next.target?.documentIds?.[0]),
    `Плеер не подтвердил выбор: ${label} «${value}».`);
  }

  if (player === "videohub") {
    checkActive();
    await send(current.adapter, "checkSource", selection);
    for (const key of selectionKeys) current = await select(current, key, selection[key]);
    return current;
  }

  current = await select(current, "season", selection.season);
  if (sourceMatches(current.state, selection)) return current;
  if (selection.voice === null ||
      (!current.state.canSelectTranslation && current.state.selection.voice === selection.voice)) {
    return select(current, "episode", selection.episode);
  }
  checkActive();
  const previous = current.adapter.target?.documentIds?.[0];
  await send(current.adapter, "translationSource", selection);
  current = await read(player, (_, session) => session.target?.documentIds?.[0] !== previous,
    `Kodik не загрузил перевод № ${selection.voice}.`);
  if (current.state.selection.voice !== selection.voice || current.state.fallbackVoice) {
    const actual = current.state.fallbackVoice ?? current.state.selection.voice ?? "неизвестен";
    throw new Error(`Kodik не подтвердил перевод № ${selection.voice} для серии «${selection.episode ?? "—"}». Выбранный перевод: ${actual}.`);
  }
  if (current.state.selection.season !== selection.season) {
    throw new Error(`Перевод № ${selection.voice} не загрузился в сезоне «${selection.season}».`);
  }
  return select(current, "episode", selection.episode);
}

export const borutoBase: SiteAdapter = {
  name: "BorutoBase",
  matches: url => url.origin === origin && /^\/anime-seriali\/[^/]+\.html$/.test(url.pathname),
  matchesEventPage: url => url.startsWith(origin + "/anime-seriali/"),
  players: ["videohub", "kodik"],
  manualPlayers: [{ id: "videohub", label: "VideoHub" }, { id: "kodik", label: "Kodik" }],
  eventPlayer(frame) {
    if (frame.frameId === 0) return "videohub";
    const origin = new URL(frame.url).origin;
    if (origin === "https://kodikplayer.com") return "kodik";
    if (origin === "https://player.cdnvideohub.com") return "videohub";
  },
  async locate(tabId, player, activate = false) {
    const page = await inject({ tabId }, borutoPage, [player, activate]);
    if (!page) throw new Error("На странице нет вкладки нужного плеера.");
    player ??= page.active;
    if (!player || page.active !== player) return null;
    const frames = (await activeFrames(tabId)).filter(frame => frame.parentFrameId === 0);
    if (player === "videohub") {
      const candidates = frames.filter(frame => isVideoHubFrame(frame.url));
      const frame = candidates.find(item => page.videoHubFrames.includes(item.url)) ??
        (candidates.length === 1 ? candidates[0] : null);
      return {
        player, engine: "videohub", target: { tabId }, func: videoHub, world: "MAIN",
        mediaTarget: frame ? documentTarget(tabId, frame) : null,
      };
    }

    const candidates = frames.filter(frame => frame.url.startsWith("https://kodikplayer.com/"));
    const frame = candidates.find(item => page.frames.includes(item.url)) ??
      (candidates.length === 1 ? candidates[0] : null);
    return frame ? { player, engine: "kodik", target: documentTarget(tabId, frame), func: kodik, world: "MAIN" } : null;
  },
  applySource,
};
