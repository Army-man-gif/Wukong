@echo off
rem Double-click to make a new admin token. It asks for your Supabase service_role key.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-admin-token.ps1" %*
