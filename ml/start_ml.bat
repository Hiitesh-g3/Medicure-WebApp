@echo off
title MediCure ML Service
echo =========================================
echo     Starting MediCure ML Microservice
echo =========================================

REM Change directory to script folder
cd /d %~dp0

REM ---------------------------
REM Activate Virtual Environment
REM ---------------------------
echo Activating virtual environment...
call venv\Scripts\activate.bat

if %errorlevel% neq 0 (
    echo [ERROR] Failed to activate virtual environment!
    echo Make sure venv exists: python -m venv venv
    pause
    exit /b
)

REM ---------------------------
REM Set Environment Variables
REM ---------------------------
echo Loading environment from .env ...

REM Secrets are read from ml\.env (see .env.example), never set here
set PATH=%PATH%;C:\Program Files\Tesseract-OCR

REM ---------------------------
REM Start Uvicorn ML API
REM ---------------------------
echo Starting ML Service on port 9000...
echo =========================================

uvicorn ml_api:app --host 127.0.0.1 --port 9000 --reload --env-file .env

echo -----------------------------------------
echo Server stopped or crashed.
pause
