import unittest

from main import ChatMessage, SYSTEM_INSTRUCTION, build_ollama_messages


class DeveloperIdentityTests(unittest.TestCase):
    def test_application_identity_covers_profile_and_question_variants(self):
        for detail in (
            "Suryanshu Satyaprangya Das",
            "Mr. Suryanshu",
            "independent developer",
            "MCA student at IGIT Sarang",
            "developed, created, built, or founded",
            "Hindi",
            "Hinglish",
        ):
            with self.subTest(detail=detail):
                self.assertIn(detail, SYSTEM_INSTRUCTION)

    def test_system_identity_is_prepended_for_new_and_existing_chats(self):
        for history in (
            [ChatMessage(role="user", content="Who created you?")],
            [
                ChatMessage(role="user", content="Namaste"),
                ChatMessage(role="assistant", content="Namaste!"),
                ChatMessage(role="user", content="Who built LUMORA AI?")
            ],
        ):
            with self.subTest(history_length=len(history)):
                payload = build_ollama_messages(history)
                self.assertEqual(payload[0]["role"], "system")
                self.assertEqual(payload[0]["content"], SYSTEM_INSTRUCTION)
                self.assertEqual(payload[1:], [message.dict() for message in history])

    def test_prompt_does_not_attribute_model_training_to_developer(self):
        self.assertIn("Do not claim that Suryanshu personally trained", SYSTEM_INSTRUCTION)
        self.assertIn("distinguish creating this app from training its model", SYSTEM_INSTRUCTION)


if __name__ == "__main__":
    unittest.main()
