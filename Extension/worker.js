import { kodik, site, videoHub } from "./adapters.js";
import { roomController } from "./rooms.js";

const pending = new Set();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const selectionKeys = ["season", "episode", "voice"];
const selectionLabels = { season: "сезон", episode: "серия", voice: "перевод" };
const sourceMatches = (state, selection) => !state.fallbackVoice &&
  selectionKeys.every(key => state.selection[key] === selection[key]);

function titleUrl(value) {
  const url = new URL(value);
  if (url.origin !== "https://borutobase.ru" || !/^\/anime-seriali\/[^/]+\.html$/.test(url.pathname)) {
    throw new Error("Откройте страницу аниме на BorutoBase.");
  }
  return url.origin + url.pathname;
}

async function inject(target, func, args, world = "ISOLATED") {
  const [result] = await chrome.scripting.executeScript({ target, func, args, world });
  return result?.result;
}

async function locate(tabId, player, activate = false) {
  const page = await inject({ tabId }, site, [player, activate]);
  if (!page) throw new Error("На странице нет вкладки нужного плеера.");
  player ??= page.active;
  if (!player || page.active !== player) return null;
  if (player === "videohub") {
    return { player, target: { tabId }, func: videoHub, world: "MAIN" };
  }

  const frames = await chrome.webNavigation.getAllFrames({ tabId });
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
  const result = await inject(adapter.target, adapter.func, [command, value], adapter.world);
  if (result?.error) throw new Error(result.error);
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
      if (state && accept(state, adapter)) return { state, adapter };
    } catch {
      // The title or iframe may be navigating while we poll.
    }
    return null;
  }, options.error ?? "Плеер не подтвердил состояние. Проверьте выбранный вариант и загрузку страницы.");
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
  const { player, selection, time, paused } = snapshot;
  if (!["kodik", "videohub"].includes(player) || !selection ||
      !selectionKeys.every(key =>
        selection[key] === null || (typeof selection[key] === "string" && selection[key].length > 0),
      ) || (time !== null && (!Number.isFinite(time) || time < 0)) ||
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
  await locate(tabId, player, true);
  let current = await applySource(tabId, url, player, selection, checkActive);
  const matches = state => sourceMatches(state, selection);
  if (current.state.fallbackVoice) {
    throw new Error(`Запрошенный перевод недоступен. Kodik предлагает «${current.state.fallbackVoice}».`);
  }
  const mismatch = selectionKeys.find(key => current.state.selection[key] !== selection[key]);
  if (mismatch) {
    throw new Error(`Плеер не подтвердил выбор: ${selectionLabels[mismatch]} «${selection[mismatch] ?? "отсутствует"}».`);
  }

  if (time === null) {
    if (options.clock && current.state.ready && paused !== current.state.paused) {
      checkActive();
      await send(current.adapter, paused ? "pause" : "play");
    }
    return "Сезон, серия и озвучка подтверждены. В снимке нет таймкода.";
  }
  checkActive();
  if (!current.state.ready) await send(current.adapter, "play");
  current = await read(tabId, player, state => matches(state) && state.ready, url, { checkActive });
  checkActive();
  const expected = () => Math.min(options.clock ? options.clock() : time, current.state.duration);
  const target = expected();
  const seek = !options.clock || Math.abs(current.state.time - target) * 1000 > options.toleranceMs;
  if (paused && !current.state.paused) await send(current.adapter, "pause");
  if (seek) {
    checkActive();
    await send(current.adapter, "seek", target);
  }
  if (!paused && current.state.paused) {
    checkActive();
    await send(current.adapter, "play");
  }
  if (!seek && paused === current.state.paused) return "Плеер синхронизирован.";
  await read(tabId, player, state =>
    matches(state) && state.ready && state.paused === paused &&
    (Boolean(options.clock) || !seek || Math.abs(state.time - expected()) <= 1), url, { checkActive });
  return options.clock ? "Состояние комнаты применено." : "Выбор и таймкод подтверждены.";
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
  };
}

const roomCommand = roomController({
  async capture(tabId) {
    if (pending.has(tabId)) throw new Error("Плеер выполняет другую команду.");
    const url = titleUrl((await chrome.tabs.get(tabId)).url);
    const { state, adapter } = await read(tabId, null, undefined, url);
    return makeSnapshot(url, adapter, state);
  },
  async synchronize(tabId, state, toleranceMs, clock, active) {
    if (pending.has(tabId)) throw new Error("Плеер выполняет другую команду.");
    pending.add(tabId);
    try {
      const currentUrl = titleUrl((await chrome.tabs.get(tabId)).url);
      return await apply(tabId, currentUrl, state, { toleranceMs, clock, active });
    } finally {
      pending.delete(tabId);
    }
  },
});

async function handle({ tabId, command, player, value }) {
  const tab = await chrome.tabs.get(tabId);
  const url = titleUrl(tab.url);
  if (command === "apply") return apply(tabId, url, value);
  if (command === "open") {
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
  return "Команда передана плееру.";
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return false;
  if (["room-create", "room-join", "room-info", "room-leave"].includes(message.command)) {
    (async () => {
      if (message.command === "room-create" || message.command === "room-join") {
        titleUrl((await chrome.tabs.get(message.tabId)).url);
      }
      return roomCommand(message);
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
