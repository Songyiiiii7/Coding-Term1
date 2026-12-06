@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
 echo Run SETUP_AI.bat from your original Stage_Atlas project, after installing the update.
 pause
 exit /b 1
)
echo One-time AI setup: downloading PyTorch and model files. Keep this window open.
.venv\Scripts\python.exe -u ai3d_runtime\setup_ai.py
pause
