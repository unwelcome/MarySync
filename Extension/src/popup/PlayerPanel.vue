<script lang="ts">
import { defineComponent } from "vue";
import { request } from "./api.ts";
import { errorMessage } from "../shared/messages.ts";

export default defineComponent({
  props: { tabId: { type: Number, required: true } },
  data() {
    return {
      snapshot: "", status: "", failed: false, busy: false,
      players: [] as readonly { id: string; label: string }[],
    };
  },
  async mounted() {
    try {
      const [{ snapshot }, players] = await Promise.all([
        chrome.storage.session.get("snapshot"),
        request(this.tabId, "player-options", null),
      ]);
      if (snapshot) this.snapshot = JSON.stringify(snapshot, null, 2);
      this.players = players;
    } catch (error) {
      this.failed = true;
      this.status = errorMessage(error);
    }
  },
  methods: {
    async run(command: "capture" | "apply" | "seek" | "play" | "pause" | "open", player: string | null = null) {
      if (this.busy) return;
      this.busy = true;
      this.failed = false;
      this.status = "Выполняется…";
      try {
        if (command === "capture") {
          const snapshot = await request(this.tabId, command, null);
          this.snapshot = JSON.stringify(snapshot, null, 2);
          this.status = snapshot.time === null
            ? "Выбор сохранён. Запустите видео, чтобы записать таймкод."
            : "Состояние и таймкод сохранены.";
        } else if (command === "apply") {
          let value: unknown;
          try {
            value = JSON.parse(this.snapshot);
            if (!value || typeof value !== "object") throw new Error();
          } catch {
            throw new Error("Снимите состояние или вставьте снимок в формате JSON.");
          }
          this.status = await request(this.tabId, command, value);
        } else if (command === "seek") {
          const time = this.$refs.time as HTMLInputElement;
          this.status = await request(this.tabId, command, time.valueAsNumber);
        } else {
          this.status = await request(this.tabId, command, null, player);
        }
      } catch (error) {
        this.failed = true;
        this.status = errorMessage(error);
      } finally {
        this.busy = false;
      }
    },
  },
});
</script>

<template>
  <details>
    <summary>Управление плеером</summary>
    <div v-if="players.length" class="row">
      <button v-for="player in players" :key="player.id" :disabled="busy" type="button" @click="run('open', player.id)">{{ player.label }}</button>
    </div>
    <div class="row">
      <button type="button" :disabled="busy" @click="run('play')">Запустить</button>
      <button type="button" :disabled="busy" @click="run('pause')">Пауза</button>
    </div>
    <form class="row" @submit.prevent="run('seek')">
      <label>Таймкод, сек. <input ref="time" type="number" min="0" step="any" required></label>
      <button type="submit" :disabled="busy">Перейти</button>
    </form>
    <div class="row">
      <button type="button" :disabled="busy" @click="run('capture')">Снять состояние</button>
      <button type="button" :disabled="busy" @click="run('apply')">Применить снимок</button>
    </div>
    <label for="snapshot">Снимок состояния</label>
    <textarea id="snapshot" v-model="snapshot" rows="10" spellcheck="false"></textarea>
    <p id="status" :class="{ error: failed }" role="status">{{ status }}</p>
  </details>
</template>
