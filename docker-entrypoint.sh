#!/bin/sh
set -e

echo "Running database migrations..."

goose -dir /app/db/migrations postgres "$MINI_HERMES_DATABASE_URL" up

echo "Starting Mini Hermes API..."

exec /usr/local/bin/mini-hermes-api