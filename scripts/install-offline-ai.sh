#!/usr/bin/env bash
set -euo pipefail

DATA_ROOT="\${XDG_DATA_HOME:-$HOME/.local/share}/buildai-studio/offline-ai"
LLAMA_DIR="\${BUILDIAI_LLAMA_DIR:-$HOME/projects/llama.cpp}"
MODEL_DIR="$DATA_ROOT/models"
MODEL_FILE="$MODEL_DIR/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"
MODEL_URL="https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"

case "$(uname -m)" in
  aarch64|arm64|x86_64|x86_64h) ;;
  *) echo "Unsupported CPU architecture: $(uname -m)" >&2; exit 1 ;;
esac

if ! command -v cmake >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v c++ >/dev/null 2>&1; then
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "Install cmake, git, curl and a C/C++ build toolchain, then rerun this script." >&2
    exit 1
  fi
  if ! command -v sudo >/dev/null 2>&1; then
    echo "Please install build-essential cmake git curl using your system package manager." >&2
    exit 1
  fi
  sudo apt-get update
  sudo apt-get install -y build-essential cmake git curl
fi

mkdir -p "$DATA_ROOT" "$MODEL_DIR" "$(dirname "$LLAMA_DIR")"
if [ ! -d "$LLAMA_DIR/.git" ]; then
  echo "Downloading llama.cpp source..."
  git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "$LLAMA_DIR"
fi

echo "Building llama-server using one CPU build job..."
cmake -S "$LLAMA_DIR" -B "$LLAMA_DIR/build" -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DLLAMA_BUILD_TESTS=OFF
cmake --build "$LLAMA_DIR/build" --config Release --target llama-server -j1

if [ ! -s "$MODEL_FILE" ]; then
  echo "Downloading the Qwen2.5-Coder 0.5B model (approximately 491 MB)..."
  curl --location --fail --retry 3 --output "$MODEL_FILE.part" "$MODEL_URL"
  mv "$MODEL_FILE.part" "$MODEL_FILE"
fi

if [ ! -x "$LLAMA_DIR/build/bin/llama-server" ]; then
  echo "Could not find llama-server at $LLAMA_DIR/build/bin/llama-server." >&2
  exit 1
fi

echo
echo "Offline model installed successfully."
echo "Model: $MODEL_FILE"
echo "Next: npm run offline:start"
