@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
set "app=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%app%" goto missing
if not exist "%~dp0web\panel-manifest.json" goto missing
start "" "%app%" "%~dp0desktop\main.cjs"
exit /b

:missing
echo Please follow README.md to install the desktop runtime and build the dashboard.
pause
exit /b 1
