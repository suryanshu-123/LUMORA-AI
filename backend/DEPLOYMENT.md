# Deploy the LUMORA AI backend to Render

## Create the service

Create a **Web Service** connected to the repository. Set its **Root Directory** to `LUMORA-AI/backend`. Render will install the packages in `requirements.txt` and use the `Procfile` start command, which binds Uvicorn to `0.0.0.0` and uses Render's `PORT` (with `8000` as a local fallback).

The health-check path can be `/health`. It reports the selected provider and whether it is configured/available, without returning credentials.

## Required Render environment variables

Add these in the Render service's Environment settings. Do not commit secret values or put them in frontend build variables.

| Variable | Value |
| --- | --- |
| `AI_PROVIDER` | Select `ollama`, `gemini`, or `groq`. If omitted, the backend defaults to `ollama`. |
| `GEMINI_API_KEY` | Secret Gemini API key, set only in Render's backend environment. |
| `GEMINI_MODEL` | Optional model name; defaults to `gemini-2.5-flash-lite`. |
| `GROQ_API_KEY` | Secret Groq API key, required when `AI_PROVIDER=groq`. |
| `GROQ_MODEL` | Optional Groq model; defaults to `openai/gpt-oss-120b`. |
| `GROQ_REQUEST_TIMEOUT_SECONDS` | Optional Groq request timeout; defaults to `60`. |
| `FIREBASE_PROJECT_ID` | Firebase project ID used to verify Firebase ID tokens. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to a securely supplied Firebase Admin service-account JSON file, if using that credential method. Keep the file server-side. Alternatively, configure application-default credentials in the service environment. |
| `CORS_ORIGINS` | Comma-separated exact origins allowed to call the API, such as the production Cloudflare Pages origin. Do not use `*`. |

`PORT` is supplied by Render and should not be set manually. `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, and `OLLAMA_REQUEST_TIMEOUT_SECONDS` are for local Ollama development; hosted Gemini or Groq operation does not require an Ollama service. `GEMINI_REQUEST_TIMEOUT_SECONDS` is optional and defaults to 120 seconds.

## Authentication and CORS

`POST /api/chat` continues to require `Authorization: Bearer <Firebase ID token>`. Configure Firebase Admin credentials on the backend; never use a Firebase Admin service-account file as a frontend or Android asset. Render deployments are rejected at startup if `CORS_ORIGINS` is missing or contains `*`. List only the deployed web origins that need browser access. Native Android HTTP requests are not controlled by browser CORS.

## Health and local development

Render can check `GET /health`. It reports the selected provider, whether it is configured/available, and its model name without returning credentials. For Gemini and Groq, this is a configuration check and does not make a model call. For Ollama, it checks the configured Ollama endpoint as before.

Gemini generation failures return a generic error to the client. Render logs include the configured model, upstream HTTP status when the SDK exposes it, exception type, and a fixed allowlisted Google error reason when available. Raw SDK messages and request details are intentionally redacted. Use the status/reason to diagnose configuration issues: `401`/`UNAUTHENTICATED` usually indicates an invalid key, `403`/`PERMISSION_DENIED` indicates the key lacks access, `404`/`NOT_FOUND` indicates an unavailable model name, and `429`/`RESOURCE_EXHAUSTED` indicates quota or rate limiting. Verify that `GEMINI_MODEL` is available to the project that owns the configured key before changing it.

For local development, leave `AI_PROVIDER` unset or set it to `ollama`, start Ollama, and run Uvicorn from this directory. The Procfile's fallback port is `8000`.
