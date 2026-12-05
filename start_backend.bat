@echo off
cd C:\Users\dassu\Desktop\AI-CHATBOT\LUMORA-AI\backend
C:\Users\dassu\AppData\Local\Programs\Python\Python312\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload
pause