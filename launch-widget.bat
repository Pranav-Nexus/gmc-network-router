@echo off
title GMC Network Router Keep-Alive
:loop
echo [%date% %time%] Starting GMC Network Router...
call npm start
echo [%date% %time%] Application exited. Restarting in 5 seconds...
timeout /t 5 >nul
goto loop
