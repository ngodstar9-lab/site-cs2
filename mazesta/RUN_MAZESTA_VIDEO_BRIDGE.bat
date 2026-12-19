@echo off
setlocal
cd /d "%~dp0"
echo.
echo  MAZESTA ASTRAL - LOCAL VIDEO BRIDGE
echo  Keep this window open while using Video Studio.
echo  ComfyUI must already be running at http://127.0.0.1:8188
echo.
where py >nul 2>nul
if not errorlevel 1 (
  py -3 video-bridge.py
) else (
  python video-bridge.py
)
if errorlevel 1 (
  echo.
  echo The local bridge stopped with an error.
  pause
)
