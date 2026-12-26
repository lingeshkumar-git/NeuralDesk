"""
NeuralDesk Flask backend.

Endpoints:
  GET  /api/health      Simple check that the server is running.
  POST /api/chat        Answer a new user message in a conversation.
  POST /api/regenerate  Write a new answer to the last user message.

The browser saves messages to Supabase. This server only verifies the user,
checks conversation ownership, and asks Gemini for the reply.
"""

import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from google import genai
from google.genai import types
from supabase import create_client

# Load backend/.env from this file's folder, not the current working folder
load_dotenv(Path(__file__).with_name(".env"))

import os  # noqa: E402  (imported after load_dotenv so the values are ready)

FLASK_SECRET_KEY = os.getenv("FLASK_SECRET_KEY", "")
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")  # publishable key only
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:5500")

MAX_MESSAGE_LENGTH = 4000   # matches maxlength on the chat textarea
HISTORY_WINDOW = 50         # how many recent rows to read from the database
HISTORY_LIMIT = 20          # how many past messages to send to Gemini

SYSTEM_INSTRUCTION = (
    "You are NeuralDesk, a helpful and accurate AI assistant. "
    "Answer clearly and directly. Use short paragraphs and bullet points when they help. "
    "Put code in fenced Markdown code blocks with the language name."
)

def build_system_instruction():
    """Adds today's date and asks Gemini to search for live information."""
    now = datetime.now(timezone.utc).strftime("%A, %B %d, %Y, %H:%M UTC")
    return (
        SYSTEM_INSTRUCTION
        + f" The current date and time is {now}. "
        + "For questions about current events, news, weather, prices or anything "
        + "that changes over time, use Google Search to find up-to-date answers "
        + "and mention that the information came from a web search."
    )


logging.basicConfig(level=logging.INFO)
log = logging.getLogger("neuraldesk")

if not SUPABASE_URL or not SUPABASE_KEY or not GEMINI_API_KEY:
    raise RuntimeError(
        "Missing SUPABASE_URL, SUPABASE_KEY or GEMINI_API_KEY. "
        "Create backend/.env from backend/.env.example first."
    )

app = Flask(__name__)
app.config["SECRET_KEY"] = FLASK_SECRET_KEY

CORS(
    app,
    resources={r"/api/*": {"origins": [FRONTEND_ORIGIN]}},
    allow_headers=["Content-Type", "Authorization"],
    methods=["GET", "POST", "OPTIONS"],
)

gemini_client = genai.Client(api_key=GEMINI_API_KEY)


class ApiError(Exception):
    """An error that is safe to show to the browser."""

    def __init__(self, message, status):
        super().__init__(message)
        self.message = message
        self.status = status


@app.errorhandler(ApiError)
def handle_api_error(err):
    return jsonify({"error": err.message}), err.status


@app.errorhandler(404)
def handle_not_found(_err):
    return jsonify({"error": "Endpoint not found."}), 404


@app.errorhandler(405)
def handle_method_not_allowed(_err):
    return jsonify({"error": "Method not allowed."}), 405


# ---------------------------------------------------------------------------
# Authentication and database helpers
# ---------------------------------------------------------------------------

def authenticate():
    """
    Checks the Bearer token with Supabase and returns (user_id, user_client).

    user_id comes from Supabase's verification of the token, never from the
    request body. user_client is a Supabase client that sends the same token,
    so every read and write it makes is still limited by RLS.
    """
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        raise ApiError("Please log in to use the chat.", 401)

    token = header[len("Bearer "):].strip()
    if not token:
        raise ApiError("Please log in to use the chat.", 401)

    auth_client = create_client(SUPABASE_URL, SUPABASE_KEY)
    try:
        response = auth_client.auth.get_user(token)
    except Exception:
        log.info("Token verification failed")
        raise ApiError("Your session has expired. Please log in again.", 401)

    user = getattr(response, "user", None)
    if user is None or not user.id:
        raise ApiError("Your session has expired. Please log in again.", 401)

    user_client = create_client(SUPABASE_URL, SUPABASE_KEY)
    user_client.postgrest.auth(token)
    return user.id, user_client


def parse_conversation_id(raw):
    """Returns a valid UUID string or raises a 400 error."""
    if not isinstance(raw, str):
        raise ApiError("conversation_id is required.", 400)
    try:
        return str(uuid.UUID(raw))
    except ValueError:
        raise ApiError("conversation_id is not valid.", 400)


def ensure_conversation_owned(user_client, user_id, conversation_id):
    """
    Raises 404 unless the conversation exists and belongs to this user.
    The user_id filter is an extra check on top of RLS.
    """
    result = (
        user_client.table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        raise ApiError("Conversation not found.", 404)


def load_recent_messages(user_client, conversation_id):
    """Returns up to HISTORY_WINDOW messages, oldest first."""
    result = (
        user_client.table("messages")
        .select("role, content, created_at")
        .eq("conversation_id", conversation_id)
        .order("created_at", desc=True)
        .limit(HISTORY_WINDOW)
        .execute()
    )
    rows = result.data or []
    rows.reverse()
    return rows


def to_gemini_contents(history, new_user_text):
    """
    Converts saved messages into the format the Gemini SDK expects.
    Gemini uses the role "model" where the database uses "assistant".
    """
    contents = []
    for item in history[-HISTORY_LIMIT:]:
        role = "model" if item["role"] == "assistant" else "user"
        contents.append(
            types.Content(role=role, parts=[types.Part(text=item["content"])])
        )
    contents.append(
        types.Content(role="user", parts=[types.Part(text=new_user_text)])
    )
    return contents


def ask_gemini(contents):
    """Calls Gemini and returns the reply text. Raises ApiError if it fails."""
    try:
        response = gemini_client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=build_system_instruction(),
                temperature=0.7,
                tools=[types.Tool(google_search=types.GoogleSearch())],
            ),
        )
    except Exception:
        log.exception("Gemini request failed")
        raise ApiError("The AI service could not answer right now. Please try again.", 502)

    reply = (response.text or "").strip()
    if not reply:
        log.warning("Gemini returned an empty response")
        raise ApiError("The AI service returned an empty answer. Please try again.", 502)
    return reply


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health():
    return jsonify({"status": "ok", "model": GEMINI_MODEL})


@app.post("/api/chat")
def chat():
    """
    Body: { "conversation_id": "<uuid>", "message": "<text>" }

    The browser has already saved the user's message, so it is the latest
    user row in the database. It is removed from the history to avoid
    sending it twice.
    """
    user_id, user_client = authenticate()

    payload = request.get_json(silent=True) or {}
    conversation_id = parse_conversation_id(payload.get("conversation_id"))

    message = payload.get("message")
    if not isinstance(message, str):
        raise ApiError("message is required.", 400)
    message = message.strip()
    if not message:
        raise ApiError("Message cannot be empty.", 400)
    if len(message) > MAX_MESSAGE_LENGTH:
        raise ApiError(f"Message is too long. Limit: {MAX_MESSAGE_LENGTH} characters.", 400)

    ensure_conversation_owned(user_client, user_id, conversation_id)
    messages = load_recent_messages(user_client, conversation_id)

    history = messages
    if messages and messages[-1]["role"] == "user" and messages[-1]["content"] == message:
        history = messages[:-1]

    reply = ask_gemini(to_gemini_contents(history, message))
    return jsonify({"reply": reply, "model": GEMINI_MODEL})


@app.post("/api/regenerate")
def regenerate():
    """
    Body: { "conversation_id": "<uuid>" }

    Finds the most recent user message, ignores any assistant replies after
    it, and asks Gemini again. The browser replaces the old reply itself.
    """
    user_id, user_client = authenticate()

    payload = request.get_json(silent=True) or {}
    conversation_id = parse_conversation_id(payload.get("conversation_id"))

    ensure_conversation_owned(user_client, user_id, conversation_id)
    messages = load_recent_messages(user_client, conversation_id)

    end = len(messages)
    while end > 0 and messages[end - 1]["role"] == "assistant":
        end -= 1
    if end == 0:
        raise ApiError("There is no message to answer yet.", 400)

    last_user = messages[end - 1]
    history = messages[: end - 1]

    reply = ask_gemini(to_gemini_contents(history, last_user["content"]))
    return jsonify({"reply": reply, "model": GEMINI_MODEL})


if __name__ == "__main__":
    # 127.0.0.1 matches the address chat.js uses (http://127.0.0.1:5000)
    app.run(host="127.0.0.1", port=5000, debug=True)
