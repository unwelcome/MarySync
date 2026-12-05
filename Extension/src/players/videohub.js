export async function videoHub(command, value) {
  const player = document.querySelector("video-player");
  const api = player?.api;
  const state = api?.getState?.();
  if (!state?.currentVoice) return null;

  if (command === "read") {
    return {
      selection: {
        season: state.currentSeason ? String(state.currentSeason.name) : null,
        episode: state.currentEpisode ? String(state.currentEpisode.name) : null,
        voice: String(state.currentVoice.name),
      },
      duration: api.getDuration() || 0,
      time: api.getCurrentTime() || 0,
      paused: !api.isPlaying(),
      buffering: state.isShowAdPlayer || ["buffering", "waiting", "stalled"].includes(state.state),
      sampledAt: Date.now(),
      ready: Boolean(state.isIframePlayerInit && !state.isShowAdPlayer && api.getDuration() > 0),
    };
  }
  if (command === "checkSource") {
    const season = value.season === null ? null :
      state.seasons?.[value.season] ??
      (String(state.currentSeason?.name) === value.season ? state.currentSeason : null);
    if (value.season !== null && !season) return { error: `Сезон «${value.season}» недоступен в VideoHub.` };
    const episode = value.episode === null ? null : season?.episodes?.[value.episode] ??
      (season === state.currentSeason && String(state.currentEpisode?.name) === value.episode
        ? state.currentEpisode : null);
    if (value.episode !== null && !episode) return { error: `Серия «${value.episode}» недоступна в сезоне «${value.season}» в VideoHub.` };
    const voices = episode ? episode.voices : state.voices;
    if (value.voice !== null && voices && !Object.hasOwn(voices, value.voice)) {
      return { error: `Перевод «${value.voice}» недоступен для этой серии в VideoHub.` };
    }
    return { ok: true };
  }
  if (command === "season") {
    if (!state.seasons?.[value]) return { error: "Сезон недоступен в VideoHub." };
    api.selectSeason(value);
  }
  if (command === "episode") {
    if (!state.currentSeason?.episodes?.[value]) return { error: "Серия недоступна в VideoHub." };
    api.selectEpisode(value);
  }
  if (command === "voice") {
    const voice = player.navigationController?.resolveVoice(value);
    if (!voice) return { error: `Перевод «${value}» недоступен для этой серии в VideoHub.` };
    player.setVoice(voice, api.isPlaying());
  }
  if (command === "play") api.play();
  if (command === "pause") api.pause();
  if (command === "seek") api.setCurrentTime(value);
  return { ok: true };
}

