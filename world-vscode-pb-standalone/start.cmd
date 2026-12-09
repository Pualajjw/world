@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "node_modules\electron\dist\electron.exe" (
  call npm ci --no-audit --no-fund || goto :failed
)
node build.mjs || goto :failed
node launch.mjs %*
if errorlevel 1 goto :failed
popd
exit /b 0
:failed
pause
popd
exit /b 1
