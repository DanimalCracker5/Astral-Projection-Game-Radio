#!/usr/bin/env bash
# One-time setup for the game <-> radio website sync on an always-on Ubuntu PC.
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/DanimalCracker5/Astral-Projection-Game-Radio/master/tools/sync/install.sh)
#
# or, from a clone of this repo:  bash tools/sync/install.sh
#
# Safe to run again: it skips anything already done and refreshes the timer.
set -euo pipefail

OWNER="${OWNER:-DanimalCracker5}"
GAME_REPO="${GAME_REPO:-Astral}"
RADIO_REPO="${RADIO_REPO:-Astral-Projection-Game-Radio}"
GAME_BRANCH="${GAME_BRANCH:-main}"
RADIO_BRANCH="${RADIO_BRANCH:-master}"
GAME_RADIO_PATH="${GAME_RADIO_PATH:-Astral/Assets/Radio}"
BASE_DIR="${BASE_DIR:-$HOME/astral-radio-sync}"
SYNC_EVERY_MINUTES="${SYNC_EVERY_MINUTES:-15}"

GAME_DIR="$BASE_DIR/$GAME_REPO"
RADIO_DIR="$BASE_DIR/$RADIO_REPO"
CONFIG="$HOME/.config/astral-radio-sync.conf"
UNIT=astral-radio-sync

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" -ne 0 ] || { echo "Run this as your normal user, not with sudo. It asks for your password when it needs it."; exit 1; }

step "Installing git, Git LFS, rsync and curl"
sudo apt-get update -qq
sudo apt-get install -y -qq git git-lfs rsync curl ca-certificates >/dev/null
git lfs install >/dev/null

step "Checking Node.js (needs version 18 or newer)"
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ "$(node_major)" -lt 18 ]; then
  sudo snap install node --classic --channel=20/stable
  export PATH="/snap/bin:$PATH"
fi
echo "Node $(node --version)"

step "Installing the GitHub CLI"
if ! command -v gh >/dev/null; then
  sudo mkdir -p -m 755 /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg >/dev/null
  sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    | sudo tee /etc/apt/sources.list.d/github-cli.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y -qq gh >/dev/null
fi
gh --version | head -1

step "Signing in to GitHub"
if ! gh auth status >/dev/null 2>&1; then
  echo "A one-time code appears below. Press Enter, approve it in the browser, and come back."
  gh auth login --hostname github.com --git-protocol https --web
fi
gh auth setup-git

step "Cloning the radio website into $RADIO_DIR"
mkdir -p "$BASE_DIR"
if [ ! -d "$RADIO_DIR/.git" ]; then
  git clone -b "$RADIO_BRANCH" "https://github.com/$OWNER/$RADIO_REPO.git" "$RADIO_DIR"
fi

step "Cloning only the game's Radio folder into $GAME_DIR"
if [ ! -d "$GAME_DIR/.git" ]; then
  git clone --filter=blob:none --no-checkout -b "$GAME_BRANCH" "https://github.com/$OWNER/$GAME_REPO.git" "$GAME_DIR"
  git -C "$GAME_DIR" sparse-checkout set "$GAME_RADIO_PATH"
  git -C "$GAME_DIR" checkout "$GAME_BRANCH"
fi

step "Setting the name on sync commits"
email="$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
for dir in "$GAME_DIR" "$RADIO_DIR"; do
  git -C "$dir" config user.name "Astral Radio Sync"
  git -C "$dir" config user.email "$email"
done

step "Saving settings to $CONFIG"
mkdir -p "$(dirname "$CONFIG")"
cat > "$CONFIG" <<EOF
# Read by tools/sync/sync.sh. Re-run install.sh after changing the interval.
GAME_DIR="$GAME_DIR"
RADIO_DIR="$RADIO_DIR"
GAME_BRANCH="$GAME_BRANCH"
RADIO_BRANCH="$RADIO_BRANCH"
GAME_RADIO_PATH="$GAME_RADIO_PATH"
EOF

step "Installing the 'astral-radio-sync' command"
chmod +x "$RADIO_DIR/tools/sync/sync.sh"
sudo ln -sf "$RADIO_DIR/tools/sync/sync.sh" /usr/local/bin/astral-radio-sync

step "Scheduling a sync every $SYNC_EVERY_MINUTES minutes"
sudo tee "/etc/systemd/system/$UNIT.service" >/dev/null <<EOF
[Unit]
Description=Sync the Astral game radio with the radio website
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$USER
Environment=HOME=$HOME
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
Environment=ASTRAL_SYNC_CONFIG=$CONFIG
ExecStart=$RADIO_DIR/tools/sync/sync.sh
Nice=10
EOF
sudo tee "/etc/systemd/system/$UNIT.timer" >/dev/null <<EOF
[Unit]
Description=Run the Astral radio sync every $SYNC_EVERY_MINUTES minutes

[Timer]
OnBootSec=2min
OnCalendar=*:0/$SYNC_EVERY_MINUTES
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now "$UNIT.timer" >/dev/null

step "Running the first sync now (the first one downloads all the audio, so it can take a few minutes)"
if sudo systemctl start "$UNIT.service"; then
  journalctl -u "$UNIT" -n 30 --no-pager -o cat
  printf '\n\033[1;32mAll set.\033[0m The sync runs every %s minutes, and also 2 minutes after the PC starts.\n' "$SYNC_EVERY_MINUTES"
else
  journalctl -u "$UNIT" -n 40 --no-pager -o cat
  printf '\n\033[1;31mThe first sync failed.\033[0m The log above says why. The timer will keep retrying.\n'
fi
cat <<EOF

Handy commands:
  astral-radio-sync log          show what the last syncs did
  astral-radio-sync now          sync right now instead of waiting
EOF
