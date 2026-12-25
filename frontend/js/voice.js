// ==========================================================================
// Voice: speech-to-text (SpeechRecognition) and text-to-speech (SpeechSynthesis)
// Nothing is faked. If the browser lacks support, the UI says so.
// ==========================================================================

const SpeechRecognitionClass =
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

let recognition = null;
let isListening = false;
let uiRefs = { micButton: null, statusEl: null };

export function isVoiceSupported() {
  return Boolean(SpeechRecognitionClass);
}

export function isSpeechOutputSupported() {
  return "speechSynthesis" in window;
}

function setStatus(message) {
  if (uiRefs.statusEl) uiRefs.statusEl.textContent = message;
}

function setMicState(active) {
  if (!uiRefs.micButton) return;
  uiRefs.micButton.setAttribute("aria-pressed", String(active));
  uiRefs.micButton.setAttribute(
    "aria-label",
    active ? "Stop voice input" : "Start voice input"
  );
  uiRefs.micButton.classList.toggle("is-active", active);
  document.querySelector(".welcome .orb")?.classList.toggle("is-listening", active);
}

/**
 * Stores references the module needs. Called once from dashboard.js.
 */
export function initVoice({ micButton, statusEl }) {
  uiRefs = { micButton, statusEl };

  if (!isVoiceSupported()) {
    setStatus("");
    if (micButton) {
      micButton.disabled = false;
      micButton.setAttribute("aria-label", "Voice input not supported in this browser");
    }
  }
}

/**
 * Starts speech recognition. Calls onResult with the final transcript.
 * Pressing the button again while listening stops it.
 */
export function startListening({ onResult }) {
  if (!SpeechRecognitionClass) {
    setStatus("Voice input is not supported in this browser.");
    return;
  }

  if (isListening) {
    recognition?.stop();
    return;
  }

  recognition = new SpeechRecognitionClass();
  recognition.lang = navigator.language || "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  recognition.onstart = () => {
    isListening = true;
    setMicState(true);
    setStatus("Listening… speak now.");
  };

  recognition.onresult = (event) => {
    const transcript = event.results[0]?.[0]?.transcript?.trim();
    if (transcript) onResult(transcript);
  };

  recognition.onerror = (event) => {
    const messages = {
      "not-allowed": "Microphone access was blocked. Allow it in your browser settings.",
      "service-not-allowed": "Speech service is blocked. Allow microphone access and try again.",
      "no-speech": "No speech detected. Try again.",
      "audio-capture": "No microphone found. Check that one is connected.",
      network: "Speech recognition needs an internet connection.",
      aborted: "Voice input stopped.",
    };
    setStatus(messages[event.error] || "Voice input failed. Please try again.");
  };

  recognition.onend = () => {
    isListening = false;
    setMicState(false);
    setTimeout(() => setStatus(""), 2500);
  };

  try {
    recognition.start();
  } catch {
    isListening = false;
    setMicState(false);
    setStatus("Could not start voice input. Please try again.");
  }
}

/**
 * Reads text aloud. Stops any speech already playing first.
 */
export function speakText(text) {
  if (!isSpeechOutputSupported()) {
    setStatus("Read-aloud is not supported in this browser.");
    return;
  }

  stopSpeaking();

  const utterance = new SpeechSynthesisUtterance(stripForSpeech(text));
  utterance.lang = navigator.language || "en-US";
  utterance.rate = 1;
  utterance.pitch = 1;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking() {
  if (isSpeechOutputSupported()) window.speechSynthesis.cancel();
}

/**
 * Removes code blocks and Markdown symbols so the voice does not read them aloud.
 */
function stripForSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, " code block omitted. ")
    .replace(/[*_#`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Some browsers load voices asynchronously. Warm up the list so the first reply sounds right.
if (isSpeechOutputSupported()) {
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}