from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import requests
import os

app = FastAPI(title="LUMORA AI", version="1.0.0")

# CORS configuration for frontend development
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "https://localhost",
        "http://localhost",
        "capacitor://localhost",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    allow_private_network=True,
)

# Ollama API configuration
OLLAMA_BASE_URL = "http://localhost:11434"
OLLAMA_MODEL = "llama3.2:latest"  # Installed Ollama model
SYSTEM_INSTRUCTION = (
    "You are LUMORA AI, a helpful assistant. Use the conversation history "
    "to answer follow-up questions and remember details shared in this conversation. "
    "Use only the current conversation's context; if a detail was not shared here, "
    "say you do not know instead of guessing."
)


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    conversation_id: str = Field(min_length=1)
    messages: list[ChatMessage]


@app.get("/")
async def root():
    return {"message": "LUMORA AI Backend is running"}


@app.get("/health")
async def health_check():
    """Check if Ollama is running"""
    try:
        response = requests.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=5)
        if response.status_code == 200:
            models = response.json().get("models", [])
            return {"status": "ok", "ollama_available": True, "models:": [m["name"] for m in models]}
    except requests.exceptions.ConnectionError:
        pass
    return {"status": "ollama_unavailable", "ollama_available": False}


@app.post("/api/chat")
async def chat(request: ChatRequest):
    """
    Send a message to Ollama and get AI response.
    Expects: {"message": "user's text"}
    """
    if not request.messages:
        raise HTTPException(status_code=400, detail="At least one conversation message is required")

    if any(message.role not in {"user", "assistant"} for message in request.messages):
        raise HTTPException(status_code=400, detail="Messages must have user or assistant roles")

    if not request.messages[-1].content.strip() or request.messages[-1].role != "user":
        raise HTTPException(status_code=400, detail="The latest message must be a non-empty user message")

    try:
        # Send to Ollama API
        ollama_payload = {
            "model": OLLAMA_MODEL,
            "messages": [
                {"role": "system", "content": SYSTEM_INSTRUCTION},
                *[message.dict() for message in request.messages],
            ],
            "stream": False,
        }

        response = requests.post(
            f"{OLLAMA_BASE_URL}/api/chat",
            json=ollama_payload,
            timeout=60,
        )

        if response.status_code == 200:
            result = response.json()
            ai_response = result.get("message", {}).get("content", "No response")
            return {"conversation_id": request.conversation_id, "response": ai_response}
        else:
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
        raise HTTPException(status_code=504, detail="Ollama response timed out")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected error: {str(e)}")
