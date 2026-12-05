import { defaultServer } from "./settings.js";

const snapshot = document.querySelector("#snapshot");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("details button")];
const stored = await chrome.storage.session.get("snapshot");
if (stored.snapshot) snapshot.value = JSON.stringify(stored.snapshot, null, 2);

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab.url?.startsWith("https://old.yummyani.me/")) {
  document.querySelector('[data-command="open"]').parentElement.hidden = true;
}

async function request(command, value = null, player = null) {
  const { result, error } = await chrome.runtime.sendMessage({ tabId: tab.id, command, player, value });
  if (error) throw new Error(error);
  return result;
}

const roomForms = document.querySelector("#room-forms");
const roomTabs = [...roomForms.querySelectorAll('[role="tab"]')];
const roomSummary = document.querySelector("#room-summary");
const roomActions = document.querySelector("#room-actions");
const roomStatus = document.querySelector("#room-status");
const roomError = document.querySelector("#room-error");
const copyInvite = document.querySelector("#copy-invite");
const nickname = document.querySelector("#nickname");
const server = document.querySelector("#server");
const theme = document.querySelector("#theme");
const resetServer = document.querySelector("#reset-server");
const participants = document.querySelector("#participants");
const participantList = document.querySelector("#participant-list");
const participantsMessage = document.querySelector("#participants-message");
let selectedTab = document.querySelector("#tab-join");
let roomActive = false;
let rosterKey;
let invitation;
let copying = false;
let roomRequest = false;

function renderPanels() {
  for (const button of roomTabs) {
    const active = button === selectedTab;
    const settings = button.id === "tab-settings";
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    document.getElementById(button.getAttribute("aria-controls")).hidden = !active || (roomActive && !settings);
  }
  const showSettings = selectedTab.id === "tab-settings";
  roomSummary.hidden = showSettings;
  document.querySelector("details").hidden = showSettings;
}

function selectRoomTab(selected) {
  selectedTab = selected;
  renderPanels();
  roomError.textContent = "";
}

for (const button of roomTabs) {
  button.addEventListener("click", () => selectRoomTab(button));
  button.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const offset = event.key === "ArrowLeft" ? -1 : 1;
    const index = (roomTabs.indexOf(button) + offset + roomTabs.length) % roomTabs.length;
    const next = event.key === "Home" ? roomTabs[0] :
      event.key === "End" ? roomTabs.at(-1) : roomTabs[index];
    selectRoomTab(next);
    next.focus();
  });
}

function showProfile(value) {
  nickname.value = value.nickname;
  server.value = value.server;
}

function showTheme(value) {
  theme.value = value;
  document.documentElement.dataset.theme = value;
}

function formatTime(seconds) {
  if (!Number.isInteger(seconds)) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const padded = value => String(value).padStart(2, "0");
  return [hours || null, padded(minutes), padded(seconds % 60)].filter(value => value !== null).join(":");
}

function participantIcon(symbol, label) {
  const icon = document.createElement("span");
  icon.className = "participant-icon";
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", label);
  icon.textContent = symbol;
  return icon;
}

function renderParticipants(info) {
  const visible = info?.status === "connected" || (info?.status === "reconnecting" && info.participants);
  participants.hidden = !visible;
  if (!visible) return;
  const members = info.participants;
  participantsMessage.hidden = Array.isArray(members);
  participantsMessage.textContent = members ? "" : "Для списка участников обновите сервер MarySync.";
  const key = JSON.stringify([info.mode, info.participantId, members]);
  if (key === rosterKey) return;
  rosterKey = key;
  const list = [...(members ?? [])];
  if (info.mode === "host") list.sort((a, b) => Number(b.role === "host") - Number(a.role === "host"));
  participantList.replaceChildren(...list.map(member => {
    const li = document.createElement("li");
    const label = document.createElement("div");
    label.className = "participant-name";
    if (info.mode === "host" && member.role === "host") label.append(participantIcon("👑", "Ведущий"));
    const name = document.createElement("strong");
    name.textContent = member.id === info.participantId ? `${member.nickname} (Вы)` : member.nickname;
    label.append(name);

    const meta = document.createElement("div");
    meta.className = "participant-meta";
    const { season, episode, time, paused } = member.presence;
    for (const value of [`Сезон: ${season || "—"}`, `Серия: ${episode || "—"}`, `Время: ${formatTime(time)}`]) {
      const field = document.createElement("span");
      field.textContent = value;
      meta.append(field);
    }
    meta.append(participantIcon(paused === false ? "▶" : "⏸",
      paused === false ? "Воспроизведение" : paused === true ? "Пауза" : "Ожидает видео"));
    li.append(label, meta);
    return li;
  }));
}

async function refreshRoom() {
  if (roomRequest) return;
  const info = await request("room-info");
  if (roomRequest) return;
  invitation = info?.invitation;
  copyInvite.hidden = !invitation;
  roomActive = Boolean(info && info.status !== "failed");
  renderPanels();
  renderParticipants(info);
  roomActions.hidden = !info;
  const text = info ? {
    connecting: "Подключение…",
    reconnecting: "Связь потеряна. Восстанавливаем подключение…",
    connected: info.mode === "shared" ? "Совместно" :
      `Ведущий и зрители · ${info.role === "host" ? "Ведущий" : "Зритель"}`,
    failed: "Подключение не установлено.",
  }[info.status] + (info.issue ? ` ${info.issue}` : "") : "";
  const roomText = info?.status === "connected"
    ? `${text} · допуск ${info.toleranceMs / 1000} сек.` +
      (info.personalPaused ? " · Личная пауза" : "") +
      (info.buffering ? " Буферизация видео." : "")
    : text;
  if (!copying && roomText !== roomStatus.textContent) roomStatus.textContent = roomText;
}

async function changeRoom(command, value) {
  if (roomRequest) return;
  roomRequest = true;
  roomError.textContent = "";
  try {
    await request(command, value);
  } catch (error) {
    roomError.textContent = error.message;
  } finally {
    roomRequest = false;
    await pollRoom();
  }
}

for (const field of [nickname, server, theme]) {
  const errorLabel = document.getElementById(`${field.id}-error`);
  let latest;
  const save = () => {
    const value = field.value;
    if (field === theme) showTheme(value);
    const pending = request("settings-save", { field: field.id, value });
    latest = pending;
    pending.then(saved => {
      if (latest !== pending) return;
      errorLabel.textContent = "";
      field.removeAttribute("aria-invalid");
      if (field === server && document.activeElement !== server) field.value = saved;
    }, error => {
      if (latest !== pending) return;
      field.setAttribute("aria-invalid", "true");
      errorLabel.textContent = error.message;
    });
  };
  field.addEventListener(field === theme ? "change" : "input", save);
}

resetServer.addEventListener("click", () => {
  server.value = defaultServer;
  server.dispatchEvent(new Event("input"));
});

document.querySelector("#create-room").addEventListener("submit", event => {
  event.preventDefault();
  const seconds = document.querySelector("#tolerance").valueAsNumber;
  void changeRoom("room-create", {
    toleranceMs: Math.round(seconds * 1000),
    mode: document.querySelector("#room-mode").value,
  });
});
document.querySelector("#join-room").addEventListener("submit", event => {
  event.preventDefault();
  void changeRoom("room-join", document.querySelector("#invite").value);
});
document.querySelector("#leave-room").addEventListener("click", () => void changeRoom("room-leave"));
copyInvite.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(invitation);
    copying = true;
    roomStatus.textContent = "Ссылка скопирована.";
    setTimeout(() => { copying = false; }, 1800);
  } catch {
    roomError.textContent = invitation;
  }
});
const pollRoom = () => refreshRoom().catch(error => { roomError.textContent = error.message; });
void request("settings-get").then(value => {
  showProfile(value);
  showTheme(value.theme);
  for (const field of [nickname, server, resetServer, theme]) field.disabled = false;
}).catch(error => {
  document.querySelector("#nickname-error").textContent = error.message;
});
void pollRoom();
setInterval(pollRoom, 500);

async function run(command, player) {
  buttons.forEach(button => { button.disabled = true; });
  status.classList.remove("error");
  status.textContent = "Выполняется…";
  try {
    let value = null;
    if (command === "apply") {
      try {
        value = JSON.parse(snapshot.value);
        if (!value || typeof value !== "object") throw new Error();
      } catch {
        throw new Error("Снимите состояние или вставьте снимок в формате JSON.");
      }
    }
    if (command === "seek") value = document.querySelector("#time").valueAsNumber;
    const result = await request(command, value, player);
    if (command === "capture") {
      snapshot.value = JSON.stringify(result, null, 2);
      status.textContent = result.time === null
        ? "Выбор сохранён. Запустите видео, чтобы записать таймкод."
        : "Состояние и таймкод сохранены.";
    } else {
      status.textContent = result;
    }
  } catch (error) {
    status.classList.add("error");
    status.textContent = error.message;
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

for (const button of buttons.filter(button => button.dataset.command)) {
  button.addEventListener("click", () => run(button.dataset.command, button.dataset.player));
}
document.querySelector("#seek-form").addEventListener("submit", event => {
  event.preventDefault();
  run("seek");
});
