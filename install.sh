#!/bin/bash
set -e

cd "$(dirname "$0")"

echo "==> Checking Node.js..."
node -v
npm -v

echo "==> Installing dependencies..."
npm install

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "Created .env. Please edit WEB_READER_API_KEY."
fi

echo "Done."
