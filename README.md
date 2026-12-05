# LUMORA AI

A simple, elegant AI chatbot built with React + Vite frontend and FastAPI backend, connected to local Ollama AI.

## Tagline
Your Intelligence. Your World.

## Project Structure

```
LUMORA-AI/
├── frontend/     - React + Vite chat interface
├── backend/      - FastAPI server + Ollama integration
└── README.md
```

## Features

- Clean ChatGPT-style dark theme interface
- LUMORA AI branding
- Real-time AI responses via local Ollama
- Loading indicator while AI responds
- Error handling if Ollama is not running
- No login/signup required
- No database or payment systems

## Prerequisites

- Python 3.12+
- Node.js 18+
- Ollama installed and running with a model (e.g., llama3)

## Running the Application

### 1. Start the Backend

```bash
cd LUMORA-AI/backend
pip install -r requirements.txt
python main.py
```

The backend will run on `http://localhost:8000`

### 2. Start the Frontend

```bash
cd LUMORA-AI/frontend
npm install
npm run dev
```

The frontend will run on `http://localhost:5173`

### 3. Use LUMORA AI

- Open your browser to `http://localhost:5173`
- Type messages and press Enter or click Send
- LUMORA AI will respond using your local Ollama model

### 4. Check Ollama Status

Visit `http://localhost:8000/health` to verify Ollama is running.

## Available Backend Endpoints

- `GET /` - Root endpoint
- `GET /health` - Check Ollama connectivity
- `POST /api/chat` - Send message to AI

## Configuration

Edit `backend/main.py` to change:
- `OLLAMA_MODEL`: The Ollama model to use (default: `llama3`)
- `OLLAMA_BASE_URL`: The Ollama API base URL