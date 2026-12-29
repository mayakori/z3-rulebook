@echo off
setlocal
pushd "%~dp0.." || exit /b 1
if not exist tests\frontend\node_modules\vite\package.json (
  call npm.cmd --prefix tests/frontend ci --ignore-scripts
  if errorlevel 1 goto :failed
)
node src-tauri\dev.mjs
if errorlevel 1 goto :failed
popd
exit /b 0
:failed
popd
exit /b 1
