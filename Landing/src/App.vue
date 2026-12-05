<script lang="ts">
import { defineComponent } from "vue";
import logo from "../../Extension/public/icons/MarySyncLogo.png";
import manifest from "../../Extension/manifest.json";

type Theme = "light" | "dark";
const themeKey = "marysync-landing-theme";

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // The theme toggle also works if storage is unavailable.
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default defineComponent({
  data() {
    return {
      theme: initialTheme(),
      logo,
      version: manifest.version,
      archiveUrl: new URL(`${import.meta.env.BASE_URL}downloads/marysync.zip`, document.baseURI).href,
    };
  },
  watch: {
    theme: {
      immediate: true,
      handler(theme: Theme) {
        document.documentElement.dataset.theme = theme;
      },
    },
  },
  methods: {
    toggleTheme() {
      this.theme = this.theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(themeKey, this.theme);
      } catch {
        // Keep the selected theme for this page.
      }
    },
  },
});
</script>

<template>
  <header class="site-header frame">
    <a class="brand" href="#" aria-label="MarySync — в начало страницы">
      <img :src="logo" alt="" width="34" height="34" />
      MarySync
    </a>
    <button class="theme-toggle" type="button" aria-label="Тёмная тема" :aria-pressed="theme === 'dark'" @click="toggleTheme">
      <span class="theme-icon" aria-hidden="true">{{ theme === "dark" ? "☾" : "☀" }}</span>
      {{ theme === "dark" ? "Тёмная" : "Светлая" }}
    </button>
  </header>

  <main class="frame">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow">Расширение для Chrome и Edge</p>
        <h1 id="hero-title">Смотрите аниме <span>вместе.</span></h1>
        <p class="intro">Создайте комнату, поделитесь приглашением и смотрите одну серию на BorutoBase или YummyAnime. MarySync синхронизирует паузу, запуск и таймкод.</p>
        <div class="actions">
          <a class="download" :href="archiveUrl" :download="`MarySync-${version}.zip`">Скачать MarySync</a>
          <a class="instruction-link" href="#install">Как установить</a>
        </div>
        <p class="release">Версия {{ version }} · ZIP-архив</p>
      </div>

      <div class="hero-art" aria-hidden="true">
        <div class="orbit orbit-outer"></div>
        <div class="orbit orbit-inner"></div>
        <div class="player player-back">
          <div class="screen"><div class="play"></div></div>
          <div class="timeline"><i></i></div>
        </div>
        <div class="player player-front">
          <div class="screen"><div class="play"></div></div>
          <div class="timeline"><i></i></div>
        </div>
      </div>
    </section>

    <section id="install" class="guide" aria-labelledby="install-title">
      <h2 id="install-title">Как установить</h2>
      <ol class="steps">
        <li>
          <h3>Распакуйте архив</h3>
          <p>Скачайте ZIP и извлеките его в отдельную папку, где будет храниться расширение.</p>
        </li>
        <li>
          <h3>Откройте расширения</h3>
          <p>Введите <code>chrome://extensions</code> или <code>edge://extensions</code> в адресной строке. Включите «Режим разработчика».</p>
        </li>
        <li>
          <h3>Загрузите папку</h3>
          <p>Нажмите «Загрузить распакованное расширение» и выберите папку, в которой лежит <code>manifest.json</code>.</p>
        </li>
      </ol>
    </section>

    <section class="watch" aria-labelledby="watch-title">
      <h2 id="watch-title">Начните просмотр</h2>
      <p>Откройте аниме на BorutoBase или YummyAnime. В расширении выберите «Создать» и отправьте ссылку друзьям. Участники вставляют ссылку во вкладке «Присоединиться» и нажимают «Войти».</p>
    </section>
  </main>

  <footer class="frame site-footer">MarySync</footer>
</template>
