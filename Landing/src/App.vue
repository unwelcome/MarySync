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
  <header class="frame flex min-h-[78px] items-center justify-between border-b border-line max-[420px]:min-h-[66px]">
    <a class="inline-flex items-center gap-2.5 text-[1.25rem] font-[750]" href="#" aria-label="MarySync — в начало страницы">
      <img :src="logo" alt="" width="34" height="34" />
      MarySync
    </a>
    <button
      class="inline-flex cursor-pointer items-center gap-2.5 rounded-full border border-line bg-surface px-3.5 py-1.5 hover:border-accent"
      type="button"
      aria-label="Тёмная тема"
      :aria-pressed="theme === 'dark'"
      @click="toggleTheme"
    >
      <span class="text-[1.2rem] text-accent" aria-hidden="true">{{ theme === "dark" ? "☾" : "☀" }}</span>
      {{ theme === "dark" ? "Тёмная" : "Светлая" }}
    </button>
  </header>

  <main class="frame">
    <section
      class="grid grid-cols-[1.1fr_0.9fr] items-center gap-12 py-[74px] max-[780px]:grid-cols-1 max-[780px]:gap-8 max-[780px]:py-[46px]"
      aria-labelledby="hero-title"
    >
      <div>
        <p class="text-[.9rem] font-bold tracking-[.06em] text-accent uppercase">Расширение для Chrome и Edge</p>
        <h1 id="hero-title" class="mt-4 text-[clamp(2.6rem,6.2vw,5.25rem)] leading-[.99] font-[780] tracking-[-.065em]">
          Смотрите сериалы <span class="block text-accent">вместе</span>
        </h1>
        <p class="mt-[26px] max-w-[46ch] text-[1.12rem] text-muted">Создайте комнату, поделитесь приглашением и смотрите серии одновременно. MarySync синхронизирует паузу, запуск и таймкод.</p>
        <div class="mt-[30px] flex flex-wrap items-center gap-x-6 gap-y-4">
          <a
            class="rounded-[10px] bg-button px-5 py-[13px] font-bold text-white hover:bg-[#1844a8]"
            :href="archiveUrl"
            :download="`MarySync-${version}.zip`"
          >Скачать MarySync</a>
          <a class="font-[650] text-accent underline underline-offset-[.3em]" href="#install">Как установить</a>
        </div>
        <p class="mt-3 text-[.875rem] text-muted">Версия {{ version }} · ZIP-архив</p>
      </div>

      <div
        class="relative isolate aspect-[1.18] overflow-hidden rounded-3xl bg-[radial-gradient(ellipse_at_42%_27%,#215bbb,#0d2554_68%,#091a3e)] max-[780px]:max-w-[470px]"
        aria-hidden="true"
      >
        <div class="orbit -top-1/2 -left-[21%]"></div>
        <div class="orbit top-[43%] left-[36%]"></div>
        <div class="player top-[15%] left-[12%] -rotate-8">
          <div class="screen bg-[linear-gradient(145deg,#3972bb,#193776)]"><div class="play"></div></div>
          <div class="timeline"></div>
        </div>
        <div class="player top-[37%] left-[30%] rotate-7">
          <div class="screen bg-[linear-gradient(155deg,#5493f5,#224b9f_68%,#1a3f86)]"><div class="play"></div></div>
          <div class="timeline"></div>
        </div>
      </div>
    </section>

    <section id="install" class="scroll-mt-[18px] border-t border-line pt-7 pb-11" aria-labelledby="install-title">
      <h2 id="install-title" class="section-title">Как установить</h2>
      <ol class="steps mt-[22px] grid grid-cols-3 gap-[18px] max-[780px]:grid-cols-1 max-[780px]:gap-3" role="list">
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

    <section class="rounded-[14px] bg-wash px-[clamp(20px,4vw,42px)] py-[25px]" aria-labelledby="watch-title">
      <h2 id="watch-title" class="section-title">Начните просмотр</h2>
      <p class="mt-2 max-w-[75ch] text-muted">Откройте аниме на BorutoBase или YummyAnime. В расширении выберите «Создать» и отправьте ссылку друзьям. Участники вставляют ссылку во вкладке «Присоединиться» и нажимают «Войти».</p>
    </section>
  </main>

  <footer class="frame mt-11 border-t border-line py-5 text-muted">MarySync</footer>
</template>
