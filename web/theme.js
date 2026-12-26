// Apply the saved preference before the first paint, including public pages.
(() => {
  const key = "hermes.theme";
  const root = document.documentElement;
  function readPreference() {
    try { return localStorage.getItem(key) === "dark"; }
    catch { return false; }
  }
  function paint(dark) {
    root.dataset.theme = dark ? "dark" : "light";
    const menu = document.getElementById("toggle-theme");
    const rail = document.getElementById("rail-theme");
    if (menu) menu.textContent = dark ? "Giao diện sáng" : "Giao diện tối";
    if (rail) {
      rail.title = dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối";
      rail.setAttribute("aria-label", rail.title);
    }
  }
  function toggle() {
    paint(root.dataset.theme !== "dark");
    try { localStorage.setItem(key, root.dataset.theme); } catch {}
  }
  paint(readPreference());
  document.addEventListener("DOMContentLoaded", () => {
    paint(readPreference());
    for (const id of ["toggle-theme", "rail-theme"]) {
      document.getElementById(id)?.addEventListener("click", toggle);
    }
  });
  window.addEventListener("storage", event => {
    if (event.key === key) paint(readPreference());
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) paint(readPreference());
  });
})();
