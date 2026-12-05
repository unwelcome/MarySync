import { kodik, site, videoHub, videoHubMedia } from "./adapters.js";
import { isPaused, playbackActions } from "./playback.js";
import { roomController } from "./rooms.js";
import { createSettingsStore } from "./settings.js";
import { yummy } from "./yummy.js";

const pending = new Set();
const pauseWrites = new Map();
chrome.tabs.onRemoved.addListener(tabId => pauseWrites.delete(tabId));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const selectionKeys = ["season", "episode", "voice"];
const selectionLabels = { season: "сезон", episode: "серия", voice: "перевод" };
const yummyOrigin = "https://old.yummyani.me";
const yummyPlayers = {
  "yummy-kodik": { origin: "https://kodikplayer.com", engine: "kodik", func: kodik, world: "MAIN" },
  "yummy-cvh": { origin: "https://ru.yummyani.me", engine: "videohub", func: videoHub, world: "MAIN" },
  "yummy-alloha": { origin: "https://alloha.yani.tv", engine: "native", func: videoHubMedia, world: "ISOLATED" },
};
const sourceMatches = (state, selection) => !state.fallbackVoice &&
  selectionKeys.every(key => state.selection[key] === selection[key]);

function markPauseWrite(tabId, player, paused) {
  const at = Date.now();
  pauseWrites.set(tabId, { player, paused, at, until: at + 2000 });
}

async function drainPlayerEvents(tabId, joinedAt) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const page = frames.find(frame => frame.frameId === 0)?.url;
  const tabOnYummy = page?.startsWith(yummyOrigin + "/catalog/item/");
  if (!tabOnYummy && !page?.startsWith("https://borutobase.ru/anime-seriali/")) return [];
  const players = new Map();
  for (const frame of frames) {
    if (frame.documentLifecycle !== "active" || !frame.url) continue;
    const origin = new URL(frame.url).origin;
    const player = frame.frameId === 0 && !tabOnYummy ? "videohub" : frame.frameId !== 0 && ({
      "https://kodikplayer.com": tabOnYummy ? "yummy-kodik" : "kodik",
      "https://player.cdnvideohub.com": tabOnYummy ? "yummy-cvh" : "videohub",
      "https://ru.yummyani.me": tabOnYummy && "yummy-cvh",
      "https://alloha.yani.tv": tabOnYummy && "yummy-alloha",
    })[origin];
    if (player) players.set(frame.documentId, player);
  }
  if (!players.size) return [];
  const batch = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [...players.keys()] },
    func: () => globalThis.marySyncPlayerEvents?.splice(0) ?? [],
  });
  const freshSince = Math.max(joinedAt, Date.now() - 1500);
  return batch.flatMap(frame => (frame.result ?? []).map(event => ({ ...event, player: players.get(frame.documentId) })))
    .filter(event => event.player && event.at >= freshSince).sort((a, b) => a.at - b.at);
}

function filterPauseWrite(tabId, event) {
  const written = pauseWrites.get(tabId);
  if (written?.player !== event.player || typeof event.paused !== "boolean" || event.at < written.at) return event;
  if (event.at <= written.until && !event.user && written.paused === event.paused) {
    return { ...event, paused: undefined };
  }
  pauseWrites.delete(tabId);
  return event;
}

function titleUrl(value) {
  const message = "Откройте страницу аниме на BorutoBase или YummyAnime и запустите расширение из этой вкладки.";
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(message);
  }
  const boruto = url.origin === "https://borutobase.ru" && /^\/anime-seriali\/[^/]+\.html$/.test(url.pathname);
  const yummyTitle = url.origin === yummyOrigin && /^\/catalog\/item\/[\w-]+\/?$/.test(url.pathname);
  if (!boruto && !yummyTitle) {
    throw new Error(message);
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

async function inject(target, func, args, world = "ISOLATED") {
  const [result] = await chrome.scripting.executeScript({ target, func, args, world });
  return result?.result;
}

async function locate(tabId, player, activate = false) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.url?.startsWith(yummyOrigin + "/")) {
    const page = await inject({ tabId }, yummy, ["read", null], "MAIN");
    if (page?.error) throw new Error(page.error);
    if (!page || (player && player !== page.player)) return null;
    const provider = yummyPlayers[page.player];
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    const candidates = frames.filter(frame => frame.parentFrameId === 0 &&
      frame.documentLifecycle === "active" && frame.url.startsWith(provider.origin + "/"));
    // The previously selected frame may still be alive while the new one loads.
    const frame = candidates.find(frame => frame.url === page.frame);
    const media = frame && provider.engine === "videohub" ? frames.find(item =>
      item.parentFrameId === frame.frameId && item.documentLifecycle === "active" &&
      /^https:\/\/player\.cdnvideohub\.com\/s2\/[^/]+\/frame(?:[/?#]|$)/.test(item.url)) : null;
    return {
      ...provider, player: page.player, selection: page.selection,
      frameOpen: Boolean(page.frame), oldDesign: page.oldDesign,
      target: frame ? { tabId, documentIds: [frame.documentId] } : null,
      mediaTarget: media ? { tabId, documentIds: [media.documentId] } : null,
    };
  }
  const page = await inject({ tabId }, site, [player, activate]);
  if (!page) throw new Error("На странице нет вкладки нужного плеера.");
  player ??= page.active;
  if (!player || page.active !== player) return null;
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  if (player === "videohub") {
    const candidates = frames.filter(frame => frame.parentFrameId === 0 &&
      frame.documentLifecycle === "active" &&
      /^https:\/\/player\.cdnvideohub\.com\/s2\/[^/]+\/frame(?:[/?#]|$)/.test(frame.url));
    const frame = candidates.find(item => page.videoHubFrames.includes(item.url)) ??
      (candidates.length === 1 ? candidates[0] : null);
    return {
      player, target: { tabId }, func: videoHub, world: "MAIN",
      mediaTarget: frame ? { tabId, documentIds: [frame.documentId] } : null,
    };
  }

  const candidates = frames.filter(frame =>
    frame.parentFrameId === 0 && frame.documentLifecycle === "active" &&
    frame.url.startsWith("https://kodikplayer.com/"),
  );
  const frame = candidates.find(item => page.frames.includes(item.url)) ??
    (candidates.length === 1 ? candidates[0] : null);
  return frame && {
    player,
    target: { tabId, documentIds: [frame.documentId] },
    func: kodik,
    world: "MAIN",
  };
}

async function send(adapter, command, value = null) {
  const engine = adapter.engine ?? adapter.player;
  if (command === "rate" && engine === "videohub") {
    if (!adapter.mediaTarget || !(await inject(adapter.mediaTarget, videoHubMedia, [command, value]))) {
      throw new Error("VideoHub пока не может применить выбранную скорость.");
    }
    return;
  }
  const result = adapter.target && await inject(adapter.target, adapter.func, [command, value], adapter.world);
  if (result?.error) throw new Error(result.error);
  if (adapter.selection && command === "read") {
    return {
      time: 0, duration: 0, paused: true, ready: false,
      ...result, fallbackVoice: null, selection: adapter.selection,
    };
  }
  if (adapter.selection && !result) throw new Error("Запустите видео в плеере YummyAnime и повторите действие.");
  return result;
}

async function waitFor(probe, error, timeout = 6000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error(error);
}

async function read(tabId, player, accept = () => true, url = null, options = {}) {
  return waitFor(async () => {
    options.checkActive?.();
    try {
      if (url && titleUrl((await chrome.tabs.get(tabId)).url) !== url) return null;
      const adapter = await locate(tabId, player);
      const state = adapter && await send(adapter, "read");
      if (state?.ready && adapter.mediaTarget) {
        const media = await inject(adapter.mediaTarget, videoHubMedia, ["read", null]);
        if (media) {
          state.rate = media.rate;
          state.paused = media.paused;
          state.buffering = media.buffering;
          state.mediaTime = media.time;
          state.mediaDuration = media.duration;
          // Prefer the frame's immediate sample only when it uses the title's timeline.
          if (Number.isFinite(media.time) && Math.abs(media.duration - state.duration) <= 1) {
            state.time = media.time;
            state.sampledAt = media.sampledAt;
          }
        }
      }
      if (state && accept(state, adapter)) return { state, adapter };
    } catch {
      // The title or iframe may be navigating while we poll.
    }
    return null;
  }, options.error ?? "Плеер не подтвердил состояние. Проверьте выбранный вариант и загрузку страницы.", options.timeout);
}

async function setPaused(tabId, player, url, current, paused, matches, checkActive) {
  const command = paused ? "pause" : "play";
  const error = paused ? "Плеер не подтвердил паузу." :
    "Плеер не подтвердил воспроизведение. Нажмите кнопку запуска в самом плеере.";
  const verify = timeout => read(tabId, player, state =>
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

async function setSelection(tabId, url, current, key, value, checkActive) {
  if (value === current.state.selection[key]) return current;
  const label = selectionLabels[key];
  if (value === null) throw new Error(`Снимок и плеер расходятся по полю «${label}».`);
  const { adapter } = current;
  checkActive();
  await send(adapter, key, value);
  return read(tabId, adapter.player, (state, next) =>
    state.selection[key] === value && (adapter.player !== "kodik" ||
      adapter.target.documentIds[0] !== next.target.documentIds[0]), url, {
    checkActive,
    error: `Плеер не подтвердил выбор: ${label} «${value}».`,
  });
}

async function applySource(tabId, url, player, selection, checkActive) {
  if (Object.hasOwn(yummyPlayers, player)) {
    if (selection.season !== null) throw new Error("На YummyAnime сезоны выбираются переходом на страницу тайтла.");
    // Layout, player/translation and episode can change in separate renders.
    for (let step = 0; step <= 3; step++) {
      const current = await read(tabId, null, undefined, url, { checkActive });
      if (current.adapter.player === player && current.adapter.frameOpen && sourceMatches(current.state, selection)) return current;
      if (step === 3) break;
      checkActive();
      const result = await inject({ tabId }, yummy, ["source", { player, selection }], "MAIN");
      if (result?.error) throw new Error(result.error);
      if (!result?.changed) break;
      await read(tabId, null, (state, adapter) =>
        adapter.player !== current.adapter.player || adapter.oldDesign !== current.adapter.oldDesign ||
        adapter.frameOpen !== current.adapter.frameOpen ||
        !sourceMatches(state, current.state.selection),
      url, { checkActive });
    }
    throw new Error("YummyAnime не подтвердил нужную серию и озвучку.");
  }
  let current = await read(tabId, player, undefined, url, { checkActive });
  if (sourceMatches(current.state, selection)) return current;
  if (player === "videohub") {
    checkActive();
    await send(current.adapter, "checkSource", selection);
    for (const key of selectionKeys) {
      current = await setSelection(tabId, url, current, key, selection[key], checkActive);
    }
    return current;
  }

  current = await setSelection(tabId, url, current, "season", selection.season, checkActive);
  if (sourceMatches(current.state, selection)) return current;
  if (selection.voice === null ||
      (!current.state.canSelectTranslation && current.state.selection.voice === selection.voice)) {
    return setSelection(tabId, url, current, "episode", selection.episode, checkActive);
  }
  checkActive();
  const previous = current.adapter.target.documentIds[0];
  await send(current.adapter, "translationSource", selection);
  current = await read(tabId, player, (_, adapter) => adapter.target.documentIds[0] !== previous, url, {
    checkActive,
    error: `Kodik не загрузил перевод № ${selection.voice}.`,
  });
  if (current.state.selection.voice !== selection.voice || current.state.fallbackVoice) {
    const actual = current.state.fallbackVoice ?? current.state.selection.voice ?? "неизвестен";
    throw new Error(`Kodik не подтвердил перевод № ${selection.voice} для серии «${selection.episode ?? "—"}». Выбранный перевод: ${actual}.`);
  }
  if (current.state.selection.season !== selection.season) {
    throw new Error(`Перевод № ${selection.voice} не загрузился в сезоне «${selection.season}».`);
  }
  return setSelection(tabId, url, current, "episode", selection.episode, checkActive);
}

async function apply(tabId, currentUrl, snapshot, options = {}) {
  const url = titleUrl(snapshot.url);
  const { player, selection, time, paused, rate } = snapshot;
  const supported = url.startsWith(yummyOrigin + "/") ? Object.hasOwn(yummyPlayers, player) :
    ["kodik", "videohub"].includes(player);
  if (!supported || !selection ||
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
  if (!Object.hasOwn(yummyPlayers, player)) await locate(tabId, player, true);
  let current = await applySource(tabId, url, player, selection, checkActive);
  const matches = state => sourceMatches(state, selection);
  if (current.state.fallbackVoice) {
    throw new Error(`Запрошенный перевод недоступен. Kodik предлагает «${current.state.fallbackVoice}».`);
  }
  const mismatch = selectionKeys.find(key => current.state.selection[key] !== selection[key]);
  if (mismatch) {
    throw new Error(`Плеер не подтвердил выбор: ${selectionLabels[mismatch]} «${selection[mismatch] ?? "отсутствует"}».`);
  }

  const room = options.playback;
  let latest = room?.() ?? { state: snapshot, position: time };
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
    options.toleranceMs, !room || latest.explicitSeek || (wantedPaused && (wasPlaying || latest.snapToPause)), Date.now());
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
    const nativeTime = seek + (state.mediaTime - state.time);
    const nativeSeek = wantedPaused && adapter.mediaTarget && nativeTime >= 0 &&
      nativeTime <= state.mediaDuration && await inject(adapter.mediaTarget, videoHubMedia, ["seek", nativeTime]);
    if (!nativeSeek) {
      if (wantedPaused && (adapter.engine ?? player) === "videohub") {
        // The iframe API may emit a play event as a side effect of seeking.
        markPauseWrite(tabId, player, false);
      }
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
    const confirmedSeek = sample => {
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

function makeSnapshot(url, adapter, state) {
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

const preferences = createSettingsStore();
const rooms = roomController({
  preferences,
  async readEvents(tabId, joinedAt) {
    const events = await drainPlayerEvents(tabId, joinedAt);
    return events.map(event => filterPauseWrite(tabId, event));
  },
  async samplePresence(tabId) {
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
  async capture(tabId) {
    if (pending.has(tabId)) throw new Error("Плеер выполняет другую команду.");
    const url = titleUrl((await chrome.tabs.get(tabId)).url);
    const { state, adapter } = await read(tabId, null, undefined, url);
    return { state: makeSnapshot(url, adapter, state), sampledAt: state.sampledAt };
  },
  async synchronize(tabId, state, toleranceMs, playback, active) {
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

async function handle({ tabId, command, player, value }) {
  const tab = await chrome.tabs.get(tabId);
  const url = titleUrl(tab.url);
  if (command === "apply") return (await apply(tabId, url, value)).message;
  if (command === "open") {
    if (url.startsWith(yummyOrigin + "/")) throw new Error("Выберите плеер штатным списком на YummyAnime.");
    if (!["kodik", "videohub"].includes(player)) throw new Error("Неизвестный плеер.");
    await locate(tabId, player, true);
    await read(tabId, player, undefined, url);
    return "Плеер выбран.";
  }
  const { adapter, state } = await read(tabId, null, undefined, url);
  if (command === "capture") {
    const snapshot = makeSnapshot(url, adapter, state);
    await chrome.storage.session.set({ snapshot });
    return snapshot;
  }
  if (command === "seek" && (!state.ready || !Number.isFinite(value) || value < 0 || value > state.duration)) {
    throw new Error("Запустите видео и укажите таймкод в пределах его длительности.");
  }
  if (!["play", "pause", "seek"].includes(command)) throw new Error("Неизвестная команда.");
  await send(adapter, command, value);
  setTimeout(() => rooms.observe(tabId, {
    player: adapter.player, user: true,
    paused: command === "pause" ? true : command === "play" ? false : undefined,
  }), 0);
  return "Команда передана плееру.";
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
  if (message.command === "settings-get" || message.command === "settings-save" || message.command === "settings-theme") {
    const operation = message.command === "settings-get" ? preferences.get() :
      message.command === "settings-save" ? preferences.save(message.value) : preferences.setTheme(message.value);
    operation.then(result => reply({ result }), error => reply({ error: error.message }));
    return true;
  }
  if (["room-create", "room-join", "room-info", "room-leave"].includes(message.command)) {
    (async () => {
      if (message.command === "room-create" || message.command === "room-join") {
        titleUrl((await chrome.tabs.get(message.tabId)).url);
      }
      const result = await rooms.command(message);
      if (message.command !== "room-info") pauseWrites.delete(message.tabId);
      return result;
    })().then(result => reply({ result }), error => reply({ error: error.message }));
    return true;
  }
  if (pending.has(message.tabId)) {
    reply({ error: "Предыдущая команда ещё выполняется." });
    return false;
  }
  pending.add(message.tabId);
  handle(message).then(result => reply({ result }), error => reply({ error: error.message }))
    .finally(() => pending.delete(message.tabId));
  return true;
});
