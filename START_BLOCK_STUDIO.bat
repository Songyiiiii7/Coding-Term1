@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
 echo The existing Stage Atlas Python environment is missing. Restore it before starting.
 exit /b 1
)
.venv\Scripts\python.exe -m streamlit run app.py --server.address 127.0.0.1 --server.port 8502 --browser.gatherUsageStats false
