@echo off
pushd "%~dp0" || exit /b 2
uv run --with z3-solver==4.15.4.0 python check_power_balance.py %*
set "check_exit=%ERRORLEVEL%"
popd
exit /b %check_exit%
