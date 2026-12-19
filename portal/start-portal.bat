@echo off
setlocal
title Build and Deploy portal
rem Starts the Build and Deploy portal (http://localhost:5173) via start-portal.ps1.
rem   start-portal.bat           normal start (asks for Jenkins user ID / API token if not set, opens the browser)
rem   start-portal.bat -Build    force a UI rebuild (it also rebuilds by itself when web\src is newer than dist, and pulls the latest code first)
rem   start-portal.bat -Check    print Jenkins projects and deploy-job choices, then exit
rem The window stays open when the portal stops, so any error stays readable.
cd /d "%~dp0"
if errorlevel 1 goto :fail_dir
where node >nul 2>nul
if errorlevel 1 goto :no_node
where powershell >nul 2>nul
if errorlevel 1 goto :no_ps
echo Starting the portal from %CD% ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\start-portal.ps1" %*
echo.
echo The portal stopped (exit code %ERRORLEVEL%). Scroll up for the reason.
goto :end
:fail_dir
echo Could not open the portal folder: %~dp0
goto :end
:no_node
echo Node.js was not found on PATH. Install the LTS version from https://nodejs.org, then run this again.
goto :end
:no_ps
echo PowerShell was not found on PATH.
:end
echo.
pause
