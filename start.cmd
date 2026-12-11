@echo off
cd /d "%~dp0"
if not exist dist\index.html (
  echo Frontend build is missing. Run npm ci and npm run build.
  pause
  exit /b 1
)
if exist .venv\Scripts\python.exe (
  .venv\Scripts\python.exe server.py
) else (
  python server.py
)
pause
