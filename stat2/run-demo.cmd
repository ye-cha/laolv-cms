@echo off
chcp 936 >nul
cd /d "%~dp0"
title demo site :3400
set "STAT_URL=http://127.0.0.1:3300"
set "SITE_ID=1435e740"
set "PORT=3400"
node demo-server.js
