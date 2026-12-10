@echo off
rem Double-click this file to start the weather map.
rem Close this window to stop it.
cd /d "%~dp0"
if not exist node_modules (
  echo First run: downloading the libraries...
  call npm install
)
rem Open the globe in your browser after a few seconds, once the server is up.
start "" cmd /c "timeout /t 4 >nul & start http://localhost:5173/globe.html"
npm run dev
