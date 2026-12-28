@echo off
chcp 65001 >nul
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
cd /d "%~dp0"

echo ==========================================================
echo コミケ席マップ＆巡回プランナー を専用アプリウィンドウで起動しています...
echo ==========================================================

start "" /b cmd /c ""%LOCALAPPDATA%\Programs\nodejs\npm.cmd" run dev"

timeout /t 2 /nobreak >nul

set "CHROME_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe"
set "EDGE_PATH=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

if exist "%CHROME_PATH%" (
  start "" "%CHROME_PATH%" --app=http://localhost:5173
) else if exist "%EDGE_PATH%" (
  start "" "%EDGE_PATH%" --app=http://localhost:5173
) else (
  start "" "http://localhost:5173"
)
