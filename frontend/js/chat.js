// ==========================================================================
// Chat data layer: conversations, messages, safe rendering, regenerate
// All reads and writes go through Supabase RLS. The backend is called only
// to generate AI replies, and it re-checks ownership on its side.
// ==========================================================================

import { supabase, getSession } from "./supabase.js";
import { formatTime, showToast } from "./main.js";

const API_BASE = "https://neural-desk-flame.vercel.app";
const MAX_TITLE_LENGTH = 60;

let activeConversationId = null;

// ---------- Active conversation state ----------

export function setActiveConversation(id) {
  activeConversationId = id;
}

export function getActiveConversationId() {
  return activeConversationId;
}

export function clearChatView(container) {
  container.replaceChildren();
}

// ---------- Helpers ----------

async function requireUser() {
  const session = await getSession();
  if (!session) throw new Error("Your session has expired. Please log in again.");
  return session.user;
}

function makeTitle(text) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  return `${clean.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

// ---------- Conversations (Supabase, protected by RLS) ----------

export async function loadConversations() {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, title, created_at, updated_at")
    .order("updated_at", { ascending: false });

  if (error) throw new Error("Could not load conversations.");
  return data || [];
}

export async function createConversation(firstMessageText) {
  const user = await requireUser();

  const { data, error } = await supabase
    .from("conversations")
    .insert({ user_id: user.id, title: makeTitle(firstMessageText) })
    .select("id, title, created_at, updated_at")
    .single();

  if (error) throw new Error("Could not create a new conversation.");
  return data;
}

export async function renameConversation(conversationId, newTitle) {
  const cleanTitle = newTitle.trim().slice(0, 120);
  const { error } = await supabase
    .from("conversations")
    .update({ title: cleanTitle, updated_at: new Date().toISOString() })
    .eq("id", conversationId);

  if (error) throw new Error("Could not rename this conversation.");
}

export async function deleteConversation(conversationId) {
  // Messages are removed automatically by ON DELETE CASCADE in schema.sql
  const { error } = await supabase
    .from("conversations")
    .delete()
    .eq("id", conversationId);

  if (error) throw new Error("Could not delete this conversation.");
  if (conversationId === activeConversationId) activeConversationId = null;
}

// ---------- Messages (Supabase, protected by RLS) ----------

export async function loadMessages(conversationId) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, role, content, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });

  if (error) throw new Error("Could not load messages.");
  return data || [];
}

async function saveMessage({ conversationId, role, content, userId }) {
  const { data, error } = await supabase
    .from("messages")
    .insert({ conversation_id: conversationId, user_id: userId, role, content })
    .select("id, role, content, created_at")
    .single();

  if (error) throw new Error("Could not save the message.");
  return data;
}

// ---------- Safe rendering ----------

/**
 * Converts plain AI text into safe HTML elements.
 * It never inserts raw HTML from the model. Only the elements built here are added.
 */
function renderFormattedText(container, text) {
  const blocks = text.split(/```/);

  blocks.forEach((block, index) => {
    if (index % 2 === 1) {
      // Code block. The first line may name the language.
      const lines = block.split("\n");
      const firstLine = lines[0].trim();
      const hasLanguage = /^[a-zA-Z0-9+#.-]{1,20}$/.test(firstLine);
      const code = (hasLanguage ? lines.slice(1) : lines).join("\n").replace(/\n$/, "");

      const pre = document.createElement("pre");
      const codeEl = document.createElement("code");
      codeEl.textContent = code;
      pre.appendChild(codeEl);

      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "code-copy";
      copy.textContent = "Copy code";
      copy.addEventListener("click", () => copyText(code, copy, "Copy code"));
      pre.appendChild(copy);

      container.appendChild(pre);
      return;
    }

    // Normal text: split into paragraphs and lists
    const paragraphs = block.split(/\n{2,}/);
    paragraphs.forEach((para) => {
      const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return;

      const isBulletList = lines.every((l) => /^[-*•]\s+/.test(l));
      if (isBulletList) {
        const ul = document.createElement("ul");
        lines.forEach((l) => {
          const li = document.createElement("li");
          li.textContent = l.replace(/^[-*•]\s+/, "");
          ul.appendChild(li);
        });
        container.appendChild(ul);
        return;
      }

      const p = document.createElement("p");
      p.textContent = lines.join(" ");
      container.appendChild(p);
    });
  });
}

async function copyText(text, button, resetLabel) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = resetLabel), 1500);
  } catch {
    showToast("Could not copy to the clipboard.", "error");
  }
}

/**
 * Builds one message from the <template> in dashboard.html and appends it.
 */
export function renderMessage(container, msg, { isError = false } = {}) {
  const template = document.getElementById("message-template");
  const node = template.content.firstElementChild.cloneNode(true);
  const isUser = msg.role === "user";

  node.classList.add(isUser ? "is-user" : "is-assistant");
  if (isError) node.classList.add("is-error");
  node.dataset.messageId = msg.id || "";

  node.querySelector(".message-avatar").textContent = isUser ? "You" : "AI";

  const bubble = node.querySelector(".message-bubble");
  if (isUser) {
    bubble.textContent = msg.content;
  } else {
    renderFormattedText(bubble, msg.content);
  }

  const time = node.querySelector(".message-time");
  if (msg.created_at) {
    time.dateTime = msg.created_at;
    time.textContent = formatTime(msg.created_at);
  }

  const copyBtn = node.querySelector(".copy-btn");
  copyBtn.addEventListener("click", () => copyText(msg.content, copyBtn, ""));

  const regenBtn = node.querySelector(".regen-btn");
  const speakBtn = node.querySelector(".speak-btn");

  if (isUser) {
    regenBtn.remove();
    speakBtn.remove();
  } else {
    speakBtn.addEventListener("click", () => {
      import("./voice.js").then(({ speakText }) => speakText(msg.content));
    });
    regenBtn.addEventListener("click", () => {
      document.dispatchEvent(new CustomEvent("neuraldesk:regenerate"));
    });
  }

  container.appendChild(node);
  window.lucide?.createIcons({ nameAttr: "data-lucide", attrs: {}, root: node });
  return node;
}

// ---------- Sending and regenerating ----------

/**
 * Calls the Flask backend and returns the assistant reply text.
 * The backend verifies the access token and loads history itself.
 */
async function requestAiReply({ conversationId, text, regenerate = false }) {
  const session = await getSession();
  if (!session) throw new Error("Your session has expired. Please log in again.");

  const endpoint = regenerate ? "/api/regenerate" : "/api/chat";
  const body = regenerate
    ? { conversation_id: conversationId }
    : { conversation_id: conversationId, message: text };

  let response;
  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the NeuralDesk server. Is Flask running?");
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    // Non-JSON response
  }

  if (!response.ok) {
    throw new Error(data.error || `Server error (${response.status}).`);
  }
  return data;
}

/**
 * Sends a user message, saves it, gets the AI reply and saves it too.
 * The user message is saved before the AI call so it is never lost.
 */
export async function sendMessage({ conversationId, text, container }) {
  const user = await requireUser();

  const userMsg = await saveMessage({
    conversationId,
    role: "user",
    content: text,
    userId: user.id,
  });
  renderMessage(container, userMsg);

  const thinkingNode = addPlaceholder(container);

  try {
    const data = await requestAiReply({ conversationId, text });
    thinkingNode.remove();

    const reply = data.reply;
    const assistantMsg = await saveMessage({
      conversationId,
      role: "assistant",
      content: reply,
      userId: user.id,
    });
    renderMessage(container, assistantMsg);
    await touchConversation(conversationId);
    return { reply };
  } catch (error) {
    thinkingNode.remove();
    renderErrorBubble(container, error.message);
    throw error;
  }
}

/**
 * Asks the backend for a new answer to the last user message.
 * The old assistant reply is replaced in the database, so no duplicates appear.
 */
export async function regenerateLastReply({ container }) {
  const conversationId = activeConversationId;
  if (!conversationId) throw new Error("Open a conversation first.");

  const user = await requireUser();

  const { data: last, error } = await supabase
    .from("messages")
    .select("id, role")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !last || last.role !== "assistant") {
    throw new Error("There is no reply to regenerate yet.");
  }

  const data = await requestAiReply({ conversationId, regenerate: true });

  const { error: deleteError } = await supabase
    .from("messages")
    .delete()
    .eq("id", last.id);
  if (deleteError) throw new Error("Could not replace the old reply.");

  const assistantMsg = await saveMessage({
    conversationId,
    role: "assistant",
    content: data.reply,
    userId: user.id,
  });

  // Redraw the whole thread so the old bubble disappears
  clearChatView(container);
  const messages = await loadMessages(conversationId);
  messages.forEach((msg) => renderMessage(container, msg));

  await touchConversation(conversationId);
  return { reply: assistantMsg.content };
}

async function touchConversation(conversationId) {
  await supabase
    .from("conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", conversationId);
}

// ---------- Placeholders and errors ----------

function addPlaceholder(container) {
  const node = document.createElement("article");
  node.className = "message is-assistant";
  node.setAttribute("aria-hidden", "true");
  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  bubble.textContent = "…";
  node.appendChild(bubble);
  container.appendChild(node);
  return node;
}

function renderErrorBubble(container, message) {
  const node = document.createElement("article");
  node.className = "message is-assistant is-error";
  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  bubble.textContent = message;
  node.appendChild(bubble);
  container.appendChild(node);
}

// Re-run regenerate when the message button fires its custom event
document.addEventListener("neuraldesk:regenerate", () => {
  import("./dashboard.js").catch(() => {});
});
