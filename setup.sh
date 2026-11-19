#!/usr/bin/env bash
# One-command setup for Ava: gets Docker running, asks your questions, starts everything.
#   ./setup.sh               first run: install Docker if needed, ask questions, start Ava
#   ./setup.sh --reconfigure ask the questions again
set -euo pipefail
cd "$(dirname "$0")"

yes_no() {  # ask "question" -> true unless the answer starts with n
  read -r -p "$1 [Y/n] " answer
  [[ ! "$answer" =~ ^[Nn] ]]
}

# Use `docker compose` if it works, else the older `docker-compose` program.
pick_compose() {
  if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose"
  elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose"
  else echo "Docker is running, but Docker Compose is missing. Install the Compose plugin and run ./setup.sh again."; exit 1
  fi
}

install_docker() {
  if [[ "$(uname)" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
    yes_no "Docker is not installed. Install a lightweight Docker runtime (Colima) now?" || exit 1
    brew install colima docker docker-compose
    colima start
  elif [[ "$(uname)" == "Linux" ]]; then
    yes_no "Docker is not installed. Install it now with Docker's official script (needs sudo)?" || exit 1
    curl -fsSL https://get.docker.com | sh
    sudo systemctl start docker 2>/dev/null || true
    # Plain `docker` needs sudo until you log in again, so run Docker through sudo here.
    if ! docker info >/dev/null 2>&1; then docker() { sudo docker "$@"; }; fi
  elif [[ "$(uname)" == "Darwin" ]]; then
    echo "Docker is not installed. Install Homebrew (https://brew.sh) and run ./setup.sh again."; exit 1
  else
    echo "Docker is not installed. On Windows, open a WSL terminal and run ./setup.sh there."; exit 1
  fi
}

echo "Setting up Ava..."

if ! command -v docker >/dev/null 2>&1; then
  install_docker
elif ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then
    echo "Docker is installed but not running. Starting Colima..."
    colima start
  else
    echo "Docker is installed but not running. Start Docker, then run ./setup.sh again."; exit 1
  fi
fi

docker info >/dev/null 2>&1 || { echo "Docker still is not responding. Check that it is running, then run ./setup.sh again."; exit 1; }
pick_compose

if [[ ! -f .env || "${1:-}" == "--reconfigure" ]]; then
  $COMPOSE run --rm setup
else
  echo "Found your saved settings (.env). Skipping the questions."
  echo "To answer them again, run ./setup.sh --reconfigure"
fi

$COMPOSE up
