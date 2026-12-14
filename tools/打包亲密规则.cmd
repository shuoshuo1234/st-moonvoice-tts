@echo off
chcp 65001 >nul
setlocal

set "NODE_BIN="
for /f "delims=" %%i in ('where node 2^>nul') do (
    set "NODE_BIN=%%i"
    goto :run_script
)

if exist "E:\C\SillyTavern-Community-0.1.0-alpha.8-win-x64\resources\runtime\node.exe" (
    set "NODE_BIN=E:\C\SillyTavern-Community-0.1.0-alpha.8-win-x64\resources\runtime\node.exe"
    goto :run_script
)

echo [错误] 未找到 Node.js，请先安装 Node.js 或将 node.exe 加入环境变量。
pause
exit /b 1

:run_script
"%NODE_BIN%" "%~dp0pack-intimate-rules.mjs" "%~1"
echo.
pause
