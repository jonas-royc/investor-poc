#!/usr/bin/env bash
# Deploy Investor Portal side by side with Fund Accounting (../fund-accounting-poc) on the SAME EC2 instance:
# same host, same Caddy (HTTPS, same domain), same Docker daemon and sandbox image. The instance itself is created and
# owned by fund-accounting-poc's scripts/aws.sh; this script never creates or deletes AWS resources.
#
#   scripts/aws.sh deploy              build the new release beside the live app, then swap it in (seconds of downtime)
#   scripts/aws.sh rollback            swap back to the release before the last deploy (data/ stays as it is)
#   scripts/aws.sh caddy               re-add the route only (only needed after an older fund-accounting deploy)
#   scripts/aws.sh user add <name>     create a login (also: passwd <name>, remove <name>, list)
#   scripts/aws.sh status              both apps' health on the shared host
#   scripts/aws.sh logs [n]            last n lines of the service log (default 100)
#   scripts/aws.sh ssh [cmd]           shell on the shared instance
#   scripts/aws.sh backup              download a copy of the Investor Portal's data/ to ./backups/
#   scripts/aws.sh remove              stop and remove Investor Portal from the host (keeps its data/ unless you say so)
#
# Layout on the instance (next to fund-accounting):
#   /home/ubuntu/fund-accounting   → systemd fund-accounting, 127.0.0.1:3110, https://<domain>/apps/fund-accounting
#   /home/ubuntu/investor-portal   → systemd investor-portal, 127.0.0.1:3130, https://<domain>/apps/investor-portal
#   /home/ubuntu/fund-operations   → fund-operations-poc (127.0.0.1:3120). This script never touches it (nor fund-accounting).
#   /home/ubuntu/investor-portal.next-release  the release being built by `deploy` (moved into place when it is ready)
#   /home/ubuntu/investor-portal.previous      the release before the last deploy, kept for `rollback`
#   Caddy: fund-accounting's deploy writes /etc/caddy/Caddyfile. This script adds `import /etc/caddy/conf.d/*.caddy`
#   inside that site block and writes its own route to /etc/caddy/conf.d/investor-portal.caddy, so the two apps
#   never edit each other's config. fund-accounting-poc's deploy writes the import line itself, so its redeploys keep
#   this route. (Only an older fund-accounting script drops it; then run `scripts/aws.sh caddy`.)
#   Docker: the Python sandbox image fund-accounting-sandbox:1 is shared (same Dockerfile). It is built here only when
#   missing. Sandbox containers are labelled investor-portal.sandbox=1, so neither app's cleanup touches the other's.
#
# Configuration (environment variables; all prefixed IP_ so unrelated shell variables can't interfere):
#   AWS_PROFILE      the AWS account fund-accounting runs in, e.g. AWS_PROFILE=apex-test. AWS_REGION defaults to
#                    eu-central-1.
#   IP_INSTANCE_NAME Name tag of the fund-accounting instance and its Elastic IP. Default: fund-accounting. A public
#                    hostname such as fa-1.roycgroup.com works too: the instance is then found by the Elastic IP the
#                    hostname resolves to. (IP_HOST_NAME is accepted as an older name. FA_NAME is deliberately not
#                    read, so FA_* settings in your shell can't point this script at the wrong instance.)
#   IP_HOST_KEY      SSH key of that instance. Default: ~/.ssh/<IP_HOST_NAME>-aws.pem (created by fund-accounting's
#                    `create`).
#   IP_DOMAIN        public hostname. Default: read from the host's Caddyfile (the domain fund-accounting serves).
#   IP_BASE_PATH     default /apps/investor-portal. Must stay the same between deploys.
#   IP_PORT          default 3130 (fund-accounting uses 3110, fund-operations 3120).
#
# Data (./data on the instance: users, demo data, uploaded PDFs, runs) lives on the shared EBS disk. It survives
# deploys and stop/start of the instance, but not fund-accounting's `destroy`. Run `backup` first.
set -euo pipefail

REGION="${AWS_REGION:-eu-central-1}"
# Only IP_* variables are read: FA_* variables in your shell belong to fund-accounting's script and must not leak in.
# IP_INSTANCE_NAME is the instance's Name tag; IP_HOST_NAME is accepted too (older name). Either may also be the public
# hostname (e.g. fa-1.roycgroup.com): the instance is then found through the Elastic IP that the hostname resolves to.
HOST_NAME="${IP_INSTANCE_NAME:-${IP_HOST_NAME:-fund-accounting}}"
HOST_NAME_SOURCE="default"
[ -z "${IP_HOST_NAME:-}" ] || HOST_NAME_SOURCE="IP_HOST_NAME"
[ -z "${IP_INSTANCE_NAME:-}" ] || HOST_NAME_SOURCE="IP_INSTANCE_NAME"
BASE_PATH="${IP_BASE_PATH-/apps/investor-portal}"
BASE_PATH="${BASE_PATH%/}"
PORT="${IP_PORT:-3130}"
SERVICE=investor-portal
REMOTE_USER=ubuntu
APP_DIR="/home/$REMOTE_USER/investor-portal"
NEXT_DIR="$APP_DIR.next-release"
PREVIOUS_DIR="$APP_DIR.previous"
ROLLBACK_DIR="$APP_DIR.rollback"
# What belongs to the instance, not to a release: moved from the old release to the new one at each swap.
KEPT_FILES="data claude.key .env"
SANDBOX_IMAGE=fund-accounting-sandbox:1
CADDY_SNIPPET_DIR=/etc/caddy/conf.d
CADDY_SNIPPET="$CADDY_SNIPPET_DIR/$SERVICE.caddy"
IMPORT_LINE="import $CADDY_SNIPPET_DIR/*.caddy"

cd "$(dirname "$0")/.."

aws() { command aws --region "$REGION" "$@"; }
say() { printf '→ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
missing() { [ -z "$1" ] || [ "$1" = None ]; }

[ -n "$BASE_PATH" ] || die "IP_BASE_PATH must not be empty: the domain root belongs to fund-accounting."
case "$BASE_PATH" in /*) ;; *) die "IP_BASE_PATH must start with /, e.g. /apps/investor-portal" ;; esac

# ---------- The shared host (found by fund-accounting's Name tag; nothing is created here) ----------

instance_id() {
  aws ec2 describe-instances \
    --filters "Name=tag:Name,Values=$HOST_NAME" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
    --query 'Reservations[].Instances[].InstanceId' --output text
}

require_running_host() {
  local id state
  id="$(instance_id)"
  missing "$id" && die "No instance named '$HOST_NAME' (from $HOST_NAME_SOURCE) in $REGION for AWS_PROFILE=${AWS_PROFILE:-<unset>}. Investor Portal deploys onto fund-accounting's instance (Name tag fund-accounting by default): check AWS_PROFILE, or set IP_HOST_NAME to that instance's Name tag."
  state="$(aws ec2 describe-instances --instance-ids "$id" --query 'Reservations[0].Instances[0].State.Name' --output text)"
  [ "$state" = running ] || die "Instance $id is $state. Start it with ../fund-accounting-poc/scripts/aws.sh start"
  [ -f "$KEY_FILE" ] || die "SSH key $KEY_FILE not found (set IP_HOST_KEY)."
}

host_ip() {
  local ip
  ip="$(aws ec2 describe-addresses --filters "Name=tag:Name,Values=$HOST_NAME" --query 'Addresses[0].PublicIp' --output text)"
  missing "$ip" && die "No Elastic IP tagged '$HOST_NAME' in $REGION."
  printf '%s' "$ip"
}

# A hostname instead of a Name tag: resolve it and find the instance holding that Elastic IP, then use its Name tag.
resolve_host_name() {
  case "$HOST_NAME" in *.*) ;; *) return 0 ;; esac
  local ip id tag
  ip="$( (dig +short A "$HOST_NAME" @1.1.1.1 2>/dev/null || true) | grep -E '^[0-9.]+$' | head -1)"
  [ -n "$ip" ] || ip="$(python3 -c 'import socket,sys; print(socket.gethostbyname(sys.argv[1]))' "$HOST_NAME" 2>/dev/null || true)"
  [ -n "$ip" ] || die "$HOST_NAME (from $HOST_NAME_SOURCE) does not resolve. Set IP_INSTANCE_NAME to the instance's Name tag (default fund-accounting), or unset $HOST_NAME_SOURCE."
  id="$(aws ec2 describe-addresses --filters "Name=public-ip,Values=$ip" --query 'Addresses[0].InstanceId' --output text)"
  missing "$id" && die "$HOST_NAME resolves to $ip, which is not an Elastic IP in this account/region (AWS_PROFILE=${AWS_PROFILE:-<unset>}, $REGION)."
  tag="$(aws ec2 describe-instances --instance-ids "$id" --query "Reservations[0].Instances[0].Tags[?Key=='Name'].Value|[0]" --output text)"
  missing "$tag" && die "Instance $id (behind $HOST_NAME) has no Name tag."
  HOST_NAME="$tag"
  HOST_NAME_SOURCE="$HOST_NAME_SOURCE, via $ip"
}
# Fail early, with the CLI's own message, when the credentials don't work (typically an expired SSO session).
check_aws_session() {
  local err
  err="$(aws sts get-caller-identity --query Account --output text 2>&1 >/dev/null)" && return 0
  die "The AWS CLI can't authenticate (AWS_PROFILE=${AWS_PROFILE:-<unset>}): $(printf '%s' "$err" | sed '/^[[:space:]]*$/d')
  If it uses SSO, log in again: aws sso login${AWS_PROFILE:+ --profile $AWS_PROFILE}"
}
command -v aws >/dev/null || die "The AWS CLI is not installed."
case "${1:-}" in deploy|rollback|caddy|user|status|logs|ssh|backup|remove) check_aws_session; resolve_host_name ;; esac
KEY_FILE="${IP_HOST_KEY:-$HOME/.ssh/$HOST_NAME-aws.pem}"
KNOWN_HOSTS="$HOME/.ssh/$HOST_NAME-aws.known_hosts"

SSH_OPTS=(-i "$KEY_FILE" -o "UserKnownHostsFile=$KNOWN_HOSTS" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)
IP=""
ip() { [ -n "$IP" ] || IP="$(host_ip)"; printf '%s' "$IP"; }
remote() { ssh "${SSH_OPTS[@]}" -o BatchMode=yes "$REMOTE_USER@$(ip)" "$@"; }

# The site address fund-accounting serves: the first line of its Caddyfile that opens a block ("host {").
domain() {
  if [ -n "${IP_DOMAIN:-}" ]; then printf '%s' "$IP_DOMAIN"; return; fi
  local d
  d="$(remote "awk '/\\{[[:space:]]*\$/ && !/^[[:space:]]*(#|\\(|import)/ { sub(/[[:space:]]*\\{.*/, \"\"); print; exit }' /etc/caddy/Caddyfile 2>/dev/null" || true)"
  [ -n "$d" ] || die "Could not read the site address from the host's /etc/caddy/Caddyfile. Deploy fund-accounting first, or set IP_DOMAIN."
  printf '%s' "$d"
}

url() { printf 'https://%s%s' "$1" "$BASE_PATH"; }

wait_for_health() {
  local u="$1/api/health" i
  say "Waiting for $u"
  for i in $(seq 1 40); do
    if curl -fsS --max-time 10 "$u" 2>/dev/null; then echo; return 0; fi
    sleep 5
  done
  die "The app did not answer at $u. Check: scripts/aws.sh logs  (and: scripts/aws.sh ssh 'journalctl -u caddy -n 50')"
}

# ---------- Caddy: our route in its own file, imported into fund-accounting's site block ----------

install_caddy_route() {
  say "Adding $BASE_PATH → 127.0.0.1:$PORT to Caddy ($CADDY_SNIPPET)"
  remote "sudo mkdir -p $CADDY_SNIPPET_DIR"
  # `handle` runs before the site's catch-all reverse_proxy (Caddy's directive order), so only $BASE_PATH requests come
  # here and everything else still goes to fund-accounting. The base path is kept (Next.js is built with it).
  remote "sudo tee $CADDY_SNIPPET >/dev/null" <<CADDY
# Investor Portal ($APP_DIR) — written by investor-poc/scripts/aws.sh
handle $BASE_PATH* {
	reverse_proxy 127.0.0.1:$PORT {
		# Agent runs and Copilot stream over SSE; send events as they arrive.
		flush_interval -1
	}
}
CADDY
  # Put the import line inside the first site block (idempotent), validate, and roll back if Caddy rejects it.
  remote "set -e
    f=/etc/caddy/Caddyfile
    sudo cp \$f \$f.before-$SERVICE
    if ! sudo grep -qF '$IMPORT_LINE' \$f; then
      sudo awk -v line='	$IMPORT_LINE' 'done == 0 && /\\{[[:space:]]*\$/ && !/^[[:space:]]*(#|\\()/ { print; print line; done = 1; next } { print }' \$f.before-$SERVICE | sudo tee \$f >/dev/null
    fi
    if ! sudo caddy validate --adapter caddyfile --config \$f >/tmp/$SERVICE-caddy-validate.log 2>&1; then
      sudo cp \$f.before-$SERVICE \$f
      cat /tmp/$SERVICE-caddy-validate.log >&2
      exit 1
    fi
    sudo systemctl reload caddy"
}

# ---------- Commands ----------

cmd_deploy() {
  require_running_host
  local d
  d="$(domain)"
  remote "test -d /home/$REMOTE_USER/fund-accounting" || say "Note: fund-accounting is not deployed on this host yet; Investor Portal still deploys, but needs a Caddy site block for $d."

  # The new release is built in its own folder while the live app keeps serving from $APP_DIR; only the swap at the
  # end stops it (a few seconds). A Next.js build runs fine after being moved to another folder.
  say "Syncing source to $REMOTE_USER@$(ip):$NEXT_DIR"
  remote "mkdir -p $APP_DIR/data && chmod 700 $APP_DIR/data && rm -rf $NEXT_DIR && mkdir -p $NEXT_DIR"
  rsync -az --delete -e "ssh ${SSH_OPTS[*]} -o BatchMode=yes" \
    --exclude node_modules --exclude .next --exclude data --exclude claude.key --exclude .env \
    --exclude '*.tsbuildinfo' --exclude .git --exclude backups --exclude .claude \
    ./ "$REMOTE_USER@$(ip):$NEXT_DIR/"

  # The Anthropic API key (git-ignored). Copied once; kept private on the instance.
  if [ -f claude.key ] && ! remote "test -f $APP_DIR/claude.key"; then
    say "Copying claude.key"
    remote "umask 077 && cat > $APP_DIR/claude.key" <claude.key
  fi

  # The instance also runs fund-accounting: cap the build's heap so it doesn't push the other app into swap.
  say "Installing dependencies and building the new release (BASE_PATH='$BASE_PATH'); the live app keeps serving"
  remote "cd $NEXT_DIR && npm ci --no-audit --no-fund --loglevel=error && NODE_OPTIONS=--max-old-space-size=2048 BASE_PATH='$BASE_PATH' npm run build"

  if remote "docker image inspect $SANDBOX_IMAGE >/dev/null 2>&1"; then
    say "Python sandbox image $SANDBOX_IMAGE already on the host (shared with fund-accounting)"
  else
    say "Building the shared Python sandbox image $SANDBOX_IMAGE (first build takes a few minutes)"
    remote "cd $NEXT_DIR && docker build -q -t $SANDBOX_IMAGE sandbox >/dev/null"
  fi

  say "Installing the systemd service $SERVICE (127.0.0.1:$PORT)"
  remote "sudo tee /etc/systemd/system/$SERVICE.service >/dev/null" <<UNIT
[Unit]
Description=Nordhavn Investor Portal (ROYC investor & admin portal PoC), next to fund-accounting
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=$REMOTE_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=BASE_PATH=$BASE_PATH
Environment=PORT=$PORT
Environment=FUND_OPS_URL=http://127.0.0.1:$PORT
Environment=SANDBOX_IMAGE=$SANDBOX_IMAGE
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p $PORT
Restart=on-failure
RestartSec=5
# On SIGTERM, next start waits for every open connection (a streaming run, an agent's MCP session) to finish, which
# can take until systemd's 90-second default. Data writes are atomic, so the swap only waits 5 seconds, then kills it.
TimeoutStopSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
  remote "sudo systemctl daemon-reload && sudo systemctl enable $SERVICE >/dev/null 2>&1"

  say "Swapping in the new release (the app is down until it has started)"
  swap_release "$NEXT_DIR" "$PREVIOUS_DIR" ||
    die "The swap failed (details above). The app runs the release it ran before; the new one is left in $NEXT_DIR."

  install_caddy_route
  wait_for_health "$(url "$d")"
  echo "✓ Deployed: $(url "$d")"
  echo "  The previous release is kept in $PREVIOUS_DIR; undo with: scripts/aws.sh rollback"
  echo "  Fund Accounting is still at https://$d/apps/fund-accounting (or the domain root)."
  remote "test -s $APP_DIR/data/users.json" || echo "  No logins yet. Create one: scripts/aws.sh user add <name>"
}

# Stops the app, moves the release in $1 into $APP_DIR and the live one to $2, carries data/, claude.key and .env over
# (KEPT_FILES), and starts the app again. The app is stopped while files move, so no write is lost. If any step fails,
# every move made so far is undone and the old release is started again. What was in $2 is only deleted once the swap
# has worked.
swap_release() {
  local incoming="$1" outgoing="$2"
  remote "bash -s -- '$APP_DIR' '$incoming' '$outgoing' '$SERVICE' '$KEPT_FILES'" <<'SWAP'
set -u
app="$1" incoming="$2" outgoing="$3" service="$4" kept="$5"
discard="$outgoing.discard"
live_moved=no incoming_moved=no outgoing_parked=no moved=""

undo() {
  echo "✗ $1. Undoing the swap." >&2
  local f
  for f in $moved; do mv "$app/$f" "$outgoing/$f" || echo "✗ Could not move $f back to $outgoing: fix it by hand." >&2; done
  if [ "$incoming_moved" = yes ]; then mv "$app" "$incoming" || echo "✗ Could not move $app back to $incoming." >&2; fi
  if [ "$live_moved" = yes ]; then mv "$outgoing" "$app" || echo "✗ Could not move $outgoing back to $app." >&2; fi
  if [ "$outgoing_parked" = yes ]; then mv "$discard" "$outgoing" || echo "✗ Could not move $discard back to $outgoing." >&2; fi
  sudo systemctl start "$service" || echo "✗ Could not start $service." >&2
  exit 1
}

[ -d "$incoming" ] || { echo "✗ No release in $incoming." >&2; exit 1; }
rm -rf "$discard"
sudo systemctl stop "$service" || { echo "✗ Could not stop $service." >&2; exit 1; }
if [ -e "$outgoing" ]; then mv "$outgoing" "$discard" || undo "Could not move $outgoing aside"; outgoing_parked=yes; fi
if [ -d "$app" ]; then mv "$app" "$outgoing" || undo "Could not move $app to $outgoing"; live_moved=yes; fi
mv "$incoming" "$app" || undo "Could not move $incoming to $app"
incoming_moved=yes
for f in $kept; do
  [ -e "$outgoing/$f" ] || continue
  # A release never carries its own copy (deploys exclude them, swaps move them out), so this only clears leftovers.
  rm -rf "${app:?}/$f" || undo "Could not clear $app/$f"
  mv "$outgoing/$f" "$app/$f" || undo "Could not move $f into $app"
  moved="$moved $f"
done
{ mkdir -p "$app/data" && chmod 700 "$app/data"; } || undo "Could not prepare $app/data"
sudo systemctl start "$service" || undo "Could not start $service"
rm -rf "$discard"
SWAP
}

cmd_rollback() {
  local d
  require_running_host
  remote "test -d $PREVIOUS_DIR/.next" || die "No previous release in $PREVIOUS_DIR to roll back to."
  d="$(domain)"
  say "Rolling back to the previous release (data/ stays as it is)"
  # swap_release moves the live release into its second argument, and that is where the live release must go (it
  # becomes the new .previous, so a second rollback undoes the first). The release we roll back to is in that same
  # folder, so it is parked in its own folder first. If the swap fails, it goes back to .previous.
  remote "rm -rf $ROLLBACK_DIR && mv $PREVIOUS_DIR $ROLLBACK_DIR"
  if ! swap_release "$ROLLBACK_DIR" "$PREVIOUS_DIR"; then
    remote "mv $ROLLBACK_DIR $PREVIOUS_DIR"
    die "Rollback failed (details above). The app runs the release it ran before; the previous release is back in $PREVIOUS_DIR."
  fi
  wait_for_health "$(url "$d")"
  echo "✓ Rolled back: $(url "$d")"
}

cmd_caddy() {
  require_running_host
  install_caddy_route
  wait_for_health "$(url "$(domain)")"
  echo "✓ Route restored: $(url "$(domain)")"
}

cmd_user() {
  local action="${1:-}" name="${2:-}"
  case "$action" in
    add|passwd|remove) [ -n "$name" ] || die "Usage: scripts/aws.sh user $action <name>" ;;
    list) ;;
    *) die "Usage: scripts/aws.sh user add|passwd|remove|list [name] [--role admin|investor] [--investor <id>] [--name <display name>]" ;;
  esac
  require_running_host
  local extra=""
  [ $# -gt 2 ] && extra="$(printf ' %q' "${@:3}")"   # e.g. --role investor --investor inv_x --name "Erik Lindqvist"
  ssh "${SSH_OPTS[@]}" -t "$REMOTE_USER@$(ip)" "cd $APP_DIR && node scripts/users.mjs $action $name$extra"
}

cmd_status() {
  local id state d
  id="$(instance_id)"
  if missing "$id"; then echo "No instance named '$HOST_NAME' in $REGION."; return; fi
  state="$(aws ec2 describe-instances --instance-ids "$id" --query 'Reservations[0].Instances[0].State.Name' --output text)"
  echo "Host:             $id ($HOST_NAME) in $REGION: $state, $(host_ip)"
  [ "$state" = running ] || return 0
  d="$(domain)"
  printf 'Investor Portal:  %s  ' "$(url "$d")"; curl -fsS --max-time 10 "$(url "$d")/api/health" || printf 'not answering'; echo
  printf 'Fund Accounting:  https://%s/apps/fund-accounting  ' "$d"; curl -fsS --max-time 10 "https://$d/apps/fund-accounting/api/health" || printf 'not answering (or served at another path)'; echo
  printf 'Services:         '; remote "systemctl is-active fund-accounting $SERVICE caddy docker | paste -sd' '" || true
  printf 'Caddy route:      '; remote "grep -qF '$IMPORT_LINE' /etc/caddy/Caddyfile && test -f $CADDY_SNIPPET && echo installed || echo 'missing — run: scripts/aws.sh caddy'"
  printf 'Memory:           '; remote "free -h | awk '/Mem:/ {print \$3\" used of \"\$2}'"
}

cmd_logs() { require_running_host; remote "journalctl -u $SERVICE -n ${1:-100} --no-pager"; }

cmd_ssh() { require_running_host; ssh "${SSH_OPTS[@]}" "$REMOTE_USER@$(ip)" "$@"; }

cmd_backup() {
  local out
  require_running_host
  mkdir -p backups
  out="backups/$SERVICE-data-$(date +%Y%m%d-%H%M%S).tar.gz"
  say "Downloading $APP_DIR/data → $out"
  remote "tar -C $APP_DIR -czf - data" >"$out"
  chmod 600 "$out"
  echo "✓ $(du -h "$out" | cut -f1) saved to $out"
}

cmd_remove() {
  local answer purge
  require_running_host
  echo "This stops Investor Portal on $HOST_NAME ($(ip)), removes its systemd service and its Caddy route."
  echo "Fund Accounting, Caddy, Docker and the instance are left alone."
  printf "Type '%s' to confirm: " "$SERVICE"
  read -r answer
  [ "$answer" = "$SERVICE" ] || die "Cancelled."
  printf "Also delete %s (code, data, uploaded files)? Run 'backup' first if you need it. [y/N] " "$APP_DIR"
  read -r purge
  remote "sudo systemctl disable --now $SERVICE >/dev/null 2>&1 || true; sudo rm -f /etc/systemd/system/$SERVICE.service; sudo systemctl daemon-reload"
  remote "sudo rm -f $CADDY_SNIPPET && sudo caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile >/dev/null 2>&1 && sudo systemctl reload caddy || true"
  remote "docker ps -aq --filter label=investor-portal.sandbox=1 | xargs -r docker rm -f >/dev/null"
  if [ "$purge" = y ] || [ "$purge" = Y ]; then
    remote "rm -rf $APP_DIR $NEXT_DIR $PREVIOUS_DIR $PREVIOUS_DIR.discard $ROLLBACK_DIR"
    echo "✓ Removed, including $APP_DIR"
  else
    echo "✓ Removed. $APP_DIR is kept; deploy again to bring it back."
  fi
}

case "${1:-}" in
  deploy) cmd_deploy ;;
  rollback) cmd_rollback ;;
  caddy) cmd_caddy ;;
  user) shift; cmd_user "$@" ;;
  status) cmd_status ;;
  logs) shift; cmd_logs "$@" ;;
  ssh) shift; cmd_ssh "$@" ;;
  backup) cmd_backup ;;
  remove) cmd_remove ;;
  *) sed -n '2,42p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
