@echo off
chcp 65001 >nul
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
cd /d "%~dp0"
echo ==========================================================
echo コミケ席マップ直塗り＆巡回プランナー (PWA) を起動しています...
echo PCからは http://localhost:5173 を開いてください。
echo 同一Wi-Fiのスマホからは表示される Network URL を開けます。
echo ==========================================================
call "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" run dev
pause
