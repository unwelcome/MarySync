const defaultServer = "https://marysync.4aik.tech";

export function serverURL(value, invalidMessage) {
  let url;
  try {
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

function validNickname(value) {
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
  let current;
  let themeWrites = Promise.resolve();
  const ready = Promise.all([chrome.storage.local.get(keys), chrome.storage.session.get("lastServer")])
    .then(async ([saved, session]) => {
      current = {
        nickname: validNickname(saved.nickname) ? saved.nickname : randomNickname(),
        server: saved.roomServer || session.lastServer || defaultServer,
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
    async save(value) {
      await ready;
      if (!validNickname(value.nickname)) {
        throw new Error("Ник должен содержать от 2 до 20 букв латиницы, кириллицы или цифр.");
      }
      const server = serverURL(value.server, "Укажите полный адрес сервера, например https://marysync.4aik.tech.").origin;
      await chrome.storage.local.set({ nickname: value.nickname, roomServer: server });
      current = { ...current, nickname: value.nickname, server };
      return current;
    },
    setTheme(theme) {
      if (!["light", "dark"].includes(theme)) return Promise.reject(new Error("Выберите тему расширения."));
      const saved = themeWrites.then(async () => {
        await ready;
        await chrome.storage.local.set({ theme });
        current = { ...current, theme };
      });
      themeWrites = saved.catch(() => {});
      return saved;
    },
  };
}
