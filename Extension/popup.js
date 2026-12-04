const snapshot = document.querySelector("#snapshot");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("details button")];
const stored = await chrome.storage.session.get(["snapshot", "lastServer"]);
if (stored.snapshot) snapshot.value = JSON.stringify(stored.snapshot, null, 2);
const server = document.querySelector("#server");
if (stored.lastServer) server.value = stored.lastServer;

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

async function request(command, value = null, player = null) {
  const { result, error } = await chrome.runtime.sendMessage({ tabId: tab.id, command, player, value });
  if (error) throw new Error(error);
  return result;
}

const roomForms = document.querySelector("#room-forms");
const roomActions = document.querySelector("#room-actions");
const roomStatus = document.querySelector("#room-status");
const roomError = document.querySelector("#room-error");
const copyInvite = document.querySelector("#copy-invite");
let invitation;
let copying = false;
let roomRequest = false;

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
    connected: `${info.role === "host" ? "Ведущий" : "Участник"} · допуск ${info.toleranceMs / 1000} сек.`,
    failed: "Подключение не установлено.",
  }[info.status] + (info.issue ? ` ${info.issue}` : "") : "";
  const roomText = info?.status === "connected" && info.buffering
    ? `${text} Ведущий загружает видео.` : text;
  if (!copying && roomText !== roomStatus.textContent) roomStatus.textContent = roomText;
}

async function changeRoom(command, value) {
  if (roomRequest) return;
  roomRequest = true;
  roomError.textContent = "";
  try {
    await request(command, value);
    if (command === "room-create") await chrome.storage.session.set({ lastServer: server.value });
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
  void changeRoom("room-create", { server: server.value, toleranceMs: Math.round(seconds * 1000) });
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
