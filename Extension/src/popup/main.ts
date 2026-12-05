import { createApp } from "vue";
import App from "./App.vue";
import "./style.css";

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error("Не удалось определить активную вкладку.");
  createApp(App, { tabId: tab.id }).mount("#app");
}

void start().catch(error => {
  const root = document.getElementById("app");
  if (root) root.textContent = error.message;
});
