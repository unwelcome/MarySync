import { isPaused, positionAt } from "./playback.ts";
import { setRoomIcon } from "../background/icon.ts";
import { serverURL } from "../background/settings.ts";

const roomKey = tabId => `room:${tabId}`;
const pollMs = 1500;
const presenceMs = 500;
const eventPollMs = 200;
const sourceKey = state => state && JSON.stringify([
  state.url, state.player, state.selection.season, state.selection.episode, state.selection.voice,
]);
const labels = {
  room_missing: "Комната закрыта или ссылка устарела.",
  invalid_host_token: "Сервер отклонил ключ ведущего.",
  invalid_tolerance: "Укажите неотрицательное допустимое расхождение.",
  room_limit: "На сервере достигнут предел числа комнат.",
  room_full: "Комната заполнена.",
  invalid_state: "Сервер отклонил состояние плеера.",
  host_required: "Публиковать состояние может только ведущий.",
  invalid_mode: "Выберите режим комнаты.",
  shared_required: "Общая пауза доступна в режиме «Совместно».",
  stale_playback: "Источник изменился. Повторите действие в плеере.",
  invalid_nickname: "Сервер отклонил ник.",
  invalid_presence: "Сервер отклонил данные плеера участника.",
};

function joinConfig(invitation) {
  const invalidMessage = "Вставьте полную ссылку-приглашение.";
  const url = serverURL(invitation, invalidMessage);
  const room = url.hash.slice(1);
  if (url.pathname !== "/join" || !/^[\w-]{24}$/.test(room)) {
    throw new Error(invalidMessage);
  }
  return { origin: url.origin, room };
}

export function roomController({ capture, synchronize, samplePresence, readEvents, preferences }) {
  const rooms = new Map();
  const ready = chrome.storage.session.get(null).then(items => {
    for (const [key, config] of Object.entries(items)) {
      if (key.startsWith("room:")) start(Number(key.slice(5)), config);
    }
  });

  function start(tabId, config, settings) {
    const r = {
      config, status: "connecting", retryMs: 1000, clock: 0,
      seekCount: 0, reportedSeek: 0, appliedSeek: 0, personalPaused: false,
    };
    rooms.set(tabId, r);
    const active = () => rooms.get(tabId) === r;

    function kick() {
      if (r.busy) r.queued = true;
      else void tick();
    }

    r.observe = event => {
      if (r.status !== "connected" || (r.state && r.state.player !== event.player)) return;
      if (event.interaction) {
        r.interactedAt = event.at;
        return;
      }
      const source = sourceKey(r.state);
      let pauseChanged = false;
      const paused = event.ended && r.role === "host" ? true : event.paused;
      const user = event.interactionAt != null || (event.at ?? Date.now()) - r.interactedAt < 700;
      if (typeof paused === "boolean" && !r.restore && source) {
        if (r.mode === "shared" && (paused !== r.state.paused || r.pauseIntent || r.pausePending) &&
            (user || event.ended || (!r.state.buffering && event.at >= r.pauseChangedAt))) {
          r.pauseIntent = { paused, source, version: r.state.version };
          pauseChanged = true;
        } else if (r.mode === "host" && r.role === "guest" && (!r.syncing || user)) {
          if (r.personalPaused !== paused && (!paused || !isPaused(r.state))) {
            r.personalPaused = paused;
            pauseChanged = true;
          }
          if (!paused && isPaused(r.state) && (user || !r.pauseSeek)) {
            r.pauseSeek = null;
            r.snapToPause = true;
            pauseChanged = true;
          }
        }
      }
      if (r.role === "host" && !r.restore && !r.syncing) {
        if (event.seek) r.seekCount++;
        kick();
      } else if (pauseChanged || (r.role === "guest" && event.ready && !r.busy)) {
        kick();
      }
    };

    async function tick() {
      if (!active() || r.busy || r.status !== "connected") return;
      const state = r.state;
      const source = sourceKey(state);
      const host = r.role === "host";
      const socket = r.socket;
      const live = () => active() && r.status === "connected" && r.socket === socket;
      const current = () => live() && sourceKey(r.state) === source;
      r.busy = true;
      try {
        // A player click must be processed before a room update can undo it.
        await r.pollEvents?.();
        if (!live()) return;
        const tab = await chrome.tabs.get(tabId);
        if (tab.status !== "complete") return;
        if (r.pauseIntent) {
          const intent = r.pauseIntent;
          r.pauseIntent = null;
          if (current() && intent.source === source && socket.readyState === WebSocket.OPEN) {
            let sample = await capture(tabId);
            if (sourceKey(sample.state) === source && sample.state.paused !== intent.paused && !r.pauseIntent) {
              await new Promise(resolve => setTimeout(resolve, 125));
              if (!current() || r.pauseIntent) return;
              sample = await capture(tabId);
            }
            if (r.pauseIntent) return;
            if (current() && (r.state.pauseVersion ?? 0) <= intent.version &&
                sourceKey(sample.state) === source && sample.state.paused === intent.paused) {
              r.pausePending = { ...intent, until: Date.now() + pollMs };
              socket.send(JSON.stringify({ type: "pause", paused: intent.paused, version: intent.version }));
              return;
            }
          }
        }
        if (r.pausePending?.until > Date.now()) return;
        r.pausePending = null;
        if (host && !r.restore) {
          const seekCount = r.seekCount;
          const sample = await capture(tabId);
          if (!live() || r.restore || r.pauseIntent) return;
          const needsSharedPause = r.mode === "shared" && state &&
            sourceKey(sample.state) === sourceKey(r.state) && sample.state.paused !== r.state.paused;
          if (!needsSharedPause && socket.readyState === WebSocket.OPEN) {
            const seek = seekCount > r.reportedSeek && sample.state.time !== null;
            socket.send(JSON.stringify({
              type: "publish",
              state: sample.state,
              sampledAt: Number.isFinite(sample.sampledAt) ? Math.round(sample.sampledAt + r.clock) : 0,
              version: state?.version ?? 0,
              seek,
            }));
            if (seek) r.reportedSeek = seekCount;
            r.issue = null;
            return;
          }
        }
        if (state && current()) {
          r.syncing = true;
          const result = await synchronize(tabId, state, r.toleranceMs, () => {
            const playback = host ? { ...r.state, buffering: false } : r.state;
            const position = positionAt(r.state, Date.now() + r.clock);
            const pauseKey = isPaused(playback)
              ? JSON.stringify([source, playback.pauseVersion, playback.seekVersion])
              : null;
            return {
              state: playback, position,
              explicitSeek: (r.state.seekVersion ?? 0) > r.appliedSeek,
              personalPaused: !host && r.personalPaused,
              snapToPause: r.snapToPause,
              pauseSeekAttempted: pauseKey !== null && r.pauseSeek === pauseKey,
              markPauseSeek() { r.pauseSeek = pauseKey; },
            };
          }, () => current() && !r.pauseIntent);
          if (current()) {
            if (!isPaused(r.state)) r.pauseSeek = null;
            r.snapToPause = false;
            if (result.seekVersion) r.appliedSeek = Math.max(r.appliedSeek, result.seekVersion);
            if (host) r.restore = false;
          }
        }
        if (live()) r.issue = null;
      } catch (error) {
        if (host ? live() : current()) r.issue = error.message;
      } finally {
        r.syncing = false;
        r.busy = false;
        if (r.queued) {
          r.queued = false;
          queueMicrotask(kick);
        }
      }
    }

    function connect() {
      if (!active()) return;
      const url = new URL("/ws", config.origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(url);
      r.socket = socket;
      let heartbeat;
      let presenceTimer;
      let eventTimer;
      let pendingEvents;
      let readingPresence = false;
      const send = data => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
      };
      const ping = () => send({ type: "ping", clientTime: Date.now() });
      function pollEvents(joinedAt) {
        const connected = () => active() && r.socket === socket && r.status === "connected";
        if (!connected()) return;
        pendingEvents ??= readEvents(tabId, joinedAt).then(events => {
          if (connected()) for (const event of events) r.observe(event);
        }).catch(() => {
          // A frame or tab can disappear during navigation.
        }).finally(() => { pendingEvents = null; });
        return pendingEvents;
      }

      async function reportPresence() {
        if (readingPresence || !active() || r.socket !== socket || r.status !== "connected") return;
        readingPresence = true;
        try {
          const [presence, { nickname }] = await Promise.all([samplePresence(tabId), preferences.get()]);
          if (active() && r.socket === socket) send({ type: "presence", nickname, presence });
        } catch {
          // A transient read error will be retried on the next sample.
        } finally {
          readingPresence = false;
        }
      }
      socket.addEventListener("open", async () => {
        const { nickname } = await preferences.get();
        if (!active() || socket.readyState !== WebSocket.OPEN) return;
        ping();
        send(config.room ? { type: "join", room: config.room, hostToken: config.hostToken, nickname, roster: true } :
          { type: "create", ...settings, nickname, roster: true });
        heartbeat = setInterval(ping, 15_000);
      });
      socket.addEventListener("message", event => {
        if (!active()) return;
        const msg = JSON.parse(event.data);
        if (msg.type === "pong") {
          r.clock = msg.serverTime - (Date.now() + msg.clientTime) / 2;
        }
        if (msg.type === "joined") {
          if ((config.mode ?? settings?.mode) === "shared" && msg.mode !== "shared") {
            r.status = "failed";
            r.issue = "Сервер не подтвердил режим «Совместно». Обновите сервер MarySync и создайте новую комнату.";
            void setRoomIcon(tabId, false);
            clearInterval(r.poll);
            socket.close();
            return;
          }
          r.role = msg.role;
          r.mode = msg.mode ?? "host";
          r.toleranceMs = msg.toleranceMs;
          r.state = msg.state;
          r.pauseChangedAt = performance.timeOrigin + performance.now();
          r.restore = msg.role === "host" && Boolean(msg.state);
          r.status = "connected";
          const joinedAt = Date.now();
          r.pollEvents = () => pollEvents(joinedAt);
          eventTimer = setInterval(r.pollEvents, eventPollMs);
          r.participants = msg.participants ?? null;
          r.participantId = msg.participantId ?? msg.participants?.at(-1)?.id;
          void setRoomIcon(tabId, true);
          if (r.participants) {
            presenceTimer = setInterval(() => void reportPresence(), presenceMs);
            void reportPresence();
          }
          r.retryMs = 1000;
          r.issue = null;
          config.room = msg.room;
          config.mode = r.mode;
          config.hostToken = msg.hostToken;
          void chrome.storage.session.set({ [roomKey(tabId)]: config });
          kick();
        }
        if (msg.type === "roster" && Array.isArray(msg.participants)) r.participants = msg.participants;
        if (msg.type === "state" && (!r.state || msg.state.version > r.state.version)) {
          const pauseChanged = msg.state.pauseVersion !== r.state?.pauseVersion;
          if (pauseChanged || sourceKey(r.state) !== sourceKey(msg.state)) {
            r.pauseChangedAt = performance.timeOrigin + performance.now();
            r.pausePending = null;
          }
          r.state = msg.state;
          if (!isPaused(r.state)) {
            r.pauseSeek = null;
            r.snapToPause = false;
          }
          if (r.role === "guest" || (r.mode === "shared" && pauseChanged)) kick();
        }
        if (msg.type === "pause-ack" && r.pausePending &&
            msg.version === r.pausePending.version && msg.paused === r.pausePending.paused) {
          r.pausePending = null;
          kick();
        }
        if (msg.type === "error") {
          r.issue = labels[msg.code] ?? "Сервер отклонил команду.";
          if (r.status !== "connected") {
            r.status = "failed";
            void setRoomIcon(tabId, false);
            clearInterval(r.poll);
            socket.close();
            void chrome.storage.session.remove(roomKey(tabId));
          }
        }
      });
      socket.addEventListener("close", () => {
        clearInterval(heartbeat);
        clearInterval(presenceTimer);
        clearInterval(eventTimer);
        if (r.socket === socket) r.pollEvents = null;
        r.pauseIntent = null;
        r.pausePending = null;
        if (!active() || r.status === "failed") return;
        if (!config.room && r.status === "connecting") {
          r.status = "failed";
          r.issue = "Не удалось подключиться к серверу. Проверьте адрес и доступность.";
          clearInterval(r.poll);
          return;
        }
        r.status = "reconnecting";
        r.retryTimer = setTimeout(connect, r.retryMs);
        r.retryMs = Math.min(r.retryMs * 2, 15_000);
      });
    }

    r.poll = setInterval(tick, pollMs);
    connect();
  }

  async function leave(tabId) {
    const r = rooms.get(tabId);
    if (r) {
      rooms.delete(tabId);
      clearInterval(r.poll);
      clearTimeout(r.retryTimer);
      r.socket?.close();
      void setRoomIcon(tabId, false);
    }
    await chrome.storage.session.remove(roomKey(tabId));
  }

  async function command({ tabId, command, value }) {
    await ready;
    if (command === "room-leave") {
      await leave(tabId);
      return null;
    }
    const r = rooms.get(tabId);
    if (command === "room-info") {
      if (!r) return null;
      return {
        role: r.role, status: r.status, issue: r.issue, toleranceMs: r.toleranceMs,
        mode: r.mode, personalPaused: r.personalPaused,
        buffering: Boolean(r.state?.buffering),
        participants: r.participants,
        participantId: r.participantId,
        invitation: r.config.room ? `${r.config.origin}/join#${r.config.room}` : null,
      };
    }
    if (r && r.status !== "failed") throw new Error("Сначала выйдите из текущей комнаты.");
    if (command === "room-create") {
      const server = value.server ?? (await preferences.get()).server;
      const url = serverURL(server, "Укажите полный адрес сервера, например https://marysync.4aik.tech.");
      if (!Number.isSafeInteger(value.toleranceMs) || value.toleranceMs < 0) {
        throw new Error("Укажите неотрицательное допустимое расхождение.");
      }
      const mode = value.mode ?? "host";
      if (!["host", "shared"].includes(mode)) throw new Error(labels.invalid_mode);
      start(tabId, { origin: url.origin }, { toleranceMs: value.toleranceMs, mode });
    } else if (command === "room-join") {
      start(tabId, joinConfig(value));
    }
    return null;
  }

  chrome.tabs.onRemoved.addListener(tabId => void ready.then(() => leave(tabId)));
  chrome.webNavigation.onCommitted.addListener(details => {
    if (details.frameId !== 0) return;
    void ready.then(() => {
      const r = rooms.get(details.tabId);
      if (r?.status === "connected" || (r?.status === "reconnecting" && r.config.room)) {
        void setRoomIcon(details.tabId, true);
      }
      if (details.transitionType === "reload" && r?.role === "host" && r.state) r.restore = true;
    });
  });
  return {
    command,
    observe(tabId, event) {
      void ready.then(() => rooms.get(tabId)?.observe(event));
    },
  };
}
