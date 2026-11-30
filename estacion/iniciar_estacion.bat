@echo off
rem Levanta la Estacion de Onda en http://127.0.0.1:8765 (deja esta ventana abierta).
setlocal
set "BASE=%ONDA_ESTACION_DIR%"
if "%BASE%"=="" set "BASE=C:\OndaEstacion"
set "PY=%BASE%\.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo [!] Falta instalar: ejecuta instalar.bat
  pause
  exit /b 1
)
rem Deno y las herramientas del entorno, primero en el PATH (yt-dlp las busca ahi)
set "PATH=%BASE%\.venv\Scripts;%PATH%"
title Estacion de Onda
"%PY%" -m onda_estacion
pause
