// ==========================================================================
// Settings page: load and save profile name, theme and voice preference
// ==========================================================================

import { supabase, getCurrentUserId } from "./supabase.js";
import { applyTheme, showToast, setButtonLoading } from "./main.js";
import { logout, guardRoute } from "./auth.js";
import { isVoiceSupported } from "./voice.js";

const els = {
  form: document.getElementById("settings-form"),
  saveBtn: document.getElementById("save-settings-btn"),
  status: document.getElementById("settings-status"),
  name: document.getElementById("settings-name"),
  nameError: document.getElementById("settings-name-error"),
  email: document.getElementById("settings-email"),
  displayName: document.getElementById("settings-display-name"),
  created: document.getElementById("settings-created"),
  avatar: document.getElementById("settings-avatar"),
  theme: document.getElementById("theme-select"),
  voiceToggle: document.getElementById("voice-toggle"),
  voiceSupport: document.getElementById("voice-support"),
  logoutBtn: document.getElementById("settings-logout-btn"),
};

let userId = null;

function setStatus(message, type = "") {
  els.status.textContent = message;
  els.status.classList.remove("is-error", "is-success");
  if (type) els.status.classList.add(`is-${type}`);
}

async function loadProfile() {
  const { data: { user } } = await supabase.auth.getUser();
  els.email.value = user?.email || "";

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("full_name, created_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    showToast("Could not load your profile.", "error");
    return;
  }

  const fullName = profile?.full_name || user?.user_metadata?.full_name || "";
  els.name.value = fullName;
  els.displayName.textContent = fullName || user?.email || "NeuralDesk user";
  els.avatar.textContent = (fullName || user?.email || "N").charAt(0).toUpperCase();

  if (profile?.created_at) {
    const date = new Date(profile.created_at).toLocaleDateString([], {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    els.created.textContent = `Member since: ${date}`;
  }
}

async function loadPreferences() {
  const { data, error } = await supabase
    .from("user_settings")
    .select("theme, voice_enabled")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    showToast("Could not load your preferences.", "error");
    return;
  }

  // Fall back to defaults if no row exists yet
  const theme = data?.theme || "system";
  const voiceEnabled = Boolean(data?.voice_enabled);

  els.theme.value = theme;
  els.voiceToggle.checked = voiceEnabled;
  document.documentElement.dataset.voiceEnabled = String(voiceEnabled);
  applyTheme(theme);
}

function setupVoiceSupportNotice() {
  if (isVoiceSupported()) {
    els.voiceSupport.textContent = "Your browser supports voice input and read-aloud.";
  } else {
    els.voiceSupport.textContent =
      "Voice input is not supported in this browser. Try Chrome, Edge or Safari.";
    els.voiceToggle.disabled = false;
  }
}

function validateName(value) {
  if (!value) return "Full name is required.";
  if (value.length < 2) return "Full name must be at least 2 characters.";
  return "";
}

async function handleSave(event) {
  event.preventDefault();

  const fullName = els.name.value.trim();
  const nameError = validateName(fullName);

  els.nameError.textContent = nameError;
  els.name.closest(".field")?.classList.toggle("has-error", Boolean(nameError));
  if (nameError) return;

  setButtonLoading(els.saveBtn, true);
  setStatus("");

  const theme = els.theme.value;
  const voiceEnabled = els.voiceToggle.checked;

  try {
    // 1. Update the profile name
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ full_name: fullName })
      .eq("id", userId);
    if (profileError) throw new Error("Could not save your name.");

    // 2. Save preferences. Upsert creates the row if the signup trigger missed it.
    const { error: settingsError } = await supabase
      .from("user_settings")
      .upsert(
        {
          user_id: userId,
          theme,
          voice_enabled: voiceEnabled,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
    if (settingsError) throw new Error("Could not save your preferences.");

    // 3. Keep the page and the dashboard in sync
    applyTheme(theme);
    document.documentElement.dataset.voiceEnabled = String(voiceEnabled);
    els.displayName.textContent = fullName;
    els.avatar.textContent = fullName.charAt(0).toUpperCase();

    setStatus("Settings saved.", "success");
    showToast("Settings saved.", "success");
  } catch (error) {
    setStatus(error.message, "error");
    showToast(error.message, "error");
  } finally {
    setButtonLoading(els.saveBtn, false);
  }
}

function setupLivePreview() {
  // Theme changes preview immediately; they are saved only when the user presses Save
  els.theme.addEventListener("change", () => applyTheme(els.theme.value));
}

async function init() {
  const allowed = await guardRoute();
  if (!allowed) return;

  userId = await getCurrentUserId();
  if (!userId) return;

  setupVoiceSupportNotice();
  setupLivePreview();
  els.form.addEventListener("submit", handleSave);
  els.logoutBtn.addEventListener("click", logout);

  await Promise.all([loadProfile(), loadPreferences()]);
}

init();