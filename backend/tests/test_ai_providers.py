import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
import httpx

import main


class ProviderSelectionTests(unittest.TestCase):
    def test_groq_model_defaults_and_environment_override(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(main.resolve_groq_model(), "openai/gpt-oss-120b")
        with patch.dict("os.environ", {"GROQ_MODEL": "groq/custom-model"}, clear=True):
            self.assertEqual(main.resolve_groq_model(), "groq/custom-model")

    def test_provider_selection_is_limited_to_supported_values(self):
        for configured, expected in (("ollama", "ollama"), ("gemini", "gemini"), ("groq", "groq")):
            with self.subTest(provider=configured), patch.dict("os.environ", {"AI_PROVIDER": configured}):
                self.assertEqual(main.resolve_ai_provider(), expected)

        with patch.dict("os.environ", {"AI_PROVIDER": "other"}):
            with self.assertRaises(ValueError):
                main.resolve_ai_provider()

    def test_render_cors_falls_back_to_known_frontend_origin(self):
        for value in (None, "", "   "):
            with self.subTest(configured=value):
                self.assertEqual(
                    main.resolve_cors_origins(value, is_render=True),
                    ["https://lumora-ai-2sd.pages.dev"],
                )

    def test_explicit_cors_origins_are_used_on_render(self):
        self.assertEqual(
            main.resolve_cors_origins("https://lumora.example, https://admin.example", is_render=True),
            ["https://lumora.example", "https://admin.example"],
        )
        for value in ("*", "https://lumora.example, *"):
            with self.subTest(origins=value), self.assertRaises(RuntimeError):
                main.resolve_cors_origins(value, is_render=True)

    def test_local_cors_defaults_are_preserved(self):
        self.assertEqual(main.resolve_cors_origins(None, is_render=False), main.LOCAL_CORS_ORIGINS)

    def test_gemini_messages_keep_instruction_and_compatible_history(self):
        contents = main.build_gemini_contents(
            [
                main.ChatMessage(role="user", content="Hello"),
                main.ChatMessage(role="assistant", content="Hi"),
                main.ChatMessage(role="user", content="Who created LUMORA AI?"),
            ]
        )
        self.assertEqual(
            contents,
            [
                {"role": "user", "parts": ["Hello"]},
                {"role": "model", "parts": ["Hi"]},
                {"role": "user", "parts": ["Who created LUMORA AI?"]},
            ],
        )
        self.assertIn("Suryanshu Satyaprangya Das", main.SYSTEM_INSTRUCTION)
        self.assertIn("1–3 sentences", main.SYSTEM_INSTRUCTION)

    def test_groq_health_reports_provider_status_model_and_no_key(self):
        with patch.object(main, "AI_PROVIDER", "groq"), patch.object(main, "GROQ_API_KEY", "test-secret"), patch.object(
            main, "GROQ_MODEL", "configured-model"
        ):
            response = TestClient(main.app).get("/health")
        self.assertEqual(
            response.json(),
            {
                "status": "ok",
                "provider": "groq",
                "provider_available": True,
                "provider_configured": True,
                "model": "configured-model",
            },
        )
        self.assertNotIn("test-secret", response.text)

    def test_groq_health_reports_missing_key(self):
        with patch.object(main, "AI_PROVIDER", "groq"), patch.object(main, "GROQ_API_KEY", ""):
            response = TestClient(main.app).get("/health")
        self.assertEqual(response.json()["status"], "provider_not_configured")
        self.assertFalse(response.json()["provider_configured"])


class ChatCompatibilityTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.auth_override = lambda: {"uid": "user-1"}
        main.app.dependency_overrides[main.require_firebase_user] = self.auth_override

    def tearDown(self):
        main.app.dependency_overrides.clear()

    def test_ollama_provider_preserves_response_shape_and_auth_dependency(self):
        payload = {"conversation_id": "conversation-1", "messages": [{"role": "user", "content": "Hello"}]}
        with (
            patch.object(main, "AI_PROVIDER", "ollama"),
            patch.object(main.requests, "post") as post,
        ):
            post.return_value.status_code = 200
            post.return_value.json.return_value = {"message": {"content": "Hi there."}}
            response = self.client.post("/api/chat", json=payload)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"conversation_id": "conversation-1", "response": "Hi there."})
        self.assertIn("json", post.call_args.kwargs)

    def test_gemini_provider_preserves_response_shape_and_auth_dependency(self):
        payload = {"conversation_id": "conversation-2", "messages": [{"role": "user", "content": "Hello"}]}
        with (
            patch.object(main, "AI_PROVIDER", "gemini"),
            patch.object(main, "generate_with_gemini", return_value="Hi there.") as generate,
        ):
            response = self.client.post("/api/chat", json=payload)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"conversation_id": "conversation-2", "response": "Hi there."})
        generate.assert_called_once()

    def test_groq_provider_preserves_response_shape_and_auth_dependency(self):
        payload = {"conversation_id": "conversation-groq", "messages": [{"role": "user", "content": "Hello"}]}
        with patch.object(main, "AI_PROVIDER", "groq"), patch.object(
            main, "generate_with_groq", return_value="Hi from Groq."
        ) as generate:
            response = self.client.post("/api/chat", json=payload)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"conversation_id": "conversation-groq", "response": "Hi from Groq."})
        generate.assert_called_once()

    def test_authentication_is_still_required(self):
        main.app.dependency_overrides.clear()
        response = self.client.post(
            "/api/chat",
            json={"conversation_id": "conversation-3", "messages": [{"role": "user", "content": "Hello"}]},
        )
        self.assertEqual(response.status_code, 401)

    def test_gemini_error_does_not_expose_exception_text(self):
        secret_marker = "sensitive-upstream-detail"
        client = type("Client", (), {})()
        client.models = type("Models", (), {})()
        client.models.generate_content = lambda **_kwargs: (_ for _ in ()).throw(
            RuntimeError(secret_marker)
        )
        client.close = lambda: None

        with (
            patch.object(main, "GEMINI_API_KEY", "test-key"),
            patch("google.genai.Client", return_value=client),
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_gemini([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 502)
        self.assertNotIn(secret_marker, error.exception.detail)
        self.assertNotIn("test-key", error.exception.detail)

    def test_gemini_error_log_includes_status_and_safe_reason_only(self):
        secret_marker = "AIza-secret-value"
        client = type("Client", (), {})()
        client.models = type("Models", (), {})()

        class ProviderError(Exception):
            code = 403
            message = "PERMISSION_DENIED: " + secret_marker

        client.models.generate_content = lambda **_kwargs: (_ for _ in ()).throw(
            ProviderError("https://example.invalid?key=" + secret_marker)
        )
        client.close = lambda: None

        with (
            patch.object(main, "GEMINI_API_KEY", "test-key"),
            patch("google.genai.Client", return_value=client),
            self.assertLogs(main.logger, level="WARNING") as captured,
        ):
            with self.assertRaises(HTTPException):
                main.generate_with_gemini([main.ChatMessage(role="user", content="Hello")])

        output = "\n".join(captured.output)
        self.assertIn("http_status=403", output)
        self.assertIn("detail=PERMISSION_DENIED", output)
        self.assertNotIn(secret_marker, output)
        self.assertNotIn("test-key", output)

    def test_gemini_transport_timeout_maps_to_504(self):
        client = type("Client", (), {})()
        client.models = type("Models", (), {})()
        client.models.generate_content = lambda **_kwargs: (_ for _ in ()).throw(
            httpx.ReadTimeout("upstream timeout detail")
        )
        client.close = lambda: None

        with patch.object(main, "GEMINI_API_KEY", "test-key"), patch(
            "google.genai.Client", return_value=client
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_gemini([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 504)
        self.assertEqual(error.exception.detail, "Gemini response timed out")

    def test_wrapped_gemini_transport_timeout_maps_to_504(self):
        client = type("Client", (), {})()
        client.models = type("Models", (), {})()

        def raise_wrapped_timeout(**_kwargs):
            try:
                raise httpx.ConnectTimeout("upstream timeout detail")
            except httpx.TimeoutException as timeout:
                raise RuntimeError("wrapper detail") from timeout

        client.models.generate_content = raise_wrapped_timeout
        client.close = lambda: None

        with patch.object(main, "GEMINI_API_KEY", "test-key"), patch(
            "google.genai.Client", return_value=client
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_gemini([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 504)

    def test_groq_request_uses_configured_model_history_and_parses_response(self):
        response = type("Response", (), {"status_code": 200})()
        response.json = lambda: {"choices": [{"message": {"content": "Groq reply"}}]}
        history = [
            main.ChatMessage(role="user", content="Hello"),
            main.ChatMessage(role="assistant", content="Hi"),
            main.ChatMessage(role="user", content="Continue"),
        ]
        with (
            patch.object(main, "GROQ_API_KEY", "test-secret"),
            patch.object(main, "GROQ_MODEL", "configured-model"),
            patch.object(main.requests, "post", return_value=response) as post,
        ):
            result = main.generate_with_groq(history)

        self.assertEqual(result, "Groq reply")
        self.assertEqual(post.call_args.args[0], main.GROQ_CHAT_COMPLETIONS_URL)
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Bearer test-secret")
        self.assertEqual(post.call_args.kwargs["json"]["model"], "configured-model")
        self.assertEqual(
            post.call_args.kwargs["json"]["messages"],
            [
                {"role": "system", "content": main.SYSTEM_INSTRUCTION},
                {"role": "user", "content": "Hello"},
                {"role": "assistant", "content": "Hi"},
                {"role": "user", "content": "Continue"},
            ],
        )

    def test_groq_missing_key_returns_safe_configuration_error(self):
        with patch.object(main, "GROQ_API_KEY", ""), patch.object(main.requests, "post") as post:
            with self.assertRaises(HTTPException) as error:
                main.generate_with_groq([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 503)
        post.assert_not_called()

    def test_groq_timeout_maps_to_504(self):
        with patch.object(main, "GROQ_API_KEY", "test-secret"), patch.object(
            main.requests, "post", side_effect=main.requests.exceptions.Timeout("secret-bearing timeout text")
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_groq([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 504)
        self.assertNotIn("secret-bearing", error.exception.detail)

    def test_groq_rate_limit_maps_to_429_without_upstream_body(self):
        response = type("Response", (), {"status_code": 429})()
        with patch.object(main, "GROQ_API_KEY", "test-secret"), patch.object(
            main.requests, "post", return_value=response
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_groq([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 429)
        self.assertNotIn("test-secret", error.exception.detail)

    def test_groq_invalid_response_returns_safe_502(self):
        response = type("Response", (), {"status_code": 200})()
        response.json = lambda: {"choices": []}
        with patch.object(main, "GROQ_API_KEY", "test-secret"), patch.object(
            main.requests, "post", return_value=response
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_groq([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 502)
        self.assertEqual(error.exception.detail, "Groq returned an invalid response")

    def test_groq_http_error_does_not_return_upstream_body(self):
        response = type("Response", (), {"status_code": 401, "text": "secret-bearing provider response"})()
        with patch.object(main, "GROQ_API_KEY", "test-secret"), patch.object(
            main.requests, "post", return_value=response
        ):
            with self.assertRaises(HTTPException) as error:
                main.generate_with_groq([main.ChatMessage(role="user", content="Hello")])
        self.assertEqual(error.exception.status_code, 502)
        self.assertNotIn("secret-bearing", error.exception.detail)
        self.assertNotIn("test-secret", error.exception.detail)


if __name__ == "__main__":
    unittest.main()
