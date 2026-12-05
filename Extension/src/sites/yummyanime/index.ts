import type { PlayerSession } from "../../players/types.ts";
import { activeFrames, documentTarget, inject, isVideoHubFrame } from "../../players/browser.ts";
import { kodik } from "../../players/kodik.js";
import { videoHub } from "../../players/videohub.js";
import { videoHubMedia } from "../../players/native.js";
import { sourceMatches, type SiteAdapter } from "../adapter.ts";
import { yummy } from "./page.js";

const origin = "https://old.yummyani.me";
const providers: Record<string, Pick<PlayerSession, "engine" | "func" | "world"> & { origin: string }> = {
  "yummy-kodik": { origin: "https://kodikplayer.com", engine: "kodik", func: kodik, world: "MAIN" },
  "yummy-cvh": { origin: "https://ru.yummyani.me", engine: "videohub", func: videoHub, world: "MAIN" },
  "yummy-alloha": { origin: "https://alloha.yani.tv", engine: "native", func: videoHubMedia, world: "ISOLATED" },
};

export const yummyAnime: SiteAdapter = {
  name: "YummyAnime",
  matches: url => url.origin === origin && /^\/catalog\/item\/[\w-]+\/?$/.test(url.pathname),
  matchesEventPage: url => url.startsWith(origin + "/catalog/item/"),
  players: Object.keys(providers),
  manualPlayers: [],
  manualSelectionHint: "Выберите плеер штатным списком на YummyAnime.",
  eventPlayer(frame) {
    if (frame.frameId === 0) return;
    const origin = new URL(frame.url).origin;
    if (origin === "https://player.cdnvideohub.com") return "yummy-cvh";
    return Object.keys(providers).find(player => providers[player].origin === origin);
  },
  async locate(tabId, player) {
    const page = await inject({ tabId }, yummy, ["read", null], "MAIN");
    if (page && "error" in page) throw new Error(page.error);
    if (!page || !("player" in page) || !page.player || !page.selection || (player && player !== page.player)) return null;
    const provider = providers[page.player];
    const frames = await activeFrames(tabId);
    // The previously selected frame may still be alive while the new one loads.
    const frame = frames.find(frame => frame.parentFrameId === 0 &&
      frame.url.startsWith(provider.origin + "/") && frame.url === page.frame);
    const media = frame && provider.engine === "videohub"
      ? frames.find(item => item.parentFrameId === frame.frameId && isVideoHubFrame(item.url))
      : null;
    return {
      ...provider, player: page.player, selection: page.selection,
      frameOpen: Boolean(page.frame), oldDesign: page.oldDesign,
      target: frame ? documentTarget(tabId, frame) : null,
      mediaTarget: media ? documentTarget(tabId, media) : null,
    };
  },
  async applySource({ tabId, player, selection, checkActive, read }) {
    if (selection.season !== null) throw new Error("На YummyAnime сезоны выбираются переходом на страницу тайтла.");
    // Layout, player/translation and episode can change in separate renders.
    for (let step = 0; step <= 3; step++) {
      const current = await read(null);
      if (current.adapter.player === player && current.adapter.frameOpen && sourceMatches(current.state, selection)) return current;
      if (step === 3) break;
      checkActive();
      const result = await inject({ tabId }, yummy, ["source", { player, selection }], "MAIN");
      if (result?.error) throw new Error(result.error);
      if (!result?.changed) break;
      await read(null, (state, session) =>
        session.player !== current.adapter.player || session.oldDesign !== current.adapter.oldDesign ||
        session.frameOpen !== current.adapter.frameOpen || !sourceMatches(state, current.state.selection));
    }
    throw new Error("YummyAnime не подтвердил нужную серию и озвучку.");
  },
};
