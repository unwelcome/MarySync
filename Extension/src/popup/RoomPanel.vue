<script lang="ts">
import { defineComponent } from "vue";
import { request } from "./api.ts";
import { errorMessage, type RoomInfo, type Mode } from "../shared/messages.ts";

export default defineComponent({
  props: { tabId: { type: Number, required: true }, selected: { type: String, required: true } },
  data() {
    return {
      info: null as RoomInfo | null, mode: "host" as Mode, invite: "", roomError: "",
      copying: false, busy: false, polling: false, revision: 0,
      pollTimer: undefined as number | undefined, copyTimer: undefined as number | undefined,
    };
  },
  computed: {
    active() { return !!this.info && this.info.status !== "failed"; },
    showParticipants() {
      return this.info?.status === "connected" || (this.info?.status === "reconnecting" && !!this.info.participants);
    },
    participants() {
      const list = [...(this.info?.participants ?? [])];
      if (this.info?.mode === "host") list.sort((a, b) => Number(b.role === "host") - Number(a.role === "host"));
      return list;
    },
    status(): string {
      if (this.copying) return "Ссылка скопирована.";
      const info = this.info;
      if (!info) return "";
      const messages = {
        connecting: "Подключение…",
        reconnecting: "Связь потеряна. Восстанавливаем подключение…",
        connected: info.mode === "shared" ? "Совместно" :
          `Ведущий и зрители · ${info.role === "host" ? "Ведущий" : "Зритель"}`,
        failed: "Подключение не установлено.",
      };
      const text = messages[info.status] + (info.issue ? ` ${info.issue}` : "");
      if (info.status !== "connected") return text;
      return `${text} · допуск ${(info.toleranceMs ?? 0) / 1000} сек.` +
        (info.personalPaused ? " · Личная пауза" : "") +
        (info.buffering ? " Буферизация видео." : "");
    },
  },
  watch: {
    selected() { this.roomError = ""; },
  },
  mounted() {
    void this.poll();
    this.pollTimer = window.setInterval(this.poll, 500);
  },
  beforeUnmount() {
    window.clearInterval(this.pollTimer);
    window.clearTimeout(this.copyTimer);
  },
  methods: {
    async poll() {
      if (this.busy || this.polling) return;
      const revision = this.revision;
      this.polling = true;
      try {
        const info = await request(this.tabId, "room-info", null);
        if (revision === this.revision) this.info = info;
      } catch (error) {
        if (revision === this.revision) this.roomError = errorMessage(error);
      } finally {
        this.polling = false;
      }
    },
    async change(operation: () => Promise<null>) {
      if (this.busy) return;
      this.revision++;
      this.busy = true;
      this.roomError = "";
      try {
        await operation();
      } catch (error) {
        this.roomError = errorMessage(error);
      } finally {
        this.busy = false;
        await this.poll();
      }
    },
    create() {
      const tolerance = this.$refs.tolerance as HTMLInputElement;
      return this.change(() => request(this.tabId, "room-create", {
        toleranceMs: Math.round(tolerance.valueAsNumber * 1000), mode: this.mode,
      }));
    },
    join() { return this.change(() => request(this.tabId, "room-join", this.invite)); },
    leave() { return this.change(() => request(this.tabId, "room-leave", null)); },
    async copy() {
      const invitation = this.info?.invitation;
      if (!invitation) return;
      try {
        await navigator.clipboard.writeText(invitation);
        this.copying = true;
        window.clearTimeout(this.copyTimer);
        this.copyTimer = window.setTimeout(() => { this.copying = false; }, 1800);
      } catch {
        this.roomError = invitation;
      }
    },
    formatTime(seconds: number | null) {
      if (seconds === null || !Number.isInteger(seconds)) return "—";
      const hours = Math.floor(seconds / 3600);
      const padded = (value: number) => String(value).padStart(2, "0");
      return [hours || null, padded(Math.floor(seconds / 60) % 60), padded(seconds % 60)]
        .filter(value => value !== null).join(":");
    },
  },
});
</script>

<template>
  <section aria-label="Комната совместного просмотра">
    <form v-show="!active && selected === 'create'" id="create-room" role="tabpanel" aria-labelledby="tab-create" @submit.prevent="create">
      <label>Режим комнаты
        <select v-model="mode">
          <option value="host">Ведущий и зрители</option>
          <option value="shared">Совместно</option>
        </select>
      </label>
      <div class="row">
        <label>Допуск, сек. <input ref="tolerance" type="number" min="0" step="0.001" required></label>
        <button type="submit" :disabled="busy">Создать комнату</button>
      </div>
    </form>
    <form v-show="!active && selected === 'join'" id="join-room" role="tabpanel" aria-labelledby="tab-join" @submit.prevent="join">
      <label>Ссылка-приглашение <input v-model="invite" inputmode="url" spellcheck="false" required></label>
      <button type="submit" :disabled="busy">Войти</button>
    </form>
    <div v-if="info" class="row">
      <button v-if="info.invitation" type="button" @click="copy">Скопировать ссылку</button>
      <button id="leave-room" type="button" :disabled="busy" @click="leave">Выйти</button>
    </div>
    <p id="room-status" role="status">{{ status }}</p>
    <p id="room-error" role="alert">{{ roomError }}</p>
    <section v-if="showParticipants" aria-labelledby="participants-heading">
      <h2 id="participants-heading">Участники</h2>
      <ul v-if="info?.participants" id="participant-list">
        <li v-for="member in participants" :key="member.id">
          <div class="participant-name">
            <span v-if="info.mode === 'host' && member.role === 'host'" class="participant-icon" role="img" aria-label="Ведущий">👑</span>
            <strong>{{ member.nickname }}{{ member.id === info.participantId ? " (Вы)" : "" }}</strong>
          </div>
          <div class="participant-meta">
            <span>Сезон: {{ member.presence.season || "—" }}</span>
            <span>Серия: {{ member.presence.episode || "—" }}</span>
            <span>Время: {{ formatTime(member.presence.time) }}</span>
            <span class="participant-icon" role="img" :aria-label="member.presence.paused === false ? 'Воспроизведение' : member.presence.paused ? 'Пауза' : 'Ожидает видео'">{{ member.presence.paused === false ? "▶" : "⏸" }}</span>
          </div>
        </li>
      </ul>
      <p v-else class="field-hint">Для списка участников обновите сервер MarySync.</p>
    </section>
  </section>
</template>
