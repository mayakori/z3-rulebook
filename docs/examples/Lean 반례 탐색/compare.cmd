@echo off
setlocal
pushd "%~dp0" || exit /b 2
for %%P in ("power 100 120 10 6" "power 100 120 8 6" "power 100 120 8 7" "forge 9 3 2 3 5 5" "forge 6 3 2 3 5 5" "forge 6 3 2 3 4 5") do (
  echo.
  echo lean --run Explore.lean %%~P
  call run.cmd %%~P
  if errorlevel 2 goto :failed
)
popd
if "%~1"=="" pause
exit /b 0
:failed
popd
if "%~1"=="" pause
exit /b 2
