const snapshot = document.querySelector("#snapshot");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("button")];
const stored = await chrome.storage.session.get("snapshot");
if (stored.snapshot) snapshot.value = JSON.stringify(stored.snapshot, null, 2);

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
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const { result, error } = await chrome.runtime.sendMessage({ tabId: tab.id, command, player, value });
    if (error) throw new Error(error);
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
