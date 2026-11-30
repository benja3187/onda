@echo off
rem Instala la Estacion de Onda (primera vez). Lo pesado va FUERA de OneDrive.
setlocal
set "BASE=%ONDA_ESTACION_DIR%"
if "%BASE%"=="" set "BASE=C:\OndaEstacion"
set "PY=%BASE%\.venv\Scripts\python.exe"

echo.
echo === Estacion de Onda: instalando en %BASE% ===
echo (PyTorch con CUDA y los modelos ocupan varios GB)
echo.

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [!] No encuentro FFmpeg. Instalalo con:  winget install Gyan.FFmpeg
  echo     y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)

if not exist "%PY%" (
  py -3.12 -m venv "%BASE%\.venv" || (echo [!] Necesitas Python 3.12 ^(python.org^) & pause & exit /b 1)
)
"%PY%" -m pip install --upgrade pip
"%PY%" -m pip install --no-cache-dir -r "%~dp0requirements.txt" || (echo [!] Fallo la instalacion & pause & exit /b 1)
"%PY%" -m pip install --no-cache-dir --no-deps -e "%~dp0." || (echo [!] Fallo la instalacion & pause & exit /b 1)

echo.
echo Listo. Para usarla: iniciar_estacion.bat
echo Primera prueba de velocidad (opcional):  "%PY%" -m onda_estacion.medir
pause
