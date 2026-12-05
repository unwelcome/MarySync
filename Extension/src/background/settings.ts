import type { Settings, Setting } from "../shared/messages.ts";
import { defaultServer } from "../shared/models.ts";

export { defaultServer };

export function serverURL(value: unknown, invalidMessage: string) {
  let url;
  try {
    if (typeof value !== "string") throw new Error(invalidMessage);
    url = new URL(value.trim());
  } catch {
    throw new Error(invalidMessage);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password) {
    throw new Error("Укажите HTTPS-адрес сервера. HTTP доступен для localhost.");
  }
  return url;
}

function validNickname(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const letters = [...value];
  return letters.length >= 2 && letters.length <= 20 && letters.every(char =>
    /^[0-9]$/.test(char) || /^\p{L}$/u.test(char) && /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(char),
  );
}

function randomNickname() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  return [...crypto.getRandomValues(new Uint32Array(6))]
    .map(number => alphabet[number % alphabet.length]).join("");
}

export function createSettingsStore() {
  const keys = ["nickname", "roomServer", "theme"];
  let current: Settings;
  let writes: Promise<unknown> = Promise.resolve();
  const ready = Promise.all([chrome.storage.local.get(keys), chrome.storage.session.get("lastServer")])
    .then(async ([saved, session]) => {
      const server = [saved.roomServer, session.lastServer].find(value => typeof value === "string" && value.length > 0);
      current = {
        nickname: validNickname(saved.nickname) ? saved.nickname : randomNickname(),
        server: typeof server === "string" ? server : defaultServer,
        theme: saved.theme === "dark" ? "dark" : "light",
      };
      if (current.nickname !== saved.nickname) {
        await chrome.storage.local.set({ nickname: current.nickname });
      }
    });

  return {
    async get() {
      await ready;
      return current;
    },
    save(field: Setting, value: string) {
      const saved = writes.then(async () => {
        await ready;
        switch (field) {
          case "nickname":
            if (!validNickname(value)) {
              throw new Error("Ник должен содержать от 2 до 20 букв латиницы, кириллицы или цифр.");
            }
            break;
          case "server":
            value = serverURL(value, `Укажите полный адрес сервера, например ${defaultServer}.`).origin;
            break;
          case "theme":
            if (!["light", "dark"].includes(value)) throw new Error("Выберите тему расширения.");
            break;
          default:
            throw new Error("Неизвестная настройка.");
        }
        if (current[field] !== value) {
          await chrome.storage.local.set({ [field === "server" ? "roomServer" : field]: value });
          current = { ...current, [field]: value };
        }
        return value;
      });
      writes = saved.catch(() => undefined);
      return saved;
    },
  };
}
