@echo off
chcp 936 >nul
cd /d "%~dp0"
title mini-stats :3300
set "PORT=3300"
node server.js
