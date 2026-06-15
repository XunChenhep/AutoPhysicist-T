@echo off
setlocal
set ROOT=%~dp0..
python "%ROOT%\src\skeleton_flow.py" --source "arXiv:2512.01836" --source-type arxiv
endlocal
