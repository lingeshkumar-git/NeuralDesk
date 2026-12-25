// ==========================================================================
// Shared UI behaviour that runs on every page
// ==========================================================================

const THEME_KEY = "neuraldesk-theme";

/**
 * Applies a theme to <html>. "system" follows the operating system setting.
 * The value is cached in localStorage only as a UI preference (not for auth).
 */
export function applyTheme(theme) {
  const root = document.documentElement;
  let resolved = theme;

  if (theme === "system") {
    const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
    resolved = prefersLight ? "light" : "dark";
  }

  root.setAttribute("data-theme", resolved);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage may be blocked (private mode). The theme still applies this session.
  }
}

function loadCachedTheme() {
  try {
    return localStorage.getItem(THEME_KEY) || "system";
  } catch {
    return "system";
  }
}

/**
 * Shows a short message in the corner of the screen.
 * type: "success" | "error" | "info"
 */
export function showToast(message, type = "info", duration = 4000) {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add("is-leaving");
    setTimeout(() => toast.remove(), 250);
  }, duration);
}

/**
 * Turns a button into a loading state and returns a function to end it.
 */
export function setButtonLoading(button, isLoading) {
  if (!button) return;
  button.classList.toggle("is-loading", isLoading);
  button.disabled = isLoading;
  button.setAttribute("aria-busy", String(isLoading));
}

/**
 * Formats a timestamp for chat messages, for example "14:32" or "Mar 5, 14:32".
 */
export function formatTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();

  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return time;

  const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

function setupMobileNav() {
  const toggle = document.getElementById("nav-toggle");
  const links = document.getElementById("nav-links");
  const actions = document.querySelector(".nav-actions");
  if (!toggle || !links || !actions) return;

  toggle.addEventListener("click", () => {
    const isOpen = links.classList.toggle("open");
    actions.classList.toggle("open", isOpen);
    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-label", isOpen ? "Close menu" : "Open menu");
  });

  // Close the menu when a link is chosen
  links.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      links.classList.remove("open");
      actions.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    });
  });
}

function setupSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener("click", (event) => {
      const target = document.querySelector(anchor.getAttribute("href"));
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
}

function setupPasswordToggles() {
  document.querySelectorAll(".toggle-password").forEach((button) => {
    button.addEventListener("click", () => {
      const input = button.closest(".input-wrap")?.querySelector("input");
      if (!input) return;

      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      button.setAttribute("aria-pressed", String(!showing));
      button.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  });
}

function setupYear() {
  const year = document.getElementById("current-year");
  if (year) year.textContent = String(new Date().getFullYear());
}

// Keep "system" theme in sync if the OS setting changes while the page is open
function watchSystemTheme() {
  const query = window.matchMedia("(prefers-color-scheme: light)");
  query.addEventListener("change", () => {
    if (loadCachedTheme() === "system") applyTheme("system");
  });
}

// ---------- Start up ----------
applyTheme(loadCachedTheme());
watchSystemTheme();

document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) window.lucide.createIcons();
  setupMobileNav();
  setupSmoothScroll();
  setupPasswordToggles();
  setupYear();
});