@echo off
REM ============================================================================
REM  molecule-engine 停止开发服务
REM ============================================================================

setlocal
cd /d "%~dp0\.."

echo [stop] 关闭占用 3002 / 5174 的进程 ...

for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3002.*LISTENING"') do (
    echo   kill pid=%%p (backend)
    taskkill /F /PID %%p >nul 2>&1
)
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":5174.*LISTENING"') do (
    echo   kill pid=%%p (frontend)
    taskkill /F /PID %%p >nul 2>&1
)

echo done.
endlocal
