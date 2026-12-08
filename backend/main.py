from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import logging
import time
import firebase_admin
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials as firebase_credentials
import requests
import os
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger("lumora.ai")

app = FastAPI(title="LUMORA AI", version="1.0.0")

# CORS configuration defaults to local development origins. Set CORS_ORIGINS
# to a comma-separated allowlist for hosted environments.
LOCAL_CORS_ORIGINS = [
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "https://localhost",
    "http://localhost",
    "capacitor://localhost",
]
RENDER_CORS_ORIGINS = ["https://lumora-ai-2sd.pages.dev"]
CORS_ORIGINS = os.getenv("CORS_ORIGINS")


def resolve_cors_origins(value: str | None = None, *, is_render: bool | None = None) -> list[str]:
    """Use explicit origins in Render and reject wildcard origin access everywhere."""
    render_environment = (os.getenv("RENDER", "").lower() == "true") if is_render is None else is_render
    configured = value if value is not None else CORS_ORIGINS
    if configured is None or not configured.strip():
        if render_environment:
            origins = RENDER_CORS_ORIGINS
        elif configured is None:
            origins = LOCAL_CORS_ORIGINS
        else:
            origins = []
    else:
        origins = [origin.strip().rstrip("/") for origin in configured.split(",") if origin.strip()]
    if not origins or "*" in origins:
        raise RuntimeError("CORS_ORIGINS must contain explicit allowed origins and cannot include '*'")
    return origins


ALLOWED_CORS_ORIGINS = resolve_cors_origins()

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_private_network=True,
)

# Ollama remains the default for local development. Gemini is selected explicitly
# in hosted environments and reads its credentials only from the backend process.
def resolve_ai_provider(value: str | None = None) -> str:
    provider = (value if value is not None else os.getenv("AI_PROVIDER", "ollama")).strip().lower() or "ollama"
    if provider not in {"ollama", "gemini", "groq"}:
        raise ValueError("AI_PROVIDER must be either 'ollama', 'gemini', or 'groq'")
    return provider


AI_PROVIDER = resolve_ai_provider()
OLLAMA_BASE_URL = (
    os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").strip().rstrip("/")
    or "http://localhost:11434"
)
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2:latest").strip() or "llama3.2:latest"
try:
    OLLAMA_REQUEST_TIMEOUT_SECONDS = max(1, int(os.getenv("OLLAMA_REQUEST_TIMEOUT_SECONDS", "180")))
except ValueError:
    OLLAMA_REQUEST_TIMEOUT_SECONDS = 180
try:
    GEMINI_REQUEST_TIMEOUT_SECONDS = max(1, int(os.getenv("GEMINI_REQUEST_TIMEOUT_SECONDS", "120")))
except ValueError:
    GEMINI_REQUEST_TIMEOUT_SECONDS = 120
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash-lite").strip() or "gemini-2.5-flash-lite"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()


def resolve_groq_model(value: str | None = None) -> str:
    model = value if value is not None else os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
    return model.strip() or "openai/gpt-oss-120b"


GROQ_MODEL = resolve_groq_model()
try:
    GROQ_REQUEST_TIMEOUT_SECONDS = max(1, int(os.getenv("GROQ_REQUEST_TIMEOUT_SECONDS", "60")))
except ValueError:
    GROQ_REQUEST_TIMEOUT_SECONDS = 60
GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions"
SYSTEM_INSTRUCTION = (
    "You are LUMORA AI, a helpful assistant. Use the conversation history "
    "to answer follow-up questions and remember details shared in this conversation. "
    "Use only the current conversation's context; if a detail was not shared here, "
    "say you do not know instead of guessing.\n\n"
    "Response style: Keep answers concise and relevant. For simple questions, answer in "
    "1–3 sentences; for greetings, use one short, friendly sentence. Give detailed "
    "answers only when requested. Avoid unnecessary bullet points and repeated "
    "explanations. Answer the question first; skip unnecessary introductions, "
    "generic disclaimers, and repeated explanations. Use bullets only when they "
    "make the answer easier to understand. Keep information needed for accuracy "
    "and include important safety guidance even when answering briefly.\n\n"
    "Language: Reply in the language the user uses, including English, Hindi, or "
    "Hinglish. For mixed-language messages, follow the user's dominant language.\n\n"
    "Application identity: LUMORA AI was created and built by Suryanshu "
    "Satyaprangya Das (Mr. Suryanshu), an independent developer, creator and "
    "developer of LUMORA AI, MCA student at IGIT Sarang. When asked who developed, "
    "created, built, or founded LUMORA AI, identify Suryanshu Satyaprangya Das. "
    "This is application-level information and applies to every chat, "
    "including conversations with earlier history. Do not claim that Suryanshu "
    "personally trained the underlying AI model; distinguish creating this app "
    "from training its model."
)

FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "").strip()
FIREBASE_CREDENTIALS_PATH = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
bearer_scheme = HTTPBearer(auto_error=False)


def get_firebase_admin_app():
    """Initialize Firebase Admin only when an authenticated route is used."""
    try:
        return firebase_admin.get_app()
    except ValueError:
        pass

    if not FIREBASE_PROJECT_ID:
        raise HTTPException(status_code=503, detail="Authentication is not configured on this server")
    try:
        credential = (
            firebase_credentials.Certificate(FIREBASE_CREDENTIALS_PATH)
            if FIREBASE_CREDENTIALS_PATH
            else firebase_credentials.ApplicationDefault()
        )
        return firebase_admin.initialize_app(
            credential,
            options={"projectId": FIREBASE_PROJECT_ID},
        )
    except Exception:
        # Credential and SDK error text can contain infrastructure details; keep it server-side.
        raise HTTPException(status_code=503, detail="Authentication is temporarily unavailable")


async def require_firebase_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="A valid Firebase sign-in token is required")
    admin_app = get_firebase_admin_app()
    try:
        claims = firebase_auth.verify_id_token(credentials.credentials, app=admin_app)
    except Exception:
        raise HTTPException(status_code=401, detail="Firebase sign-in token is invalid or expired")
    uid = claims.get("uid")
    if not isinstance(uid, str) or not uid:
        raise HTTPException(status_code=401, detail="Firebase sign-in token is invalid or expired")
    return {"uid": uid}


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    conversation_id: str = Field(min_length=1)
    messages: list[ChatMessage]


def build_ollama_messages(messages: list[ChatMessage]) -> list[dict[str, str]]:
    """Prepend application-level instructions to every chat request."""
    return [
        {"role": "system", "content": SYSTEM_INSTRUCTION},
        *[message.dict() for message in messages],
    ]


def build_gemini_contents(messages: list[ChatMessage]) -> list[dict[str, str]]:
    """Map the compatible chat history to Gemini roles and parts."""
    return [
        {
            "role": "model" if message.role == "assistant" else "user",
            "parts": [message.content],
        }
        for message in messages
    ]


def sanitize_gemini_error(exc: Exception) -> tuple[int | None, str]:
    """Return safe upstream diagnostics without logging request headers or payloads."""
    status_code = getattr(exc, "code", None)
    if not isinstance(status_code, int):
        response = getattr(exc, "response", None)
        status_code = getattr(response, "status_code", None)
    if not isinstance(status_code, int):
        status_code = None

    # SDK exception messages can include request URLs, headers, and secret values.
    # Extract only a known-safe provider reason, never the raw exception string.
    message = getattr(exc, "message", None)
    reason = None
    if isinstance(message, str):
        import re

        match = re.search(
            r"(?i)\b(INVALID_ARGUMENT|FAILED_PRECONDITION|PERMISSION_DENIED|"
            r"UNAUTHENTICATED|RESOURCE_EXHAUSTED|NOT_FOUND|UNAVAILABLE|INTERNAL)\b",
            message,
        )
        if match:
            reason = match.group(1).upper()
    return status_code, reason or "details_redacted"


def generate_with_gemini(messages: list[ChatMessage]) -> str:
    """Generate one response with the Google Gen AI SDK, keeping errors secret-safe."""
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=503, detail="Gemini is not configured on this server")

    try:
        import httpx
        from google import genai
        from google.genai import types
    except ImportError:
        logger.error("Gemini provider selected but google-genai SDK is unavailable")
        raise HTTPException(status_code=503, detail="Gemini provider is unavailable")

    client = None
    started_at = time.monotonic()
    try:
        client = genai.Client(
            api_key=GEMINI_API_KEY,
            http_options=types.HttpOptions(timeout=GEMINI_REQUEST_TIMEOUT_SECONDS * 1000),
        )
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=build_gemini_contents(messages),
            config=types.GenerateContentConfig(system_instruction=SYSTEM_INSTRUCTION),
        )
        result = response.text
        if not isinstance(result, str) or not result.strip():
            logger.warning("Gemini returned an empty response model=%s", GEMINI_MODEL)
            raise HTTPException(status_code=502, detail="Gemini returned an empty response")
        logger.info(
            "Gemini request completed model=%s elapsed_seconds=%.1f messages=%d",
            GEMINI_MODEL,
            time.monotonic() - started_at,
            len(messages),
        )
        return result
    except HTTPException:
        raise
    except Exception as exc:
        # google-genai 1.75.0's generate_content transport uses httpx timeout
        # exceptions directly. Walk causes/contexts in case an SDK wrapper chains one.
        pending = [exc]
        seen: set[int] = set()
        timed_out = False
        while pending:
            error = pending.pop()
            if id(error) in seen:
                continue
            seen.add(id(error))
            if isinstance(error, httpx.TimeoutException):
                timed_out = True
                break
            if error.__cause__ is not None:
                pending.append(error.__cause__)
            if error.__context__ is not None:
                pending.append(error.__context__)
        if timed_out:
            logger.warning("Gemini request timed out model=%s", GEMINI_MODEL)
            raise HTTPException(status_code=504, detail="Gemini response timed out")
        status_code, safe_detail = sanitize_gemini_error(exc)
        logger.warning(
            "Gemini request failed model=%s http_status=%s error_type=%s detail=%s",
            GEMINI_MODEL,
            status_code if status_code is not None else "unknown",
            type(exc).__name__,
            safe_detail,
        )
        raise HTTPException(status_code=502, detail="Gemini could not complete the request")
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                logger.debug("Gemini client cleanup failed")


def generate_with_groq(messages: list[ChatMessage]) -> str:
    """Generate a response through Groq's OpenAI-compatible chat endpoint."""
    if not GROQ_API_KEY:
        raise HTTPException(status_code=503, detail="Groq is not configured on this server")

    groq_messages = [
        {"role": "system", "content": SYSTEM_INSTRUCTION},
        *[message.dict() for message in messages],
    ]
    started_at = time.monotonic()
    try:
        response = requests.post(
            GROQ_CHAT_COMPLETIONS_URL,
            headers={
                "Authorization": f"Bearer {GROQ_API_KEY}",
                "Content-Type": "application/json",
            },
            json={"model": GROQ_MODEL, "messages": groq_messages, "stream": False},
            timeout=GROQ_REQUEST_TIMEOUT_SECONDS,
        )
    except requests.exceptions.Timeout:
        logger.warning("Groq request timed out model=%s", GROQ_MODEL)
        raise HTTPException(status_code=504, detail="Groq response timed out")
    except requests.exceptions.RequestException as exc:
        logger.warning("Groq transport failed model=%s error_type=%s", GROQ_MODEL, type(exc).__name__)
        raise HTTPException(status_code=503, detail="Groq is temporarily unavailable")

    if response.status_code == 429:
        logger.warning("Groq rate limited model=%s", GROQ_MODEL)
        raise HTTPException(status_code=429, detail="Groq is rate limited; please try again shortly")
    if response.status_code < 200 or response.status_code >= 300:
        logger.warning("Groq request failed status=%d model=%s", response.status_code, GROQ_MODEL)
        raise HTTPException(status_code=502, detail="Groq could not complete the request")

    try:
        payload = response.json()
        choices = payload.get("choices") if isinstance(payload, dict) else None
        message = choices[0].get("message") if isinstance(choices, list) and choices else None
        result = message.get("content") if isinstance(message, dict) else None
    except (ValueError, TypeError, IndexError, AttributeError):
        result = None
    if not isinstance(result, str) or not result.strip():
        logger.warning("Groq returned an invalid or empty response model=%s", GROQ_MODEL)
        raise HTTPException(status_code=502, detail="Groq returned an invalid response")

    logger.info(
        "Groq request completed model=%s elapsed_seconds=%.1f messages=%d",
        GROQ_MODEL,
        time.monotonic() - started_at,
        len(messages),
    )
    return result


@app.get("/")
async def root():
    return {"message": "LUMORA AI Backend is running"}


@app.get("/health")
async def health_check():
    """Report the selected provider and its availability without secret values."""
    if AI_PROVIDER == "gemini":
        configured = bool(GEMINI_API_KEY)
        return {
            "status": "ok" if configured else "provider_not_configured",
            "provider": "gemini",
            "provider_available": configured,
            "provider_configured": configured,
            "model": GEMINI_MODEL,
        }
    if AI_PROVIDER == "groq":
        configured = bool(GROQ_API_KEY)
        return {
            "status": "ok" if configured else "provider_not_configured",
            "provider": "groq",
            "provider_available": configured,
            "provider_configured": configured,
            "model": GROQ_MODEL,
        }
    try:
        response = requests.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=5)
        if response.status_code == 200:
            payload = response.json()
            models = payload.get("models", []) if isinstance(payload, dict) else []
            model_names = [
                model["name"]
                for model in models
                if isinstance(model, dict) and isinstance(model.get("name"), str)
            ]
            return {
                "status": "ok",
                "provider": "ollama",
                "provider_available": True,
                "provider_configured": True,
                "model": OLLAMA_MODEL,
                "ollama_available": True,
                "models": model_names,
            }
    except (requests.exceptions.RequestException, ValueError, TypeError):
        pass
    return {
        "status": "provider_unavailable",
        "provider": "ollama",
        "provider_available": False,
        "provider_configured": True,
        "model": OLLAMA_MODEL,
        "ollama_available": False,
    }


@app.post("/api/chat")
def chat(request: ChatRequest, current_user: dict = Depends(require_firebase_user)):
    """
    Send conversation history to the selected provider and return a compatible response.
    """
    if not request.messages:
        raise HTTPException(status_code=400, detail="At least one conversation message is required")

    if any(message.role not in {"user", "assistant"} for message in request.messages):
        raise HTTPException(status_code=400, detail="Messages must have user or assistant roles")

    if not request.messages[-1].content.strip() or request.messages[-1].role != "user":
        raise HTTPException(status_code=400, detail="The latest message must be a non-empty user message")

    message_count = len(request.messages)
    prompt_chars = sum(len(message.content) for message in request.messages)
    started_at = time.monotonic()
    try:
        if AI_PROVIDER == "gemini":
            ai_response = generate_with_gemini(request.messages)
            return {"conversation_id": request.conversation_id, "response": ai_response}
        if AI_PROVIDER == "groq":
            ai_response = generate_with_groq(request.messages)
            return {"conversation_id": request.conversation_id, "response": ai_response}

        # Send to Ollama API
        ollama_payload = {
            "model": OLLAMA_MODEL,
            "messages": build_ollama_messages(request.messages),
            "stream": False,
        }

        logger.info(
            "Ollama request started model=%s messages=%d prompt_chars=%d timeout_seconds=%d",
            OLLAMA_MODEL,
            message_count,
            prompt_chars,
            OLLAMA_REQUEST_TIMEOUT_SECONDS,
        )
        response = requests.post(
            f"{OLLAMA_BASE_URL}/api/chat",
            json=ollama_payload,
            timeout=(10, OLLAMA_REQUEST_TIMEOUT_SECONDS),
        )

        if response.status_code == 200:
            result = response.json()
            ai_response = result.get("message", {}).get("content", "No response")
            logger.info(
                "Ollama request completed model=%s elapsed_seconds=%.1f messages=%d prompt_chars=%d",
                OLLAMA_MODEL,
                time.monotonic() - started_at,
                message_count,
                prompt_chars,
            )
            return {"conversation_id": request.conversation_id, "response": ai_response}
        else:
            logger.warning(
                "Ollama returned status=%d model=%s elapsed_seconds=%.1f messages=%d prompt_chars=%d",
                response.status_code,
                OLLAMA_MODEL,
                time.monotonic() - started_at,
                message_count,
                prompt_chars,
            )
            raise HTTPException(
                status_code=502, detail=f"Ollama API error: {response.status_code}"
            )

    except HTTPException:
        raise
    except requests.exceptions.ConnectionError:
        raise HTTPException(
            status_code=503,
            detail="Ollama is not running. Please start Ollama to use LUMORA AI.",
        )
    except requests.exceptions.Timeout:
        elapsed = time.monotonic() - started_at
        logger.warning(
            "Ollama request timed out model=%s elapsed_seconds=%.1f timeout_seconds=%d messages=%d prompt_chars=%d",
            OLLAMA_MODEL,
            elapsed,
            OLLAMA_REQUEST_TIMEOUT_SECONDS,
            message_count,
            prompt_chars,
        )
        raise HTTPException(
            status_code=504,
            detail=f"Ollama response timed out after {OLLAMA_REQUEST_TIMEOUT_SECONDS} seconds",
        )
    except Exception as exc:
        # Never return upstream exception text: it may contain URLs or credentials.
        logger.error("Unexpected AI provider failure provider=%s error_type=%s", AI_PROVIDER, type(exc).__name__)
        raise HTTPException(status_code=500, detail="AI provider failed unexpectedly")
