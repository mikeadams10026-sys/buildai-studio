#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/buildai-studio/offline-ai"
LLAMA_DIR="${BUILDIAI_LLAMA_DIR:-$HOME/projects/llama.cpp}"
SERVER_BIN="$LLAMA_DIR/build/bin/llama-server"
MODEL_FILE="$DATA_ROOT/models/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"
MODEL_URL="http://127.0.0.1:9931"
MODEL_PID=""

THREADS="${OFFLINE_AI_THREADS:-2}"
CONTEXT_SIZE="${OFFLINE_AI_CONTEXT_SIZE:-2048}"
BATCH_SIZE="${OFFLINE_AI_BATCH_SIZE:-64}"
UBATCH_SIZE="${OFFLINE_AI_UBATCH_SIZE:-32}"

if [ ! -x "$SERVER_BIN" ] || [ ! -s "$MODEL_FILE" ]; then
  echo "Offline model is not installed. Run: npm run offline:install" >&2
  exit 1
fi

if ! curl --silent --fail "$MODEL_URL/v1/models" >/dev/null 2>&1; then
  echo "Starting the local Qwen model server..."
  "$SERVER_BIN" --model "$MODEL_FILE" --alias buildai-offline --host 127.0.0.1 --port 9931 --ctx-size "$CONTEXT_SIZE" --threads "$THREADS" --threads-batch 1 --batch-size "$BATCH_SIZE" --ubatch-size "$UBATCH_SIZE" --parallel 1 >"$DATA_ROOT/llama-server.log" 2>&1 &
  MODEL_PID=$!
  trap 'if [ -n "$MODEL_PID" ]; then kill "$MODEL_PID" 2>/dev/null || true; fi' EXIT INT TERM
  READY=0
  for _ in $(seq 1 180); do
    if ! kill -0 "$MODEL_PID" 2>/dev/null; then
      echo "The local model server stopped unexpectedly. Log:" >&2
      tail -n 40 "$DATA_ROOT/llama-server.log" >&2 || true
      exit 1
    fi
    if curl --silent --fail "$MODEL_URL/v1/models" >/dev/null 2>&1; then READY=1; break; fi
    sleep 1
  done
  if [ "$READY" -ne 1 ]; then
    echo "The model did not become ready. Check $DATA_ROOT/llama-server.log" >&2
    exit 1
  fi
fi

cd "$ROOT_DIR"
if [ ! -d node_modules ]; then
  echo "Node packages are missing. Install them once while connected: npm install" >&2
  exit 1
fi

export AI_MODE=offline
export OFFLINE_AI_BASE_URL="$MODEL_URL/v1"
export OFFLINE_AI_MODEL=buildai-offline
export OFFLINE_AI_MAX_TOKENS="${OFFLINE_AI_MAX_TOKENS:-2200}"
export OFFLINE_DATA_DIR="${OFFLINE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/buildai-studio}"
export PUBLIC_BASE_URL=""
export PORT="${PORT:-3000}"

echo "BuildAI Studio offline mode is starting at http://localhost:$PORT"
echo "Local project data: $OFFLINE_DATA_DIR/offline-store.json"
npm start
