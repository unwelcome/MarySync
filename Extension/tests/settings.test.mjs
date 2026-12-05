import assert from "node:assert/strict";
import test from "node:test";
import { createSettingsStore, defaultServer } from "../src/background/settings.ts";

test("automatic writes preserve independent settings and recover after invalid input", async () => {
  const stored = { nickname: "Initial", roomServer: "https://old.example", theme: "light" };
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => ({ ...stored }),
        set: async value => Object.assign(stored, value),
      },
      session: { get: async () => ({}) },
    },
  };
  const settings = createSettingsStore();
  await Promise.all([
    settings.save("nickname", "МойНик"),
    assert.rejects(settings.save("server", "https://")),
    settings.save("theme", "dark"),
    settings.save("server", defaultServer),
    settings.save("nickname", "МойНик42"),
  ]);
  assert.deepEqual(await createSettingsStore().get(), {
    nickname: "МойНик42", theme: "dark", server: defaultServer,
  });
});
