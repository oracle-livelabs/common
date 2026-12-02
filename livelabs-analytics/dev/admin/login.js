window.LiveLabsLoading.ready();
document.querySelector("#login").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  const status = document.querySelector("#status");
  const endLoading = window.LiveLabsLoading.begin("Signing in…");
  button.disabled = true;
  status.textContent = "Signing in…";
  try {
    const credentials = Object.fromEntries(new FormData(form));
    credentials.remember = form.elements.remember.checked;
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    form.reset();
    const allowed = new Set([
      "/admin/status-settings", "/admin/inventory", "/admin/inventory/author-contributor-gaps",
      "/admin/jenkins", "/admin/jenkins/history",
    ]);
    const requested = (new URLSearchParams(location.search).get("next") || location.pathname).replace(/\/$/, "");
    const defaultRoute = "/admin/status-settings";
    const jenkinsReport = requested.startsWith("/admin/jenkins/report/");
    location.replace(allowed.has(requested) || jenkinsReport ? requested : defaultRoute);
  } catch (error) {
    status.textContent = error.message;
    endLoading();
  } finally {
    button.disabled = false;
  }
});
