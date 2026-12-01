@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  析数台正在启动...
echo  浏览器地址: http://127.0.0.1:8080
echo  请保持此窗口开启。按 Ctrl+C 可结束服务。
echo.
"%~dp0node.exe" "%~dp0server.cjs" --open
echo.
echo 服务已停止。按任意键关闭窗口。
pause >nul
