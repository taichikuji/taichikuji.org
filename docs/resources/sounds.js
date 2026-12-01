// A small optional nod to the original site. Never play audio without opt-in.
const toggle = document.querySelector(".sound-toggle");
const storageKey = "taichikuji-sound";
let enabled = false;
let clickSound;
let scrollSound;
let scrollTimer;
const base = new URL("db/", document.currentScript.src);

try {
  enabled = localStorage.getItem(storageKey) === "on";
} catch {
  // Audio still works for this page when storage is unavailable.
}

function syncToggle() {
  toggle.setAttribute("aria-pressed", String(enabled));
  toggle.querySelector("span").textContent = enabled ? ": on" : ": off";
}

function play(name) {
  if (!enabled) return;
  const sound = name === "click"
    ? (clickSound ??= new Audio(new URL("click.mp3", base)))
    : (scrollSound ??= new Audio(new URL("scroll.mp3", base)));
  sound.currentTime = 0;
  sound.play().catch(() => {});
}

if (toggle) {
  toggle.hidden = false;
  syncToggle();
  toggle.addEventListener("click", () => {
    enabled = !enabled;
    syncToggle();
    try {
      localStorage.setItem(storageKey, enabled ? "on" : "off");
    } catch {
      // The preference remains valid for the current page.
    }
    if (enabled) play("click");
    else {
      clearTimeout(scrollTimer);
      clickSound?.pause();
      scrollSound?.pause();
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) play("click");
  });
  window.addEventListener("scroll", () => {
    if (!enabled) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => play("scroll"), 66);
  }, { passive: true });
}
