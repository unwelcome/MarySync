<script lang="ts">
import { defineComponent } from "vue";
import RoomPanel from "./RoomPanel.vue";
import SettingsPanel from "./SettingsPanel.vue";
import PlayerPanel from "./PlayerPanel.vue";

const tabs = [
  { id: "create", label: "Создать", panel: "create-room" },
  { id: "join", label: "Присоединиться", panel: "join-room" },
  { id: "settings", label: "Настройки", panel: "settings" },
] as const;

export default defineComponent({
  components: { RoomPanel, SettingsPanel, PlayerPanel },
  props: { tabId: { type: Number, required: true } },
  data() {
    return { selected: "join" as typeof tabs[number]["id"], tabs };
  },
  methods: {
    moveTab(event: KeyboardEvent, index: number) {
      let next;
      switch (event.key) {
        case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
        case "ArrowRight": next = (index + 1) % tabs.length; break;
        case "Home": next = 0; break;
        case "End": next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      this.selected = tabs[next].id;
      document.getElementById(`tab-${this.selected}`)?.focus();
    },
  },
});
</script>

<template>
  <h1>MarySync</h1>
  <div class="row room-tabs" role="tablist" aria-label="Действие с комнатой">
    <button
      v-for="(tab, index) in tabs"
      :id="`tab-${tab.id}`"
      :key="tab.id"
      type="button"
      role="tab"
      :aria-selected="selected === tab.id"
      :aria-controls="tab.panel"
      :tabindex="selected === tab.id ? 0 : -1"
      @click="selected = tab.id"
      @keydown="moveTab($event, index)"
    >{{ tab.label }}</button>
  </div>
  <RoomPanel v-show="selected !== 'settings'" :tab-id="tabId" :selected="selected" />
  <SettingsPanel v-show="selected === 'settings'" :tab-id="tabId" />
  <PlayerPanel v-show="selected !== 'settings'" :tab-id="tabId" />
</template>
