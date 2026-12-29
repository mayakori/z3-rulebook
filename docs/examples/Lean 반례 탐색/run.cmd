@echo off
setlocal
pushd "%~dp0" || exit /b 2
set "lean=%LOCALAPPDATA%\Rulegraph\Toolchains\lean-4.22.0-windows\bin\lean.exe"
if not exist "%lean%" set "lean=lean.exe"
"%lean%" -DwarningAsError=true --run Explore.lean %*
set "status=%errorlevel%"
popd
exit /b %status%
