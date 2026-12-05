const snapshot = document.querySelector("#snapshot");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("details button")];
const stored = await chrome.storage.session.get(["snapshot", "lastServer"]);
if (stored.snapshot) snapshot.value = JSON.stringify(stored.snapshot, null, 2);
const server = document.querySelector("#server");
const { roomServer } = await chrome.storage.local.get("roomServer");
server.value = roomServer || stored.lastServer || "https://marysync.4aik.tech";
const changeServer = document.querySelector("#change-server");
const serverEditor = document.querySelector("#server-editor");
changeServer.addEventListener("click", () => {
  serverEditor.hidden = !serverEditor.hidden;
  changeServer.setAttribute("aria-expanded", String(!serverEditor.hidden));
  if (!serverEditor.hidden) server.focus();
});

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
const roomActions = document.querySelector("#room-actions");
const roomStatus = document.querySelector("#room-status");
const roomError = document.querySelector("#room-error");
const copyInvite = document.querySelector("#copy-invite");
let invitation;
let copying = false;
let roomRequest = false;

function selectRoomTab(selected) {
  for (const button of roomTabs) {
    const active = button === selected;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    document.getElementById(button.getAttribute("aria-controls")).hidden = !active;
  }
  roomError.textContent = "";
}

for (const button of roomTabs) {
  button.addEventListener("click", () => selectRoomTab(button));
  button.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? roomTabs[0] :
      event.key === "End" ? roomTabs.at(-1) : roomTabs.find(tab => tab !== button);
    selectRoomTab(next);
    next.focus();
  });
}

async function refreshRoom() {
  if (roomRequest) return;
  const info = await request("room-info");
  if (roomRequest) return;
  invitation = info?.invitation;
  copyInvite.hidden = !invitation;
  roomForms.hidden = Boolean(info && info.status !== "failed");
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
    if (command === "room-create") await chrome.storage.local.set({ roomServer: server.value });
  } catch (error) {
    roomError.textContent = error.message;
  } finally {
    roomRequest = false;
    await refreshRoom();
  }
}

document.querySelector("#create-room").addEventListener("submit", event => {
  event.preventDefault();
  const seconds = document.querySelector("#tolerance").valueAsNumber;
  server.value = server.value.trim();
  void changeRoom("room-create", {
    server: server.value,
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
void pollRoom();
setInterval(pollRoom, 1000);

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
