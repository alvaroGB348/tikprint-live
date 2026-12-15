@echo off
title TikPrint Live - Impresora TikTok Live
cd /d "%~dp0"

set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not exist "%NODE_EXE%" (
    where node >nul 2>nul
    if %errorlevel%==0 (
        set "NODE_EXE=node"
    ) else (
        echo No se encontro Node.js instalado en el sistema.
        pause
        exit /b 1
    )
)

echo Iniciando TikPrint Live en http://localhost:3847 ...
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3847"
"%NODE_EXE%" src\server.js
pause
