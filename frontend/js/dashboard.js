// ==========================================================================
// Dashboard: sidebar, conversation list, search, rename, delete, logout
// ==========================================================================

import { supabase, getCurrentUserId } from "./supabase.js";
import { showToast, formatTime } from "./main.js";
import { logout, guardRoute } from "./auth.js";
import {
  loadConversations,
  createConversation,
  renameConversation,
  deleteConversation,
  loadMessages,
  sendMessage,
  regenerateLastReply,
  setActiveConversation,
  getActiveConversationId,
  clearChatView,
  renderMessage,
} from "./chat.js";
import { initVoice, speakText, stopSpeaking, startListening, isVoiceSupported } from "./voice.js";

// ---------- DOM references ----------

const els = {
  sidebar: document.getElementById("sidebar"),
  sidebarOverlay: document.getElementById("sidebar-overlay"),
  sidebarOpen: document.getElementById("sidebar-open"),
  sidebarClose: document.getElementById("sidebar-close"),
  newChatBtn: document.getElementById("new-chat-btn"),
  search: document.getElementById("chat-search"),
  list: document.getElementById("conversation-list"),
  empty: document.getElementById("conversation-empty"),
  userName: document.getElementById("user-name"),
  userEmail: document.getElementById("user-email"),
  userAvatar: document.getElementById("user-avatar"),
  logoutBtn: document.getElementById("logout-btn"),
  title: document.getElementById("conversation-title"),
  welcome: document.getElementById("welcome"),
  messages: document.getElementById("messages"),
  thinking: document.getElementById("thinking-indicator"),
  orb: document.querySelector(".welcome .orb"),
  composer: document.getElementById("composer"),
  input: document.getElementById("chat-input"),
  sendBtn: document.getElementById("send-btn"),
  clearBtn: document.getElementById("clear-input-btn"),
  micBtn: document.getElementById("mic-btn"),
  voiceStatus: document.getElementById("voice-status"),
  statusPill: document.getElementById("connection-status"),
  suggestions: document.querySelector(".suggestions"),
  renameDialog: document.getElementById("rename-dialog"),
  renameForm: document.getElementById("rename-form"),
  renameInput: document.getElementById("rename-input"),
  renameError: document.getElementById("rename-error"),
  renameCancel: document.getElementById("rename-cancel"),
  deleteDialog: document.getElementById("delete-dialog"),
  deleteConfirm: document.getElementById("delete-confirm"),
  deleteCancel: document.getElementById("delete-cancel"),
};

let allConversations = [];
let pendingRenameId = null;
let pendingDeleteId = null;
let isSending = false;

// ---------- Status and layout helpers ----------

function setStatus(text, state = "") {
  els.statusPill.textContent = text;
  els.statusPill.classList.remove("is-busy", "is-error");
  if (state) els.statusPill.classList.add(`is-${state}`);
}

function setThinking(isThinking) {
  els.thinking.classList.toggle("hidden", !isThinking);
  els.orb?.classList.toggle("is-thinking", isThinking);
  els.sendBtn.disabled = isThinking;
  setStatus(isThinking ? "Thinking…" : "Ready", isThinking ? "busy" : "");
}

function showMessagesView() {
  els.welcome.classList.add("hidden");
  els.messages.classList.remove("hidden");
}

function showWelcomeView() {
  els.messages.classList.add("hidden");
  els.welcome.classList.remove("hidden");
}

function closeSidebarOnMobile() {
  els.sidebar.classList.remove("open");
  els.sidebarOverlay.classList.add("hidden");
}

function openSidebarOnMobile() {
  els.sidebar.classList.add("open");
  els.sidebarOverlay.classList.remove("hidden");
}

// ---------- Sidebar list ----------

function renderConversationList(conversations) {
  els.list.replaceChildren();
  const activeId = getActiveConversationId();

  conversations.forEach((conv) => {
    const item = document.createElement("li");
    item.className = "conversation-item";
    if (conv.id === activeId) item.classList.add("is-active");

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "conversation-link";
    openBtn.textContent = conv.title;
    openBtn.title = conv.title;
    openBtn.addEventListener("click", () => openConversation(conv.id));

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "icon-btn";
    renameBtn.setAttribute("aria-label", `Rename ${conv.title}`);
    renameBtn.innerHTML = '<i data-lucide="pencil"></i>';
    renameBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openRenameDialog(conv.id, conv.title);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "icon-btn";
    deleteBtn.setAttribute("aria-label", `Delete ${conv.title}`);
    deleteBtn.innerHTML = '<i data-lucide="trash-2"></i>';
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openDeleteDialog(conv.id);
    });

    actions.append(renameBtn, deleteBtn);
    item.append(openBtn, actions);
    els.list.appendChild(item);
  });

  els.empty.classList.toggle("hidden", conversations.length > 0);
  window.lucide?.createIcons();
}

async function refreshConversationList() {
  try {
    allConversations = await loadConversations();
    applySearchFilter();
  } catch (error) {
    showToast(error.message || "Could not load conversations.", "error");
  }
}

function applySearchFilter() {
  const term = els.search.value.trim().toLowerCase();
  const filtered = term
    ? allConversations.filter((c) => c.title.toLowerCase().includes(term))
    : allConversations;
  renderConversationList(filtered);
}

// ---------- Conversation actions ----------

async function openConversation(conversationId) {
  try {
    setActiveConversation(conversationId);
    const conv = allConversations.find((c) => c.id === conversationId);
    els.title.textContent = conv?.title || "Conversation";

    clearChatView(els.messages);
    const messages = await loadMessages(conversationId);

    if (messages.length === 0) {
      showWelcomeView();
    } else {
      showMessagesView();
      messages.forEach((msg) => renderMessage(els.messages, msg));
      scrollToBottom();
    }

    applySearchFilter();
    closeSidebarOnMobile();
  } catch (error) {
    showToast(error.message || "Could not open conversation.", "error");
  }
}

function startNewChat() {
  setActiveConversation(null);
  els.title.textContent = "New conversation";
  clearChatView(els.messages);
  showWelcomeView();
  applySearchFilter();
  els.input.focus();
  closeSidebarOnMobile();
}

function scrollToBottom() {
  els.messages.scrollTop = els.messages.scrollHeight;
}

// ---------- Sending messages ----------

async function handleSend(text) {
  const trimmed = text.trim();
  if (!trimmed || isSending) return;

  isSending = true;
  els.input.value = "";
  autoResizeInput();
  showMessagesView();
  setThinking(true);

  try {
    let conversationId = getActiveConversationId();

    // First message in a new chat: create the conversation with a title from the text
    if (!conversationId) {
      const created = await createConversation(trimmed);
      conversationId = created.id;
      setActiveConversation(conversationId);
      els.title.textContent = created.title;
      await refreshConversationList();
    }

    const result = await sendMessage({
      conversationId,
      text: trimmed,
      container: els.messages,
    });

    scrollToBottom();
    await refreshConversationList();

    if (result?.reply && isVoiceEnabled()) {
      speakText(result.reply);
    }
  } catch (error) {
    showToast(error.message || "Something went wrong.", "error", 6000);
    setStatus("Error", "error");
  } finally {
    isSending = false;
    setThinking(false);
    els.input.focus();
  }
}

async function handleRegenerate() {
  if (isSending) return;
  isSending = true;
  setThinking(true);

  try {
    const result = await regenerateLastReply({ container: els.messages });
    scrollToBottom();
    if (result?.reply && isVoiceEnabled()) speakText(result.reply);
  } catch (error) {
    showToast(error.message || "Could not regenerate the reply.", "error", 6000);
  } finally {
    isSending = false;
    setThinking(false);
  }
}

function isVoiceEnabled() {
  return document.documentElement.dataset.voiceEnabled === "true";
}

// ---------- Composer ----------

function autoResizeInput() {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(els.input.scrollHeight, 200)}px`;
}

function setupComposer() {
  els.composer.addEventListener("submit", (event) => {
    event.preventDefault();
    handleSend(els.input.value);
  });

  els.input.addEventListener("keydown", (event) => {
    // Enter sends; Shift + Enter inserts a new line
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      handleSend(els.input.value);
    }
  });

  els.input.addEventListener("input", autoResizeInput);

  els.clearBtn.addEventListener("click", () => {
    els.input.value = "";
    autoResizeInput();
    els.input.focus();
  });

  els.micBtn.addEventListener("click", () => {
    if (!isVoiceSupported()) {
      showToast("Voice input is not supported in this browser. Try Chrome, Edge or Safari.", "error", 6000);
      return;
    }
    startListening({
      micButton: els.micBtn,
      statusEl: els.voiceStatus,
      onResult: (transcript) => {
        els.input.value = els.input.value
          ? `${els.input.value} ${transcript}`
          : transcript;
        autoResizeInput();
        els.input.focus();
      },
    });
  });
}

// ---------- Suggested prompts ----------

function setupSuggestions() {
  els.suggestions?.querySelectorAll(".suggestion-card").forEach((card) => {
    card.addEventListener("click", () => {
      const prompt = card.dataset.prompt || "";
      handleSend(prompt);
    });
  });
}

// ---------- Rename and delete dialogs ----------

function openRenameDialog(conversationId, currentTitle) {
  pendingRenameId = conversationId;
  els.renameInput.value = currentTitle;
  els.renameError.textContent = "";
  els.renameDialog.showModal();
  els.renameInput.select();
}

async function handleRenameSubmit(event) {
  event.preventDefault();
  const newTitle = els.renameInput.value.trim();

  if (!newTitle) {
    els.renameError.textContent = "Title cannot be empty.";
    return;
  }

  try {
    await renameConversation(pendingRenameId, newTitle);
    if (pendingRenameId === getActiveConversationId()) {
      els.title.textContent = newTitle;
    }
    els.renameDialog.close();
    showToast("Conversation renamed.", "success");
    await refreshConversationList();
  } catch (error) {
    els.renameError.textContent = error.message || "Could not rename conversation.";
  }
}

function openDeleteDialog(conversationId) {
  pendingDeleteId = conversationId;
  els.deleteDialog.showModal();
}

async function handleDeleteConfirm() {
  if (!pendingDeleteId) return;

  try {
    const wasActive = pendingDeleteId === getActiveConversationId();
    await deleteConversation(pendingDeleteId);
    els.deleteDialog.close();
    showToast("Conversation deleted.", "success");

    if (wasActive) startNewChat();
    await refreshConversationList();
  } catch (error) {
    showToast(error.message || "Could not delete conversation.", "error");
  } finally {
    pendingDeleteId = null;
  }
}

function setupDialogs() {
  els.renameForm.addEventListener("submit", handleRenameSubmit);
  els.renameCancel.addEventListener("click", () => els.renameDialog.close());
  els.deleteConfirm.addEventListener("click", handleDeleteConfirm);
  els.deleteCancel.addEventListener("click", () => els.deleteDialog.close());
}

// ---------- Sidebar and misc wiring ----------

function setupSidebar() {
  els.sidebarOpen?.addEventListener("click", openSidebarOnMobile);
  els.sidebarClose?.addEventListener("click", closeSidebarOnMobile);
  els.sidebarOverlay.addEventListener("click", closeSidebarOnMobile);
  els.newChatBtn.addEventListener("click", startNewChat);
  els.search.addEventListener("input", applySearchFilter);
  els.logoutBtn.addEventListener("click", logout);
}

async function loadProfileCard() {
  const userId = await getCurrentUserId();
  if (!userId) return;

  const { data: { user } } = await supabase.auth.getUser();
  const fullName = user?.user_metadata?.full_name || user?.email || "NeuralDesk user";
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", userId)
    .maybeSingle();

  const displayName = profile?.full_name || fullName;
  els.userName.textContent = displayName;
  els.userEmail.textContent = user?.email || "";
  els.userAvatar.textContent = displayName.charAt(0).toUpperCase();
}

function applyUserSettings() {
  // Theme and voice preferences are loaded by settings.js on the settings page.
  // Here we read the saved voice flag so chat replies can be spoken.
  supabase
    .from("user_settings")
    .select("voice_enabled, theme")
    .maybeSingle()
    .then(({ data }) => {
      if (!data) return;
      document.documentElement.dataset.voiceEnabled = String(Boolean(data.voice_enabled));
    });
}

async function init() {
  const allowed = await guardRoute();
  if (!allowed) return;

  setupComposer();
  setupSuggestions();
  setupDialogs();
  setupSidebar();
  initVoice({ micButton: els.micBtn, statusEl: els.voiceStatus });

  await loadProfileCard();
  applyUserSettings();
  await refreshConversationList();
  showWelcomeView();
  setStatus("Ready");
}

init();