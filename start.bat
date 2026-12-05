@echo off
setlocal
title Wukong Loadout Presetter
cd /d "%~dp0"

set "PORT=8642"
set "URL=http://localhost:%PORT%/"
set "PY="

echo.
echo   Wukong Loadout Presetter
echo   ------------------------

rem Prefer a tiny local web server so saved loadouts always live at the same address.
where python >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && set "PY=py"
if not defined PY goto :nopython

echo   Keep this window open while you use the app. Close it to stop.
echo   Changes you make in the app are saved to data\loadouts.json.
echo.
start "" "%URL%"
%PY% "%~dp0tools\server.py" %PORT%
goto :eof

:nopython
rem No Python: open the file directly. Everything still works offline.
echo   Python not found, opening index.html directly in your browser.
start "" "%~dp0index.html"
timeout /t 3 >nul
