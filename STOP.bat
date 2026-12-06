@echo off
setlocal EnableExtensions
cd /d "%~dp0" || exit /b 1
set "EXPECTED_PYTHON=%CD%\.venv\Scripts\python.exe"
set "PID_FILE=%CD%\exports\runtime\streamlit.pid"
set "SERVER_PID_FILE=%CD%\exports\runtime\streamlit-server.pid"

if not exist "%PID_FILE%" (
    echo No IMMERSIVE THEATRE server PID was recorded.
    exit /b 0
)

set /p APP_PID=<"%PID_FILE%"
set "SERVER_PID="
if exist "%SERVER_PID_FILE%" set /p SERVER_PID=<"%SERVER_PID_FILE%"
powershell.exe -NoProfile -Command "$parent=Get-Process -Id %APP_PID% -ErrorAction SilentlyContinue; if(-not $parent){exit 0}; if($parent.Path -ine '%EXPECTED_PYTHON%'){Write-Error 'Launcher PID path mismatch.'; exit 2}; $child=Get-Process -Id '%SERVER_PID%' -ErrorAction SilentlyContinue; if($child -and $child.ProcessName -eq 'python' -and [math]::Abs(($child.StartTime-$parent.StartTime).TotalSeconds) -lt 10){Stop-Process -Id $child.Id -Force}; Stop-Process -Id $parent.Id -Force"
if errorlevel 1 (
    echo The recorded process was not stopped because it could not be verified safely.
    exit /b 1
)

del "%PID_FILE%" >nul 2>nul
del "%SERVER_PID_FILE%" >nul 2>nul
echo IMMERSIVE THEATRE stopped.
exit /b 0
