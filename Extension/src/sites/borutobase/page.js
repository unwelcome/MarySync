// These functions are passed to chrome.scripting and run in the target document.
export function borutoPage(player, activate) {
  const activePlayer = () => document.querySelector(".player-block.active")?.id;
  const id = player === "kodik" ? "player-alt" : "player-online";
  if (activate && activePlayer() !== id) {
    const button = document.querySelector(
      player === "kodik" ? ".player-btn[onclick*=alt]" : ".player-btn[onclick*=online]",
    );
    if (!button) return false;
    button.click();
  }
  return {
    active: { "player-alt": "kodik", "player-online": "videohub" }[activePlayer()] ?? null,
    frames: [...document.querySelectorAll("#player-alt iframe[src]")]
      .map(frame => frame.src)
      .filter(src => new URL(src).hostname === "kodikplayer.com"),
    videoHubFrames: [...(document.querySelector("#player-online video-player")?.shadowRoot
      ?.querySelectorAll("iframe[src]") ?? [])].map(frame => frame.src),
  };
}

