@echo off
setlocal
cd /d "%~dp0"
python start.py --open
if errorlevel 1 (
    echo You can still open index.html to use the browser toolbox.
    pause
)
