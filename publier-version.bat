@echo off
title Midcord - publier une nouvelle version
cd /d "%~dp0"
where git >nul 2>nul || (echo Git est introuvable. Telecharge-le sur https://git-scm.com & pause & exit /b 1)
for /f "tokens=2 delims=:, " %%a in ('findstr /c:"\"version\"" package.json') do set ACTUELLE=%%~a
echo Version actuelle : %ACTUELLE%
set /p V=Numero de la nouvelle version (ex. 1.0.1) : 
if "%V%"=="" (echo Aucune version saisie. & pause & exit /b 1)
call npm version %V% --no-git-tag-version --allow-same-version >nul || (pause & exit /b 1)
git add -A
git commit -m "Midcord %V%"
git tag v%V%
git push
git push --tags
echo.
echo GitHub construit la version %V% (environ 5 minutes, onglet Actions).
echo Pour la proposer dans le launcher, mets "version": "%V%" pour ednid-chat (Midcord) dans catalog.json du launcher.
pause
