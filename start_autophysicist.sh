#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js / npm was not found."
  echo "Please install Node.js 20 or newer from https://nodejs.org/ and run this file again."
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1 && ! command -v python >/dev/null 2>&1; then
  echo "Python was not found."
  echo "Please install Python 3.10 or newer and run this file again."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing frontend dependencies..."
  npm install
fi

if [ ! -d "server/node_modules" ]; then
  echo "Installing backend dependencies..."
  npm --prefix server install
fi

echo "Starting AutoPhysicist..."
npm run dev
