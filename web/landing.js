(() => {
  "use strict";
  if (!MiniHermesSession.load()) return;
  for (const container of document.querySelectorAll("[data-auth-actions]")) {
    const link = document.createElement("a");
    link.className = "button button-primary";
    link.href = "/app";
    link.textContent = "Mở ứng dụng"; 
    container.querySelector('a[href="/login"]')?.replaceWith(link);
  }
})();
