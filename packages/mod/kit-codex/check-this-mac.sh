#!/bin/bash
# Checks Isoplan in Codex on this Mac, where only its own person can start anything. They paste one line
# into Terminal, and have nothing to answer, install or clean up:
#
#   curl -fsSL https://raw.githubusercontent.com/isoplan-app/isoplan-plugin/main/packages/mod/kit-codex/check-this-mac.sh | bash
#
# For a branch, its name goes in the address and before bash:
#
#   curl -fsSL https://raw.githubusercontent.com/isoplan-app/isoplan-plugin/BRANCH/packages/mod/kit-codex/check-this-mac.sh | PLUGIN_BRANCH=BRANCH APP_BRANCH=BRANCH bash
#
# All it makes is in one folder in /tmp, with a home folder of its own, which it removes at the end with
# whatever still runs from it. ~/.codex, ~/.claude, the login items, the Keychain and an Isoplan that runs
# here aren't touched, and no window opens. What there is to test, and the result, is mac/check.mjs's; this
# only finds Node.js and git, gets the code, and puts the result on the clipboard.
#
# It has to run in macOS's own bash, 3.2.

PLUGIN_BRANCH="${PLUGIN_BRANCH:-main}"
APP_BRANCH="${APP_BRANCH:-main}"
# Other places to get the two repos from, and to make the folder in: for testing this script.
PLUGIN_FROM="${PLUGIN_FROM:-https://github.com/isoplan-app/isoplan-plugin}"
APP_FROM="${APP_FROM:-https://github.com/isoplan-app/isoplan-app}"
APP_SSH="${APP_SSH:-git@github.com:isoplan-app/isoplan-app.git}"
FOLDER_IN="${FOLDER_IN:-/tmp}"

NEEDS_GB=4

ROOT=""
AWAKE=""

say() { printf '%s\n' "$@"; }

# What runs from the folder $1: with it in its command, or as the folder it works in. By its name, which no other has, as /tmp is /private/tmp too.
running_from() {
  local folder
  folder="/$(basename "$1")/"
  {
    ps -axww -o pid=,command= 2>/dev/null | FROM="$folder" awk 'index($0, ENVIRON["FROM"]) { print $1 }'
    lsof -a -u "$(id -u)" -d cwd -Fpn -w 2>/dev/null | FROM="$folder" awk '/^p/ { pid = substr($0, 2) } /^n/ && index($0 "/", ENVIRON["FROM"]) { print pid }'
  } | sort -un | grep -vx "$$"
}

# Whether process $1 is a check that runs: a bash, as after a restart another program may have the number.
is_a_check() {
  case "$(ps -o comm= -p "${1:-0}" 2>/dev/null)" in bash | */bash | -bash) return 0 ;; esac
  return 1
}

# Ends what runs from the folder $1 and removes it: only ever a folder of this script's.
remove_folder() {
  case "$1" in */isop.??????) ;; *) return ;; esac
  local pid tries
  for tries in 1 2 3 4 5 6; do
    [ -n "$(running_from "$1")" ] || break
    for pid in $(running_from "$1"); do
      if [ "$tries" -lt 5 ]; then kill "$pid" 2>/dev/null; else kill -9 "$pid" 2>/dev/null; fi
    done
    sleep 1
  done
  rm -rf "$1" 2>/dev/null || { sleep 2 && rm -rf "$1"; }
}

finish() {
  trap - EXIT INT TERM HUP
  # Waited for, or bash says in Terminal that it was ended.
  [ -n "$AWAKE" ] && { kill "$AWAKE"; wait "$AWAKE"; } 2>/dev/null
  [ -n "$ROOT" ] && remove_folder "$ROOT"
}

stopped() {
  finish
  say "" "Stopped, and cleaned up. Nothing was put on the clipboard."
  exit 130
}

# Node.js 22.13 or newer, by its real path: the one on the PATH, or where installers and version managers put it.
find_node() {
  local candidate
  for candidate in "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME"/.volta/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node "$HOME/Library/Application Support/fnm/node-versions"/*/installation/bin/node; do
    [ -x "$candidate" ] || continue
    NODE=$("$candidate" -e 'const [a, b] = process.versions.node.split(".").map(Number); if (a > 22 || (a === 22 && b >= 13)) process.stdout.write(process.execPath)' 2>/dev/null)
    [ -n "$NODE" ] && return 0
  done
  return 1
}

find_npm() {
  local bin candidate
  bin=$(dirname "$NODE")
  for candidate in "$bin/../lib/node_modules/npm" "$bin/../libexec/lib/node_modules/npm" /opt/homebrew/lib/node_modules/npm /usr/local/lib/node_modules/npm; do
    [ -f "$candidate/bin/npm-cli.js" ] && NPM=$(cd "$candidate/bin" && pwd -P) && return 0
  done
  return 1
}

# A Mac has a /usr/bin/git before git is installed, and running that one opens a window that offers to install it.
find_git() {
  GIT=$(command -v git) || return 1
  if [ "$GIT" = /usr/bin/git ] && [ -x /usr/bin/xcode-select ] && ! /usr/bin/xcode-select -p >/dev/null 2>&1; then return 1; fi
  "$GIT" --version >/dev/null 2>&1
}

# Runs a command, for $1 seconds at most: a Mac has no `timeout`.
within() {
  "$NODE" -e 'const [seconds, file, ...args] = process.argv.slice(1); process.exit(require("node:child_process").spawnSync(file, args, { stdio: "inherit", timeout: seconds * 1000 }).status ?? 124)' "$@"
}

# Runs a command with nothing of the person's: a home folder of its own, and a PATH with no Claude Code, Codex or gh in it.
ours() {
  env -i HOME="$ROOT/home" PATH="$ROOT/bin:/usr/bin:/bin:/usr/sbin:/sbin" TMPDIR="$ROOT/t" ISOPLAN_KIT_TEMP="$ROOT/k" ISOPLAN_KIT_CACHE="$ROOT/codex" ISOPLAN_NO_OS_REGISTRATION=1 \
    USER=isoplan-check LOGNAME=isoplan-check SHELL="$([ -x /bin/zsh ] && echo /bin/zsh || echo /bin/bash)" LANG=en_US.UTF-8 TERM="${TERM:-xterm-256color}" \
    npm_config_cache="$ROOT/npm" npm_config_update_notifier=false GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 CLAUDE_HERE="$CLAUDE" CODEX_HERE="$CODEX" \
    ${HTTPS_PROXY:+HTTPS_PROXY="$HTTPS_PROXY"} ${HTTP_PROXY:+HTTP_PROXY="$HTTP_PROXY"} ${NO_PROXY:+NO_PROXY="$NO_PROXY"} ${NODE_EXTRA_CA_CERTS:+NODE_EXTRA_CA_CERTS="$NODE_EXTRA_CA_CERTS"} \
    "$@"
}

program() {
  printf '%s\n' "#!/bin/sh" "$2" >"$ROOT/bin/$1"
  chmod 755 "$ROOT/bin/$1"
}

# The PATH's own programs. In the place of each that could open a window, or reach the Keychain or the login items, is one that only notes that it was asked for.
make_programs() {
  local name
  ln -s "$NODE" "$ROOT/bin/node"
  program npm "exec \"$NODE\" \"$NPM/npm-cli.js\" \"\$@\""
  program npx "exec \"$NODE\" \"$NPM/npx-cli.js\" \"\$@\""
  [ "$GIT" = /usr/bin/git ] || program git "exec \"$GIT\" \"\$@\""
  for name in open osascript osacompile launchctl codesign security xdg-open gio; do
    program "$name" "echo \"$name\" >>\"$ROOT/asked-for\"; exit 44"
  done
}

# Clones branch $1 of the app, which is private, as the person: with gh's sign-in, or else with their ssh key.
# Neither may ask them anything, and git's own store of passwords, the Keychain, is left out of it. So are
# their git settings, whose hooks a clone would run.
get_app() (
  gh=$(command -v gh) || gh=false
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=false SSH_ASKPASS=false GIT_LFS_SKIP_SMUDGE=1
  export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10 -o IgnoreUnknown=UseKeychain -o UseKeychain=no"
  {
    within 240 "$GIT" -c credential.helper= -c "credential.helper=!'$gh' auth git-credential" clone -q --depth 1 -b "$1" "$APP_FROM" "$ROOT/app" ||
      within 240 "$GIT" clone -q --depth 1 -b "$1" "$APP_SSH" "$ROOT/app"
  } </dev/null >"$ROOT/app.log" 2>&1
)

# What names the person or this Mac, for check.mjs to keep out of the result.
private_words() {
  printf 'home\t%s\n' "$HOME"
  printf 'user\t%s\n' "$(id -un)" "$(id -F 2>/dev/null)" "$("$GIT" config --global user.name)" "$("$GIT" config --global user.email)"
  printf 'computer\t%s\n' "$(hostname)" "$(hostname | cut -d. -f1)" "$(scutil --get ComputerName 2>/dev/null)" "$(scutil --get LocalHostName 2>/dev/null)"
}

copy_result() { LC_CTYPE=UTF-8 pbcopy <"$1" 2>/dev/null; }

main() {
  local old free missing=""
  umask 077
  unset CDPATH

  command -v sw_vers >/dev/null || { say "This check is for a Mac."; exit 1; }
  find_node || missing="  - Node.js 22.13 or newer. Download it from https://nodejs.org/en/download and run the installer."
  find_git || missing="$missing${missing:+
}  - git. Paste this into Terminal, and press Install in the window that opens:  xcode-select --install"
  if [ -n "$missing" ]; then
    say "This Mac needs this first:" "$missing" "Then paste the same line again. Nothing was changed."
    exit 1
  fi
  find_npm || { say "This Mac has Node.js without npm, which comes with it. Download Node.js from https://nodejs.org/en/download, run the installer, and paste the same line again."; exit 1; }
  free=$(df -Pk "$FOLDER_IN" | awk 'NR == 2 { print int($4 / 1048576) }')
  [ "${free:-$NEEDS_GB}" -ge "$NEEDS_GB" ] || { say "This check needs $NEEDS_GB GB of free space for a while, and this Mac has $free GB. Make some room, and paste the same line again."; exit 1; }

  # What an earlier check left that was cut off, by a restart say.
  for old in "$FOLDER_IN"/isop.??????; do
    [ -O "$old" ] || continue
    if is_a_check "$(cat "$old/pid" 2>/dev/null)"; then
      say "This check is running already, in another window. Its result will be on the clipboard."
      exit 1
    fi
    remove_folder "$(cd "$old" && pwd -P)"
  done

  trap finish EXIT
  trap stopped INT TERM HUP
  # Short: the path of a socket may have 103 characters on a Mac, and the tests make theirs deep in here.
  ROOT=$(mktemp -d "$FOLDER_IN/isop.XXXXXX") && ROOT=$(cd "$ROOT" && pwd -P) || exit 1
  echo $$ >"$ROOT/pid"
  mkdir "$ROOT/bin" "$ROOT/home" "$ROOT/t" "$ROOT/k"
  caffeinate -i -s -w $$ >/dev/null 2>&1 &
  AWAKE=$!
  CLAUDE=$(command -v claude)
  CODEX=$(command -v codex)
  make_programs
  private_words >"$ROOT/private-words"

  say "Checking Isoplan in Codex on this Mac. It takes 10 to 30 minutes and needs nothing from you." \
    "Leave the Mac on with its lid open; you can go on using it. The result goes on your clipboard." ""
  say "1 of 5  Getting the code"
  # The app first: should the person's own sign-in ask them something after all, they are still here.
  get_app "$APP_BRANCH" || rm -rf "$ROOT/app"
  if ! ours "$GIT" clone -q --depth 1 -b "$PLUGIN_BRANCH" "$PLUGIN_FROM" "$ROOT/plugin" </dev/null >"$ROOT/plugin.log" 2>&1; then
    { echo "Isoplan on a Mac: the plugin's branch $PLUGIN_BRANCH couldn't be fetched, so nothing was tested. git said:"; tail -5 "$ROOT/plugin.log"; } >"$ROOT/result"
    copy_result "$ROOT/result"
    say "" "Isoplan's code couldn't be fetched, so nothing was tested. Is this Mac online? git said:" "$(tail -5 "$ROOT/plugin.log")"
    exit 1
  fi

  ours "$NODE" --disable-warning=ExperimentalWarning "$ROOT/plugin/packages/mod/kit-codex/mac/check.mjs" "$ROOT" "$PLUGIN_BRANCH" "$APP_BRANCH" </dev/null
  if [ ! -s "$ROOT/result" ]; then
    say "" "The check itself broke off, so there is no result. What is above says why: copy that and paste it back."
    exit 1
  fi
  if copy_result "$ROOT/result"; then
    say "The full result is on your clipboard. Paste it back where you got this command."
  else
    say "The full result couldn't be put on the clipboard. Copy it from here and paste it back:" "" "$(cat "$ROOT/result")"
  fi
}

# Last, so that all of it is read before anything runs: bash gets it through a pipe, which is nobody's input either.
main </dev/null
