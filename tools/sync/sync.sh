#!/usr/bin/env bash
# Keeps the radio website in step with the game.
#
# The game's Astral/Assets/Radio folder is the master copy:
#   1. Audio uploaded to this repo's inbox/ folder is moved into the game and pushed.
#   2. Every station and ad-set folder in the game is mirrored into music/ here, so a
#      song deleted from the game disappears from the site and a new one appears.
#   3. tools/build-manifest.mjs regenerates the library, and the result is pushed.
#
# Settings come from ~/.config/astral-radio-sync.conf (written by install.sh).
#   astral-radio-sync        sync right now
#   astral-radio-sync log    show what the recent syncs did
set -euo pipefail

CONFIG="${ASTRAL_SYNC_CONFIG:-$HOME/.config/astral-radio-sync.conf}"
# shellcheck disable=SC1090
[ -f "$CONFIG" ] && . "$CONFIG"

GAME_DIR="${GAME_DIR:-$HOME/astral-radio-sync/Astral}"
RADIO_DIR="${RADIO_DIR:-$HOME/astral-radio-sync/Astral-Projection-Game-Radio}"
GAME_BRANCH="${GAME_BRANCH:-main}"
RADIO_BRANCH="${RADIO_BRANCH:-master}"
GAME_RADIO_PATH="${GAME_RADIO_PATH:-Astral/Assets/Radio}"
# Set DRY_RUN=1 to do everything locally without pushing anything.
DRY_RUN="${DRY_RUN:-0}"

# Audio the game imports and a browser can also play.
AUDIO_EXTS=(mp3 wav ogg)

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
die() { log "ERROR: $*"; exit 1; }

is_audio() {
  local ext="${1##*.}"
  ext="${ext,,}"
  local wanted
  for wanted in "${AUDIO_EXTS[@]}"; do [ "$ext" = "$wanted" ] && return 0; done
  return 1
}

# Brings a clone up to date with its remote branch, keeping any local commits on top.
update_repo() {
  local dir="$1" branch="$2"
  git -C "$dir" checkout -q "$branch"
  git -C "$dir" fetch -q origin "$branch"
  if ! git -C "$dir" diff --quiet || ! git -C "$dir" diff --cached --quiet; then
    die "$dir has uncommitted changes. This clone is managed by the sync; reset it with: git -C '$dir' reset --hard origin/$branch"
  fi
  git -C "$dir" rebase -q "origin/$branch" || { git -C "$dir" rebase --abort || true; die "Could not update $dir from origin/$branch"; }
}

push_repo() {
  local dir="$1" branch="$2"
  if [ "$DRY_RUN" = "1" ]; then log "DRY_RUN: not pushing $(basename "$dir")"; return 0; fi
  [ -z "$(git -C "$dir" log --oneline "origin/$branch..HEAD")" ] && return 0
  local attempt
  for attempt in 1 2 3 4; do
    if git -C "$dir" push -q origin "HEAD:$branch"; then log "Pushed $(basename "$dir") to $branch"; return 0; fi
    log "Push of $(basename "$dir") failed (attempt $attempt), retrying"
    sleep $((attempt * 5))
    git -C "$dir" fetch -q origin "$branch"
    git -C "$dir" rebase -q "origin/$branch" || { git -C "$dir" rebase --abort || true; die "Could not rebase $(basename "$dir") onto origin/$branch"; }
  done
  die "Could not push $(basename "$dir")"
}

# Finds a child folder by name, ignoring upper/lower case. Prints the real name.
match_dir() {
  local parent="$1" wanted="$2" entry
  for entry in "$parent"/*/; do
    entry="$(basename "$entry")"
    if [ "${entry,,}" = "${wanted,,}" ]; then printf '%s' "$entry"; return 0; fi
  done
  return 1
}

# A folder is a station or ad set when Unity has its .asset next to the audio.
has_asset() { compgen -G "$1/*.asset" > /dev/null; }

# Step 1: move uploads from inbox/<Station>/ and inbox/ADS/<Ad Set>/ into the game.
process_inbox() {
  local inbox="$RADIO_DIR/inbox" game_radio="$GAME_DIR/$GAME_RADIO_PATH"
  [ -d "$inbox" ] || return 0
  local moved=() skipped=0 file rel first second dest_dir name

  while IFS= read -r -d '' file; do
    rel="${file#"$inbox"/}"
    name="$(basename "$file")"
    [[ "$name" == .* || "$name" == README* ]] && continue
    if ! is_audio "$name"; then
      log "Inbox: skipping '$rel' (use .mp3, .wav or .ogg)"; skipped=$((skipped + 1)); continue
    fi

    IFS='/' read -r first second _ <<< "$rel"
    dest_dir=""
    if [ "${first,,}" = "ads" ] && [ "$rel" != "$first/$name" ]; then
      local ads_dir set_dir
      ads_dir="$(match_dir "$game_radio" ADS)" && set_dir="$(match_dir "$game_radio/$ads_dir" "$second")" \
        && dest_dir="$game_radio/$ads_dir/$set_dir"
    elif [ "$rel" = "$first/$name" ]; then
      local station_dir
      station_dir="$(match_dir "$game_radio" "$first")" && dest_dir="$game_radio/$station_dir"
    fi

    if [ -z "$dest_dir" ] || ! has_asset "$dest_dir"; then
      log "Inbox: no station or ad set in the game matches '$rel'. Left it in the inbox."
      skipped=$((skipped + 1)); continue
    fi
    if [ -e "$dest_dir/$name" ]; then
      log "Inbox: '$name' already exists in ${dest_dir#"$GAME_DIR"/}. Replacing it."
    fi

    cp -f "$file" "$dest_dir/$name"
    git -C "$GAME_DIR" add -- "${dest_dir#"$GAME_DIR"/}/$name"
    git -C "$RADIO_DIR" rm -q -- "${file#"$RADIO_DIR"/}"
    moved+=("${dest_dir#"$game_radio"/}/$name")
    log "Inbox: added '$name' to ${dest_dir#"$game_radio"/}"
  done < <(find "$inbox" -type f -print0 | sort -z)

  if [ "${#moved[@]}" -gt 0 ]; then
    local list
    list="$(printf -- '- %s\n' "${moved[@]}")"
    git -C "$GAME_DIR" commit -q -m "Radio: add ${#moved[@]} file(s) from the website inbox" -m "$list" \
      -m "Unity adds these to their station or ad set the next time the project is opened."
    git -C "$RADIO_DIR" commit -q -m "Inbox: moved ${#moved[@]} file(s) into the game" -m "$list"
    push_repo "$GAME_DIR" "$GAME_BRANCH"
  fi
  [ "$skipped" -gt 0 ] && log "Inbox: $skipped file(s) left in the inbox"
  return 0
}

# Keeps one empty upload folder per station and ad set, so each has an upload link.
refresh_inbox_folders() {
  local game_radio="$GAME_DIR/$GAME_RADIO_PATH" inbox="$RADIO_DIR/inbox" dir name ads_dir
  mkdir -p "$inbox"
  ads_dir="$(match_dir "$game_radio" ADS || true)"
  for dir in "$game_radio"/*/; do
    name="$(basename "$dir")"
    [ "$name" = "$ads_dir" ] && continue
    [ "${name,,}" = "none" ] && continue
    has_asset "$dir" || continue
    mkdir -p "$inbox/$name" && touch "$inbox/$name/.gitkeep"
  done
  if [ -n "$ads_dir" ]; then
    for dir in "$game_radio/$ads_dir"/*/; do
      [ -d "$dir" ] || continue
      has_asset "$dir" || continue
      name="$(basename "$dir")"
      mkdir -p "$inbox/ADS/$name" && touch "$inbox/ADS/$name/.gitkeep"
    done
  fi
  # Drop upload folders for stations or ad sets that no longer exist in the game.
  for dir in "$inbox"/*/ "$inbox"/ADS/*/; do
    [ -d "$dir" ] || continue
    rel="${dir#"$inbox"/}"; rel="${rel%/}"
    [ "$rel" = "ADS" ] && continue
    if [ ! -d "$game_radio/$rel" ] && [ -z "$(find "$dir" -type f ! -name .gitkeep -print -quit)" ]; then
      rm -rf "$dir"
    fi
  done
}

# Step 2: copy the game's audio into music/, deleting anything the game no longer has.
mirror_music() {
  local src="$GAME_DIR/$GAME_RADIO_PATH/" dest="$RADIO_DIR/music/"
  [ -d "$src" ] || die "Game radio folder not found: $src"

  log "Downloading the game's radio audio (Git LFS)"
  git -C "$GAME_DIR" lfs pull --include="$GAME_RADIO_PATH/**" --exclude=""

  # Never publish a Git LFS pointer in place of a real song.
  local pointer
  pointer="$(grep -rlI --include='*.mp3' --include='*.wav' --include='*.ogg' \
    --include='*.MP3' --include='*.WAV' --include='*.OGG' '^version https://git-lfs' "$src" 2>/dev/null | head -1 || true)"
  [ -n "$pointer" ] && die "Audio was not downloaded from Git LFS: $pointer"

  local filters=(--filter='P manifest.json' --include='*/')
  local ext
  for ext in "${AUDIO_EXTS[@]}"; do filters+=(--include="*.$ext" --include="*.${ext^^}"); done
  filters+=(--exclude='*')

  rsync -a --delete --delete-excluded --prune-empty-dirs "${filters[@]}" "$src" "$dest"
}

main() {
  command -v git >/dev/null || die "git is not installed"
  command -v git-lfs >/dev/null || die "git-lfs is not installed"
  command -v node >/dev/null || die "node is not installed"
  command -v rsync >/dev/null || die "rsync is not installed"
  [ -d "$GAME_DIR/.git" ] || die "Game clone not found at $GAME_DIR (run install.sh)"
  [ -d "$RADIO_DIR/.git" ] || die "Radio clone not found at $RADIO_DIR (run install.sh)"

  # Only one sync at a time.
  exec 9>"${XDG_RUNTIME_DIR:-/tmp}/astral-radio-sync.lock"
  flock -n 9 || { log "Another sync is already running"; exit 0; }

  log "Updating clones"
  update_repo "$GAME_DIR" "$GAME_BRANCH"
  update_repo "$RADIO_DIR" "$RADIO_BRANCH"

  process_inbox
  mirror_music
  refresh_inbox_folders

  log "Rebuilding the website library"
  (cd "$RADIO_DIR" && node tools/build-manifest.mjs)

  git -C "$RADIO_DIR" add -A -- music index.html inbox
  if git -C "$RADIO_DIR" diff --cached --quiet; then
    log "Website already matches the game"
  else
    local summary game_commit
    summary="$(git -C "$RADIO_DIR" diff --cached --name-status -- music | grep -iE '\.(mp3|wav|ogg)$' \
      | sed -e 's#\tmusic/#  #' -e 's/^A/added  /' -e 's/^D/removed/' -e 's/^M/updated/' | head -50 || true)"
    game_commit="$(git -C "$GAME_DIR" rev-parse --short HEAD)"
    git -C "$RADIO_DIR" commit -q -m "Sync radio library from the game ($game_commit)" -m "${summary:-Library manifest refreshed.}"
    log "Website changes:"; printf '%s\n' "${summary:-  manifest only}"
  fi
  push_repo "$RADIO_DIR" "$RADIO_BRANCH"
  log "Done"
}

case "${1:-now}" in
  now|run|sync) main ;;
  log|logs) journalctl -u astral-radio-sync -n "${2:-60}" --no-pager -o cat 2>/dev/null \
      || sudo journalctl -u astral-radio-sync -n "${2:-60}" --no-pager -o cat ;;
  *) echo "Usage: astral-radio-sync [now|log]"; exit 2 ;;
esac
exit 0
