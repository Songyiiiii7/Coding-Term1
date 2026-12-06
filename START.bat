@echo off
setlocal EnableExtensions
cd /d "%~dp0" || exit /b 1

set "APP_URL=http://127.0.0.1:8502"
set "PYTHON=%CD%\.venv\Scripts\python.exe"
set "LOG_DIR=%CD%\exports\runtime"
set "LOG_OUT=%LOG_DIR%\streamlit-stdout.log"
set "LOG_ERR=%LOG_DIR%\streamlit-stderr.log"
set "PID_FILE=%LOG_DIR%\streamlit.pid"
set "SERVER_PID_FILE=%LOG_DIR%\streamlit-server.pid"

if not exist "app.py" (
    echo This launcher must remain beside app.py.
    pause
    exit /b 1
)

if not exist "%PYTHON%" (
    echo The IMMERSIVE THEATRE runtime is missing:
    echo %PYTHON%
    echo.
    echo Keep the .venv folder beside START.bat, or restore it from the original project.
    pause
    exit /b 1
)

if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

curl.exe -fsS --max-time 2 "%APP_URL%/_stcore/health" 2>nul | findstr.exe /x "ok" >nul
if not errorlevel 1 (
    echo IMMERSIVE THEATRE is already running.
    start "" "%APP_URL%"
    exit /b 0
)

echo Starting IMMERSIVE THEATRE in the background...
powershell.exe -NoProfile -Command "$p=Start-Process -FilePath '%PYTHON%' -ArgumentList @('-m','streamlit','run','app.py','--server.address','127.0.0.1','--server.port','8502','--server.headless','true','--browser.gatherUsageStats','false') -WorkingDirectory '%CD%' -WindowStyle Hidden -RedirectStandardOutput '%LOG_OUT%' -RedirectStandardError '%LOG_ERR%' -PassThru; Set-Content -LiteralPath '%PID_FILE%' -Value $p.Id -Encoding ascii"
if errorlevel 1 goto launch_failed

for /l %%I in (1,1,30) do (
    curl.exe -fsS --max-time 2 "%APP_URL%/_stcore/health" 2>nul | findstr.exe /x "ok" >nul
    if not errorlevel 1 goto ready
    ping.exe -n 2 127.0.0.1 >nul
)

:launch_failed
echo.
echo The server did not become ready. Review:
echo %LOG_ERR%
if exist "%LOG_ERR%" powershell.exe -NoProfile -Command "Get-Content -LiteralPath '%LOG_ERR%' -Tail 30"
pause
exit /b 1

:ready
for /f "tokens=5" %%P in ('netstat.exe -ano ^| findstr.exe "127.0.0.1:8502" ^| findstr.exe "LISTENING"') do >"%SERVER_PID_FILE%" echo %%P
echo Ready: %APP_URL%
start "" "%APP_URL%"
exit /b 0
