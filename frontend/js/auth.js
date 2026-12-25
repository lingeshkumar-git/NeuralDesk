// ==========================================================================
// Authentication: signup, login, password reset, logout, route guards
// ==========================================================================

import { supabase, getSession } from "./supabase.js";
import { showToast, setButtonLoading } from "./main.js";

const page = document.body.dataset.page;

// Password rule: at least 8 characters, with at least one letter and one number
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Small helpers ----------

function setFieldError(inputId, errorId, message) {
  const input = document.getElementById(inputId);
  const error = document.getElementById(errorId);
  if (error) error.textContent = message || "";
  input?.closest(".field")?.classList.toggle("has-error", Boolean(message));
  input?.setAttribute("aria-invalid", String(Boolean(message)));
}

function clearFieldErrors(form) {
  form.querySelectorAll(".field-error").forEach((el) => (el.textContent = ""));
  form.querySelectorAll(".field").forEach((el) => el.classList.remove("has-error"));
}

function setFormStatus(message, type = "") {
  const status = document.getElementById("form-status");
  if (!status) return;
  status.textContent = message;
  status.classList.remove("is-error", "is-success");
  if (type) status.classList.add(`is-${type}`);
}

/**
 * Turns Supabase error messages into friendly text.
 */
function friendlyAuthError(error) {
  const message = (error?.message || "").toLowerCase();

  if (message.includes("invalid login credentials")) {
    return "Email or password is incorrect.";
  }
  if (message.includes("email not confirmed")) {
    return "Please confirm your email first. Check your inbox for the link.";
  }
  if (message.includes("already registered") || message.includes("already been registered")) {
    return "An account with this email already exists. Try logging in instead.";
  }
  if (message.includes("rate limit") || message.includes("too many")) {
    return "Too many attempts. Please wait a few minutes and try again.";
  }
  if (message.includes("failed to fetch") || message.includes("network")) {
    return "Cannot reach the server. Check your internet connection and try again.";
  }
  return error?.message || "Something went wrong. Please try again.";
}

// ---------- Validation ----------

function validateEmail(value) {
  if (!value) return "Email is required.";
  if (!EMAIL_RULE.test(value)) return "Enter a valid email address.";
  return "";
}

function validatePassword(value) {
  if (!value) return "Password is required.";
  if (!PASSWORD_RULE.test(value)) {
    return "Use at least 8 characters, with one letter and one number.";
  }
  return "";
}

// ---------- Route guards ----------

/**
 * Protected pages redirect to login when there is no session.
 * Auth pages redirect to the dashboard when a session already exists.
 */
export async function guardRoute() {
  const session = await getSession();
  const protectedPages = ["dashboard", "settings"];
  const authPages = ["login", "signup"];

  if (protectedPages.includes(page) && !session) {
    window.location.replace("login.html");
    return false;
  }
  if (authPages.includes(page) && session) {
    window.location.replace("dashboard.html");
    return false;
  }
  return true;
}

// ---------- Actions ----------

async function handleSignup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("signup-submit");

  clearFieldErrors(form);
  setFormStatus("");

  const fullName = document.getElementById("signup-name").value.trim();
  const email = document.getElementById("signup-email").value.trim();
  const password = document.getElementById("signup-password").value;
  const confirm = document.getElementById("signup-confirm").value;

  let hasError = false;

  if (!fullName || fullName.length < 2) {
    setFieldError("signup-name", "signup-name-error", "Enter your full name (at least 2 characters).");
    hasError = true;
  }

  const emailError = validateEmail(email);
  if (emailError) {
    setFieldError("signup-email", "signup-email-error", emailError);
    hasError = true;
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    setFieldError("signup-password", "signup-password-error", passwordError);
    hasError = true;
  }

  if (confirm !== password) {
    setFieldError("signup-confirm", "signup-confirm-error", "Passwords do not match.");
    hasError = true;
  }

  if (hasError) return;

  setButtonLoading(button, true);

  // The name is stored in user metadata. The database trigger copies it into profiles.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName },
      emailRedirectTo: `${window.location.origin}/login.html`,
    },
  });

  setButtonLoading(button, false);

  if (error) {
    setFormStatus(friendlyAuthError(error), "error");
    showToast(friendlyAuthError(error), "error");
    return;
  }

  // If email confirmation is ON, there is no session yet.
  if (!data.session) {
    const message = "Account created. Check your email to confirm it, then log in.";
    setFormStatus(message, "success");
    showToast(message, "success", 6000);
    form.reset();
    return;
  }

  showToast("Welcome to NeuralDesk!", "success");
  window.location.replace("dashboard.html");
}

async function handleLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("login-submit");

  clearFieldErrors(form);
  setFormStatus("");

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;

  let hasError = false;

  const emailError = validateEmail(email);
  if (emailError) {
    setFieldError("login-email", "login-email-error", emailError);
    hasError = true;
  }
  if (!password) {
    setFieldError("login-password", "login-password-error", "Password is required.");
    hasError = true;
  }
  if (hasError) return;

  setButtonLoading(button, true);

  const { error } = await supabase.auth.signInWithPassword({ email, password });

  setButtonLoading(button, false);

  if (error) {
    setFormStatus(friendlyAuthError(error), "error");
    return;
  }

  window.location.replace("dashboard.html");
}

async function handlePasswordReset(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("reset-submit");

  clearFieldErrors(form);
  setFormStatus("");

  const email = document.getElementById("reset-email").value.trim();
  const emailError = validateEmail(email);
  if (emailError) {
    setFieldError("reset-email", "reset-email-error", emailError);
    return;
  }

  setButtonLoading(button, true);

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/login.html`,
  });

  setButtonLoading(button, false);

  if (error) {
    setFormStatus(friendlyAuthError(error), "error");
    return;
  }

  // Show a neutral message so the form does not reveal which emails are registered
  const message = "If an account exists for that email, a reset link is on its way.";
  setFormStatus(message, "success");
  showToast(message, "success", 6000);
}

/**
 * Logs the user out and returns them to the login page.
 * Exported so dashboard.js and settings.js can reuse it.
 */
export async function logout() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    showToast("Could not log out. Please try again.", "error");
    return;
  }
  window.location.replace("login.html");
}

// ---------- Page wiring ----------

function setupLoginPage() {
  const loginForm = document.getElementById("login-form");
  const resetForm = document.getElementById("reset-form");
  const panelLogin = document.getElementById("login-panel");
  const panelReset = document.getElementById("reset-panel");
  const forgotToggle = document.getElementById("forgot-toggle");
  const resetCancel = document.getElementById("reset-cancel");

  loginForm?.addEventListener("submit", handleLogin);
  resetForm?.addEventListener("submit", handlePasswordReset);

  function showPanel(showReset) {
    panelLogin.classList.toggle("hidden", showReset);
    panelReset.classList.toggle("hidden", !showReset);
    forgotToggle?.setAttribute("aria-expanded", String(showReset));
    setFormStatus("");
  }

  forgotToggle?.addEventListener("click", () => showPanel(true));
  resetCancel?.addEventListener("click", () => showPanel(false));

  // Coming back from a reset link: Supabase signs the user in, so send them to the dashboard
  supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      showToast("You can now set a new password from Settings.", "info", 6000);
    }
  });
}

function setupSignupPage() {
  document.getElementById("signup-form")?.addEventListener("submit", handleSignup);
}

async function init() {
  const allowed = await guardRoute();
  if (!allowed) return;

  if (page === "login") setupLoginPage();
  if (page === "signup") setupSignupPage();
}

init();