@echo off
setlocal
set "RULEGRAPH_DEV_CMD=1"
node "%~dp0dev.mjs" %*
exit /b %errorlevel%
