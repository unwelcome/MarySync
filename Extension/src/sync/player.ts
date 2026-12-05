import { markPauseWrite } from "./events.ts";
import { inject } from "../players/browser.ts";
import { videoHubMedia } from "../players/native.js";
import { readPlayer, send } from "../players/session.ts";
import { requireSite, titleUrl } from "../sites/index.ts";
import { selectionKeys, selectionLabels, sourceMatches } from "../sites/adapter.ts";
import { isPaused, playbackActions } from "./playback.ts";

import type { Snapshot } from "../shared/models.ts";
import type { PlayerSession, PlayerState } from "../players/types.ts";
import type { Reading } from "../sites/adapter.ts";

type Guard = () => void;
type Accept = (state: PlayerState, session: PlayerSession) => boolean;
interface ReadOptions {
  checkActive?: Guard;
  error?: string;
  timeout?: number;
}

interface Playback {
  state: Snapshot;
  position: number | null;
  explicitSeek?: boolean;
  personalPaused?: boolean;
  snapToPause?: boolean;
  pauseSeekAttempted?: boolean;
  markPauseSeek?: () => void;
}
export interface ApplyOptions {
  active?: () => boolean;
  playback?: () => Playback;
  toleranceMs?: number;
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function locate(tabId: number, player: string | null) {
  const tab = await chrome.tabs.get(tabId);
  return requireSite(tab.url).locate(tabId, player);
}

async function waitFor<T>(probe: () => Promise<T | null | false | undefined | "">, error: string, timeout = 6000): Promise<T> {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error(error);
}

export async function read(
  tabId: number, player: string | null, accept: Accept = () => true, url: string | null = null, options: ReadOptions = {},
): Promise<Reading> {
  return waitFor(async () => {
    options.checkActive?.();
    try {
      if (url && titleUrl((await chrome.tabs.get(tabId)).url) !== url) return null;
      const adapter = await locate(tabId, player);
      if (!adapter) return null;
      const state = await readPlayer(adapter);
      if (state && accept(state, adapter)) return { state, adapter };
    } catch {
      // The title or iframe may be navigating while we poll.
    }
    return null;
  }, options.error ?? "Плеер не подтвердил состояние. Проверьте выбранный вариант и загрузку страницы.", options.timeout);
}

async function setPaused(
  tabId: number, player: string, url: string, current: Reading, paused: boolean, matches: (state: PlayerState) => boolean, checkActive: Guard,
) {
  const command = paused ? "pause" : "play";
  const error = paused ? "Плеер не подтвердил паузу." :
    "Плеер не подтвердил воспроизведение. Нажмите кнопку запуска в самом плеере.";
  const verify = (timeout: number) => read(tabId, player, state =>
    matches(state) && state.ready && state.paused === paused, url, { checkActive, error, timeout });
  checkActive();
  markPauseWrite(tabId, player, paused);
  if (paused && current.adapter.mediaTarget && Number.isFinite(current.state.mediaTime)) {
    try {
      if (await inject(current.adapter.mediaTarget, videoHubMedia, [command, null])) {
        return await verify(750);
      }
    } catch {
      checkActive();
    }
  }
  try {
    await send(current.adapter, command);
    return await verify(current.adapter.mediaTarget ? 750 : 1800);
  } catch (originalError) {
    checkActive();
    if (!current.adapter.mediaTarget || !current.state.ready) throw originalError;
    try {
      await inject(current.adapter.mediaTarget, videoHubMedia, [command, null]);
    } catch {
      throw new Error(error);
    }
    return verify(1800);
  }
}

export async function apply(tabId: number, currentUrl: string, value: unknown, options: ApplyOptions = {}) {
  if (!value || typeof value !== "object") throw new Error("Некорректный снимок состояния.");
  const snapshot = value as Snapshot;
  const url = titleUrl(snapshot.url);
  const { player, selection, time, paused, rate } = snapshot;
  const site = requireSite(url);
  if (!site.players.includes(player) || !selection ||
      !selectionKeys.every(key =>
        selection[key] === null || (typeof selection[key] === "string" && selection[key].length > 0),
      ) || (time !== null && (!Number.isFinite(time) || time < 0)) ||
      (rate != null && (!Number.isFinite(rate) || rate <= 0 || rate > 16)) ||
      typeof paused !== "boolean") {
    throw new Error("Некорректный снимок состояния.");
  }
  const checkActive = () => {
    if (options.active && !options.active()) throw new Error("Выбор в комнате изменился или связь прервалась.");
  };

  checkActive();
  if (url !== currentUrl) {
    await chrome.tabs.update(tabId, { url });
    await waitFor(async () => {
      checkActive();
      const tab = await chrome.tabs.get(tabId);
      return tab.status === "complete" && tab.url && titleUrl(tab.url) === url;
    }, "Страница сезона или тайтла не загрузилась.", 10000);
  }
  checkActive();
  if (site.manualPlayers.some(item => item.id === player)) await site.locate(tabId, player, true);
  let current = await site.applySource({
    tabId, player, selection, checkActive,
    read: (player, accept, error) => read(tabId, player, accept, url, { checkActive, error }),
  });
  const matches = (state: PlayerState) => sourceMatches(state, selection);
  if (current.state.fallbackVoice) {
    throw new Error(`Запрошенный перевод недоступен. Kodik предлагает «${current.state.fallbackVoice}».`);
  }
  const mismatch = selectionKeys.find(key => current.state.selection[key] !== selection[key]);
  if (mismatch) {
    throw new Error(`Плеер не подтвердил выбор: ${selectionLabels[mismatch]} «${selection[mismatch] ?? "отсутствует"}».`);
  }

  const room = options.playback;
  let latest: Playback = room?.() ?? { state: snapshot, position: time };
  if (latest.personalPaused) {
    if (current.state.ready && !current.state.paused) {
      await setPaused(tabId, player, url, current, true, matches, checkActive);
    }
    return { message: "Личная пауза." };
  }
  if (latest.position === null && (!room || !current.state.ready)) {
    return { message: "Сезон, серия и озвучка подтверждены. В снимке нет таймкода." };
  }
  checkActive();
  if (!current.state.ready) {
    markPauseWrite(tabId, player, false);
    await send(current.adapter, "play");
    current = await read(tabId, player, state => matches(state) && state.ready, url, {
      checkActive,
      error: "Видео ещё не готово. Если браузер блокирует автовоспроизведение, запустите его кнопкой плеера.",
    });
  }
  checkActive();
  latest = room?.() ?? latest;
  const wantedPaused = isPaused(latest.state);
  const wasPlaying = !current.state.paused;
  const checkPlayback = () => {
    checkActive();
    const updated = room?.();
    if (updated && (updated.personalPaused || isPaused(updated.state) !== wantedPaused)) {
      throw new Error("Состояние паузы изменилось. Применяется актуальное состояние.");
    }
  };
  checkPlayback();
  if (current.state.paused !== wantedPaused) {
    current = await setPaused(tabId, player, url, current, wantedPaused, matches, checkPlayback);
    latest = room?.() ?? latest;
  }
  const actions = playbackActions(current.state, latest.state, latest.position,
    options.toleranceMs ?? 0, !room || !!latest.explicitSeek || (wantedPaused && (wasPlaying || !!latest.snapToPause)), Date.now());
  const { adapter, state } = current;
  const seek = wantedPaused && latest.pauseSeekAttempted ? null : actions.seek;
  const seekIssuedAt = Date.now();
  if (actions.rate !== null) {
    checkPlayback();
    await send(adapter, "rate", actions.rate);
  }
  if (seek !== null) {
    checkPlayback();
    if (wantedPaused) latest.markPauseSeek?.();
    // Some players briefly pause or play while applying a seek.
    markPauseWrite(tabId, player);
    const nativeTime = seek + ((state.mediaTime ?? NaN) - state.time);
    const nativeSeek = wantedPaused && adapter.mediaTarget && nativeTime >= 0 &&
      nativeTime <= (state.mediaDuration ?? NaN) && await inject(adapter.mediaTarget, videoHubMedia, ["seek", nativeTime]);
    if (!nativeSeek) {
      await send(adapter, "seek", seek);
    }
    if (wantedPaused) {
      await delay(250);
      current = await read(tabId, player, sample => matches(sample) && sample.ready, url,
        { checkActive: checkPlayback });
      if (!current.state.paused) {
        await setPaused(tabId, player, url, current, true, matches, checkPlayback);
      }
    }
  }
  if (seek !== null || actions.rate !== null) {
    const confirmedSeek = (sample: PlayerState) => {
      if (seek === null) return true;
      const advance = actions.paused ? 0 :
        (Date.now() - seekIssuedAt) / 1000 * (latest.state.rate ?? state.rate ?? 1);
      return sample.time >= seek - 0.25 && sample.time <= seek + advance + 0.25;
    };
    await read(tabId, player, sample => matches(sample) && sample.ready &&
      sample.paused === actions.paused &&
      (actions.rate === null || (sample.rate != null && Math.abs(sample.rate - actions.rate) <= 0.0001)) &&
      confirmedSeek(sample), url, { checkActive: checkPlayback });
  }
  return {
    message: room ? "Состояние комнаты применено." : "Выбор и таймкод подтверждены.",
    seekVersion: seek === null ? null : latest.state.seekVersion,
  };
}

export function makeSnapshot(url: string, adapter: PlayerSession, state: PlayerState): Snapshot {
  if (state.fallbackVoice) {
    throw new Error(`Kodik выбрал другой перевод: ${state.fallbackVoice}. Выберите его явно.`);
  }
  return {
    url,
    player: adapter.player,
    selection: state.selection,
    time: state.ready ? state.time : null,
    paused: state.paused,
    rate: state.rate ?? null,
    buffering: Boolean(state.buffering),
  };
}

