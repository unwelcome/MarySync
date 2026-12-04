import { kodik, site, videoHub } from "./adapters.js";

const pending = new Set();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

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

async function read(tabId, player, accept = () => true, url = null) {
  return waitFor(async () => {
    try {
      if (url && titleUrl((await chrome.tabs.get(tabId)).url) !== url) return null;
      const adapter = await locate(tabId, player);
      const state = adapter && await send(adapter, "read");
      if (state && accept(state, adapter)) return { state, adapter };
    } catch {
      // The title or iframe may be navigating while we poll.
    }
    return null;
  }, "Плеер не подтвердил состояние. Проверьте выбранный вариант и загрузку страницы.");
}

async function setSelection(tabId, url, current, key, value) {
  if (value === current.state.selection[key]) return current;
  if (value === null) throw new Error(`У сохранённого варианта отсутствует поле ${key}.`);
  const { adapter } = current;
  await send(adapter, key, value);
  return read(tabId, adapter.player, (state, next) =>
    state.selection[key] === value && (adapter.player !== "kodik" ||
      adapter.target.documentIds[0] !== next.target.documentIds[0]), url);
}

async function apply(tabId, currentUrl, snapshot) {
  const url = titleUrl(snapshot.url);
  const { player, selection, time, paused } = snapshot;
  if (!["kodik", "videohub"].includes(player) || !selection ||
      !["season", "episode", "voice"].every(key =>
        selection[key] === null || (typeof selection[key] === "string" && selection[key].length > 0),
      ) || (time !== null && (!Number.isFinite(time) || time < 0)) ||
      typeof paused !== "boolean") {
    throw new Error("Некорректный снимок состояния.");
  }

  if (url !== currentUrl) {
    await chrome.tabs.update(tabId, { url });
    await waitFor(async () => {
      const tab = await chrome.tabs.get(tabId);
      return tab.status === "complete" && tab.url && titleUrl(tab.url) === url;
    }, "Страница сезона или тайтла не загрузилась.", 10000);
  }
  await locate(tabId, player, true);
  let current = await read(tabId, player, undefined, url);
  // Changing the season or episode can reset the translation in VideoHub.
  // Kodik builds its episode list around the current translation.
  const order = player === "kodik" ? ["season", "voice", "episode"] : ["season", "episode", "voice"];
  for (const key of order) current = await setSelection(tabId, url, current, key, selection[key]);
  const matches = state => order.every(key => state.selection[key] === selection[key]) && !state.fallbackVoice;
  if (!matches(current.state)) throw new Error("Плеер выбрал другой сезон, серию или озвучку.");

  if (time === null) return "Сезон, серия и озвучка подтверждены. В снимке нет таймкода.";
  if (!current.state.ready) await send(current.adapter, "play");
  current = await read(tabId, player, state => matches(state) && state.ready, url);
  if (paused) await send(current.adapter, "pause");
  await send(current.adapter, "seek", time);
  if (!paused) await send(current.adapter, "play");
  await read(tabId, player, state =>
    matches(state) && state.ready && Math.abs(state.time - time) <= 1 && state.paused === paused, url);
  return "Выбор и таймкод подтверждены.";
}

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
    if (state.fallbackVoice) {
      throw new Error(`Kodik выбрал другой перевод: ${state.fallbackVoice}. Выберите его явно.`);
    }
    const snapshot = {
      url,
      player: adapter.player,
      selection: state.selection,
      time: state.ready ? state.time : null,
      paused: state.paused,
    };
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
  if (pending.has(message.tabId)) {
    reply({ error: "Предыдущая команда ещё выполняется." });
    return false;
  }
  pending.add(message.tabId);
  handle(message).then(result => reply({ result }), error => reply({ error: error.message }))
    .finally(() => pending.delete(message.tabId));
  return true;
});
