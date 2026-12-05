<script lang="ts">
import { defineComponent } from "vue";
import { defaultServer } from "../shared/models.ts";
import { request } from "./api.ts";
import { errorMessage, type Setting, type Settings } from "../shared/messages.ts";

export default defineComponent({
  props: { tabId: { type: Number, required: true } },
  data() {
    return {
      profile: { nickname: "", server: "", theme: "light" } as Settings,
      errors: { nickname: "", server: "", theme: "" },
      revisions: { nickname: 0, server: 0, theme: 0 },
      ready: false,
    };
  },
  watch: {
    "profile.theme": {
      immediate: true,
      handler(theme: Settings["theme"]) { document.documentElement.dataset.theme = theme; },
    },
  },
  async mounted() {
    try {
      this.profile = await request(this.tabId, "settings-get", null);
      this.ready = true;
    } catch (error) {
      this.errors.nickname = errorMessage(error);
    }
  },
  methods: {
    async save(field: Setting, value: string) {
      const revision = ++this.revisions[field];
      try {
        const saved = await request(this.tabId, "settings-save", { field, value });
        if (revision !== this.revisions[field]) return;
        this.errors[field] = "";
        if (field === "server" && document.activeElement !== this.$refs.server) this.profile.server = saved;
      } catch (error) {
        if (revision === this.revisions[field]) this.errors[field] = errorMessage(error);
      }
    },
    resetServer() {
      this.profile.server = defaultServer;
      void this.save("server", defaultServer);
    },
  },
});
</script>

<template>
  <div id="settings" role="tabpanel" aria-labelledby="tab-settings">
    <label>Ник <input v-model="profile.nickname" :disabled="!ready" :aria-invalid="!!errors.nickname" autocomplete="off" spellcheck="false" aria-describedby="nickname-hint nickname-error" @input="save('nickname', ($event.target as HTMLInputElement).value)"></label>
    <p id="nickname-hint" class="field-hint">2–20 символов. Латиница, кириллица и цифры.</p>
    <p id="nickname-error" class="settings-error" role="status">{{ errors.nickname }}</p>
    <label for="server">Адрес сервера</label>
    <div class="server-field">
      <input id="server" ref="server" v-model="profile.server" :disabled="!ready" :aria-invalid="!!errors.server" inputmode="url" spellcheck="false" aria-describedby="server-error" @input="save('server', ($event.target as HTMLInputElement).value)">
      <button id="reset-server" type="button" aria-label="Сбросить адрес сервера" title="Сбросить адрес сервера" :disabled="!ready" @click="resetServer">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 11a9 9 0 1 1 2.6 6.4M3 5v6h6" />
        </svg>
      </button>
    </div>
    <p id="server-error" class="settings-error" role="status">{{ errors.server }}</p>
    <label>Тема
      <select v-model="profile.theme" :disabled="!ready" :aria-invalid="!!errors.theme" aria-describedby="theme-error" @change="save('theme', ($event.target as HTMLSelectElement).value)">
        <option value="light">Светлая</option>
        <option value="dark">Тёмная</option>
      </select>
    </label>
    <p id="theme-error" class="settings-error" role="status">{{ errors.theme }}</p>
  </div>
</template>
