@echo off
REM ============================================================================
REM  molecule-engine 一键开发启动 (Windows)
REM  用法: scripts\start-dev.bat
REM  作用: 同时拉起 Rust 后端 (3002) 和 Vite 前端 dev server (5174)
REM  日志: .\logs\backend.log 和 .\logs\frontend.log
REM  停止: scripts\stop-dev.bat
REM ============================================================================

setlocal ENABLEDELAYEDEXPANSION

cd /d "%~dp0\.."

if not exist "logs" mkdir logs
if not exist "target\release\molecule-engine.exe" (
    echo [ERROR] target\release\molecule-engine.exe 不存在,先 cargo build --release
    pause
    exit /b 1
)
if not exist "frontend\node_modules" (
    echo [INFO] 第一次跑,装前端依赖...
    pushd frontend
    call npm install
    popd
)

REM --- 杀掉旧进程 (如有) ---
echo [1/3] 清理旧进程 ...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3002.*LISTENING"') do (
    echo   kill backend pid=%%p
    taskkill /F /PID %%p >nul 2>&1
)
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":5174.*LISTENING"') do (
    echo   kill frontend pid=%%p
    taskkill /F /PID %%p >nul 2>&1
)

REM --- 启动后端 ---
echo [2/3] 启动后端 (127.0.0.1:3002) ...
start /B "" target\release\molecule-engine.exe serve --port 3002 --host 127.0.0.1 > logs\backend.log 2>&1

REM --- 启动前端 ---
echo [3/3] 启动前端 dev (127.0.0.1:5174) ...
start /B "" cmd /c "cd frontend && node node_modules\vite\bin\vite.js > ..\logs\frontend.log 2>&1"

REM --- 健康检查 ---
echo.
echo [wait] 等待服务就绪 ...
set URL0=http://127.0.0.1:3002/
set URL1=http://127.0.0.1:5174/
for /L %%i in (1,1,15) do (
    for /f %%a in ('curl -s -o nul -w "%%{http_code}" %URL0%') do set B=%%a
    for /f %%a in ('curl -s -o nul -w "%%{http_code}" %URL1%') do set F=%%a
    if not "!B!"=="000" if not "!F!"=="000" goto :OK
    echo   等待... (后端=!B! 前端=!F!)
    ping -n 2 127.0.0.1 >nul
)

:OK
echo.
echo  ╔════════════════════════════════════════╗
echo  ║   molecule-engine dev 已启动                ║
echo  ╠════════════════════════════════════════╣
echo  ║   前端: http://127.0.0.1:5174          ║
echo  ║   后端: http://127.0.0.1:3002          ║
echo  ║   日志: logs\backend.log               ║
echo  ║         logs\frontend.log              ║
echo  ║   停止: scripts\stop-dev.bat           ║
echo  ╚════════════════════════════════════════╝
echo.
endlocal
