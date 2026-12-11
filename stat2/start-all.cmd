@echo off
cd /d "%~dp0"
title mini-stats demo
echo ==========================================
echo    mini-stats local demo
echo ==========================================
echo.

netstat -ano | findstr LISTENING | findstr ":3300 " >nul
if not errorlevel 1 goto HAS3300
echo step 1/2 - start stats service on port 3300 ...
start "mini-stats-3300" /min cmd /c run-stat.cmd
goto CHK3400
:HAS3300
echo step 1/2 - stats service 3300 already running, skip
:CHK3400
echo.

netstat -ano | findstr LISTENING | findstr ":3400 " >nul
if not errorlevel 1 goto HAS3400
echo step 2/2 - start demo site on port 3400 ...
start "demo-site-3400" /min cmd /c run-demo.cmd
goto WAIT
:HAS3400
echo step 2/2 - demo site 3400 already running, skip
:WAIT
echo.

ping -n 3 127.0.0.1 >nul
start "" http://127.0.0.1:3400/
echo Demo site   : http://127.0.0.1:3400/
echo Admin panel : http://127.0.0.1:3300/admin
echo.
echo Browser opened. This window can be closed,
echo but keep the two minimized windows alive.
echo.
pause
