#!/bin/sh
# theia-remote-server installer — gets an edge from nothing to `ready`.
# Trust anchor: the tarball's sha256 from the release manifest, plus a pinned --sha256 if you have one.
# It does NOT install node, does NOT keep two versions installed, and never writes to a release.
#
# Contract (the full text lives in packages/launcher/README.md, "Acquiring a release"):
#   code     = --manifest? <file> : (--code | index[--version] | index.current)
#   manifest = GET <source>/<code>/manifest.json      # tag == code: derived, never looked up
#   ... then four failure families: manifest / pairing / integrity / unreachable.
#
# POSIX sh only (Debian's sh is dash): no arrays, no [[ ]], no local-scoped anything.
set -u

SOURCE_DEFAULT="https://github.com/foolishchow/theia-remote/releases/download"
INDEX_DEFAULT="https://raw.githubusercontent.com/foolishchow/theia-remote/index/index.json"
KNOWN_SCHEMA=7

# Exit codes name the family, so a wrapper never has to parse our prose.
E_USAGE=2
E_MANIFEST=3
E_PAIRING=4
E_INTEGRITY=5
E_UNREACHABLE=6
E_PREFLIGHT=7

PROG="install"

say()  { printf '%s\n' "$*"; }
warn() { printf '[install] %s\n' "$*" >&2; }
usage_die() { warn "$*"; say "run: sh install.sh --help"; exit "$E_USAGE"; }

# Family-tagged failures. One place decides the wording, so `manifest` never
# reads like `pairing` — they answer different questions (can I parse this at
# all / can this pair be judged) and a consumer must be able to tell them apart.
fail_manifest()   { warn "manifest: $*"; exit "$E_MANIFEST"; }
fail_pairing()    { warn "pairing: $*"; exit "$E_PAIRING"; }
fail_integrity()  { warn "integrity: $*"; exit "$E_INTEGRITY"; }
fail_unreachable() { warn "unreachable: $*"; exit "$E_UNREACHABLE"; }
fail_preflight()  { warn "preflight: $*"; exit "$E_PREFLIGHT"; }

usage() {
    cat <<'TXT'
theia-remote-server installer

  sh install.sh [options]        install or upgrade (same verb; rollback = the old code)
  sh install.sh uninstall [options]

Options:
  --manifest <path|url>    authoritative manifest.json — no network, no index (the offline path)
  --code <code>        the tag itself, e.g. b2-570387d563fb (URL derived, never looked up)
  --version <X.Y.Z>    human label, resolved through the index
  --index <url>        index location (default: the project's own index branch)
  --source <url>       release download root (default: GitHub releases)
  --prefix <dir>       install root (default: ~/.local/share/theia-remote)
  --data-dir <dir>     persistent data (default: <prefix>-data) — never inside the install root
  --port <n>           edge port written into the config (default: keep the archive's)
  --token <t>          bearer token (default: keep the existing one, else generate)
  --sha256 <hex>       pin the tarball's digest instead of trusting the manifest's
  --service <none|systemd|launchd>   keep it running (default: none)
  --dry-run            print the plan, write nothing
  -h, --help           this text

The release you are installing ships this script next to the tarballs:
  curl -fSLO <release-url>/install.sh && sh install.sh --code <code>
TXT
}

# ── small tools ──────────────────────────────────────────────────────────────

need() { command -v "$1" >/dev/null 2>&1; }

# The manifest spells digests `sha256:<hex>`; our tools print bare hex. Strip the
# algorithm prefix here, once, instead of comparing two spellings of one value
# (the first real run failed on exactly this).
bare_sha() { printf '%s' "$1" | sed 's/^sha256://'; }

sha256_of() {
    if need shasum; then shasum -a 256 "$1" | cut -d' ' -f1
    elif need sha256sum; then sha256sum "$1" | cut -d' ' -f1
    else fail_preflight "no sha256 tool (need shasum or sha256sum)"; fi
}

# JSON reading goes through node: it is a documented prerequisite anyway, and a
# sed-based JSON reader is how a manifest parser starts accepting garbage.
json() {
    node -e 'const fs=require("fs");
const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
const v=eval(process.argv[2]);
process.stdout.write(v===undefined||v===null?"":String(v));' "$1" "$2" 2>/dev/null
}

fetch() {
    # $1 url, $2 destination ("" = discard)
    if need curl; then
        if [ -n "$2" ]; then
            curl -fsSL --max-time 300 -o "$2" "$1" || fail_unreachable "$1 (curl exit $?)"
        else
            curl -fsSL --max-time 60 "$1" || fail_unreachable "$1 (curl exit $?)"
        fi
    elif need wget; then
        if [ -n "$2" ]; then
            wget -q -T 300 -O "$2" "$1" || fail_unreachable "$1 (wget exit $?)"
        else
            wget -q -T 60 -O - "$1" || fail_unreachable "$1 (wget exit $?)"
        fi
    else
        fail_preflight "no downloader (need curl or wget)"
    fi
}

port_in_use() {  # $1 port; 0 = something is listening on 127.0.0.1
    node -e 'const net = require("net"); const s = net.createServer();
        s.once("error", (e) => process.exit(e.code === "EADDRINUSE" ? 0 : 1));
        s.once("listening", () => s.close(() => process.exit(1)));
        s.listen(Number(process.argv[1]), "127.0.0.1");' "$1" 2>/dev/null
}

# R-7.3: a taken port is a prescription, never a silent re-number. An edge of
# ours counts as "ours" — a re-run or an upgrade replaces it; anything else on
# that port is someone else's process and we do not touch it.
check_port() {
    [ -n "$PORT_CHECKED" ] && return 0
    [ -n "$PORT" ] || return 0
    PORT_CHECKED=1
    port_in_use "$PORT" || return 0
    case "$(http_body "http://127.0.0.1:$PORT/brand")" in
        *'"product":"theia-remote-server"'*) return 0 ;;
    esac
    fail_preflight "port $PORT is already in use — pass --port <free port>, or stop what holds it: lsof -nP -iTCP:$PORT"
}

http_body() {
    if need curl; then curl -fsS --max-time 5 "$1" 2>/dev/null
    else wget -q -T 5 -O - "$1" 2>/dev/null; fi
}

# R-6.5: the service is only "started" once it says ready. `/brand` answers
# before the backend is up (that is what makes it pre-auth), so polling for
# "the port responds" would call a dead edge healthy.
#
# It has to be OUR code as well. On an upgrade a server that was never restarted
# still answers ready:true, and accepting that is how an installer reports an
# upgrade that never took effect — the operator would then meet a shell that
# refuses to pair, with no hint that the server is still the old one.
wait_ready() {
    i=0
    while [ "$i" -lt 45 ]; do
        body=$(http_body "http://$1:$2/brand")
        case "$body" in
            *'"ready":true'*)
                case "$body" in
                    *'"code":"'"$TARGET"'"'*) return 0 ;;
                esac ;;
        esac
        i=$((i + 1))
        sleep 2
    done
    return 1
}

# `uname -s`/`-m` → the platform id the manifest uses. Anything unknown is a
# manifest-family refusal at selection time, not a guess here.
platform_id() {
    case "$(uname -s)" in
        Darwin) p=darwin ;;
        Linux)  p=linux ;;
        *)      p=unknown ;;
    esac
    case "$(uname -m)" in
        arm64|aarch64) a=arm64 ;;
        x86_64|amd64)  a=x64 ;;
        *)             a=unknown ;;
    esac
    printf '%s-%s' "$p" "$a"
}

generation_of() { printf '%s' "$1" | sed -n 's/^b\([0-9][0-9]*\)-.*/\1/p'; }
is_code()       { printf '%s' "$1" | grep -Eq '^b[0-9]+-[0-9a-f]{12}$'; }

# ── arguments ────────────────────────────────────────────────────────────────

PAIR=""; CODE=""; VERSION_ARG=""; LEGACY=""; INDEX_URL="$INDEX_DEFAULT"; SOURCE="$SOURCE_DEFAULT"
PREFIX=""; DATA_DIR=""; PORT=""; TOKEN=""; PIN_SHA=""; SERVICE="none"; DRY=0; PORT_CHECKED=""
VERB="install"

[ $# -gt 0 ] && [ "$1" = "uninstall" ] && { VERB="uninstall"; shift; }

while [ $# -gt 0 ]; do
    case "$1" in
        --manifest)    [ $# -ge 2 ] || usage_die "--manifest needs a value";    PAIR="$2"; shift 2 ;;
        --code)    [ $# -ge 2 ] || usage_die "--code needs a value";    CODE="$2"; shift 2 ;;
        --version) [ $# -ge 2 ] || usage_die "--version needs a value"; VERSION_ARG="$2"; shift 2 ;;
        --index)   [ $# -ge 2 ] || usage_die "--index needs a value";   INDEX_URL="$2"; shift 2 ;;
        --source)  [ $# -ge 2 ] || usage_die "--source needs a value";  SOURCE="$2"; shift 2 ;;
        --prefix)  [ $# -ge 2 ] || usage_die "--prefix needs a value";  PREFIX="$2"; shift 2 ;;
        --data-dir) [ $# -ge 2 ] || usage_die "--data-dir needs a value"; DATA_DIR="$2"; shift 2 ;;
        --port)    [ $# -ge 2 ] || usage_die "--port needs a value";    PORT="$2"; shift 2 ;;
        --token)   [ $# -ge 2 ] || usage_die "--token needs a value";   TOKEN="$2"; shift 2 ;;
        --sha256)  [ $# -ge 2 ] || usage_die "--sha256 needs a value";  PIN_SHA="$2"; shift 2 ;;
        --service) [ $# -ge 2 ] || usage_die "--service needs a value"; SERVICE="$2"; shift 2 ;;
        --dry-run) DRY=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) usage_die "unknown argument: $1" ;;
    esac
done

# Two inputs that name different releases is an ambiguity, not a preference.
N_INPUTS=0
[ -n "$PAIR" ] && N_INPUTS=$((N_INPUTS + 1))
[ -n "$CODE" ] && N_INPUTS=$((N_INPUTS + 1))
[ -n "$VERSION_ARG" ] && N_INPUTS=$((N_INPUTS + 1))
[ "$N_INPUTS" -le 1 ] || usage_die "give at most one of --manifest / --code / --version"

# ── defaults ─────────────────────────────────────────────────────────────────

: "${PREFIX:=$HOME/.local/share/theia-remote}"
: "${DATA_DIR:=$PREFIX-data}"

# ── preflight: everything here runs before any write (R-7.2) ─────────────────

need node || fail_preflight "node is required (the manifest is JSON; >= 24)"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null) || fail_preflight "node does not run"
need tar || fail_preflight "tar is required"
need uname || fail_preflight "uname is required"

case "$SERVICE" in
    none) ;;
    systemd)
        [ "$(uname -s)" = "Linux" ] || fail_preflight "--service systemd needs Linux (this is $(uname -s)); use --service launchd or none"
        need systemctl || fail_preflight "--service systemd needs systemctl on PATH"
        ;;
    launchd)
        [ "$(uname -s)" = "Darwin" ] || fail_preflight "--service launchd needs macOS (this is $(uname -s)); use --service systemd or none"
        need launchctl || fail_preflight "--service launchd needs launchctl on PATH"
        ;;
    *) usage_die "--service must be none, systemd or launchd" ;;
esac

# ── uninstall ────────────────────────────────────────────────────────────────

LABEL="io.github.foolishchow.theia-remote-server"
UNIT="theia-remote-server.service"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ "$VERB" = "uninstall" ]; then
    if [ ! -d "$PREFIX" ] && [ ! -f "$PLIST" ]; then say "[install] nothing installed at $PREFIX"; exit 0; fi
    if [ "$DRY" = "1" ]; then say "[install] would stop the service and remove $PREFIX (and $PREFIX.old-*)"; exit 0; fi
    # The service goes first: removing the tree under a running edge leaves a
    # unit that restarts into a missing binary.
    if [ -f "$PLIST" ]; then
        launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
        rm -f "$PLIST"
        say "[install] stopped and removed the launchd agent"
    fi
    if [ -f "$HOME/.config/systemd/user/$UNIT" ]; then
        systemctl --user disable --now "$UNIT" 2>/dev/null || true
        rm -f "$HOME/.config/systemd/user/$UNIT"
        systemctl --user daemon-reload 2>/dev/null || true
        say "[install] stopped and removed the systemd user unit"
    fi
    rm -rf "$PREFIX" "$PREFIX".old-* 2>/dev/null || true
    say "[install] removed $PREFIX (data kept at $DATA_DIR)"
    exit 0
fi

# ── resolve the target code ──────────────────────────────────────────────────
# This is the only place a release is chosen. Everything after it is one path.

MANIFEST_FILE=""
if [ -n "$PAIR" ]; then
    case "$PAIR" in
        http://*|https://*) MANIFEST_FILE="$(mktemp)"; fetch "$PAIR" "$MANIFEST_FILE" ;;
        *) [ -f "$PAIR" ] || fail_manifest "--manifest $PAIR does not exist"; MANIFEST_FILE="$PAIR" ;;
    esac
    TARGET=$(json "$MANIFEST_FILE" 'm.identity && m.identity.code')
    is_code "$TARGET" || fail_pairing "this manifest carries no code (an artifact from before the four keys) — see the migration section of the protocol"
else
    if [ -n "$CODE" ]; then
        is_code "$CODE" || fail_manifest "--code must look like b<N>-<12 hex digits>, got '$CODE'"
        TARGET="$CODE"
    else
        INDEX_FILE="$(mktemp)"
        fetch "$INDEX_URL" "$INDEX_FILE"
        [ "$(json "$INDEX_FILE" 'm.schemaVersion')" = "1" ] || fail_manifest "index schemaVersion is not 1 ($INDEX_URL)"
        if [ -n "$VERSION_ARG" ]; then
            TARGET=$(json "$INDEX_FILE" "(m.releases.find(r => r.version === '$VERSION_ARG') || {}).code")
            if [ -z "$TARGET" ]; then
                KNOWN=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
process.stdout.write(m.releases.map(r=>r.version).filter(Boolean).join(", "))' "$INDEX_FILE")
                fail_manifest "no release labelled $VERSION_ARG — labels that exist: ${KNOWN:-none}"
            fi
            LEGACY=$(json "$INDEX_FILE" "String((m.releases.find(r => r.version === '$VERSION_ARG') || {}).legacy || '')")
            # Refused on the index's word: a legacy release has no manifest.json we
            # would accept, so fetching one only produces a confusing 404.
            [ -z "$LEGACY" ] || fail_pairing "$VERSION_ARG is an artifact from before the four keys (legacy) — it cannot be paired with. See the migration section of the protocol."
        else
            TARGET=$(json "$INDEX_FILE" 'm.current')
            LEGACY=""
            is_code "$TARGET" || fail_manifest "the index has no current code ($INDEX_URL)"
            say "[install] default → $TARGET (from $INDEX_URL)"
        fi
    fi
    # The generation check happens BEFORE the download: a cross-generation
    # default is refused on the index's word alone, not after fetching a
    # manifest that is about to be rejected anyway.
    INSTALLED_EARLY=""
    [ -f "$PREFIX/manifest.json" ] && INSTALLED_EARLY=$(json "$PREFIX/manifest.json" 'm.identity && m.identity.code')
    if [ -n "$INSTALLED_EARLY" ] && [ -z "$CODE" ]; then
        GEN_INSTALLED=$(generation_of "$INSTALLED_EARLY")
        GEN_TARGET=$(generation_of "$TARGET")
        if [ -n "$GEN_INSTALLED" ] && [ -n "$GEN_TARGET" ] && [ "$GEN_INSTALLED" != "$GEN_TARGET" ]; then
            fail_pairing "installed $INSTALLED_EARLY (generation $GEN_INSTALLED) but this resolves to $TARGET (generation $GEN_TARGET) — crossing generations is a hard break, not an upgrade. Pass --code explicitly to migrate (protocol §1b)."
        fi
    fi

    MANIFEST_FILE="$(mktemp)"
    fetch "$SOURCE/$TARGET/manifest.json" "$MANIFEST_FILE"
fi

INSTALLED=""
[ -f "$PREFIX/manifest.json" ] && INSTALLED=$(json "$PREFIX/manifest.json" 'm.identity && m.identity.code')

# ── the two assertions, deliberately separate ────────────────────────────────

SCHEMA=$(json "$MANIFEST_FILE" 'm.schemaVersion')
[ "$SCHEMA" = "$KNOWN_SCHEMA" ] || fail_manifest "unsupported schemaVersion ${SCHEMA:-none} (this installer serves $KNOWN_SCHEMA)"

M_CODE=$(json "$MANIFEST_FILE" 'm.identity && m.identity.code')
M_DEPS=$(json "$MANIFEST_FILE" 'm.identity && m.identity.deps')
M_SERVERCORE=$(json "$MANIFEST_FILE" 'm.identity && m.identity.servercore')
M_IDVER=$(json "$MANIFEST_FILE" 'm.identity && m.identity.identityVersion')
MISSING=""
[ -n "$M_CODE" ]     || MISSING="$MISSING code"
[ -n "$M_DEPS" ]     || MISSING="$MISSING deps"
[ -n "$M_SERVERCORE" ] || MISSING="$MISSING servercore"
[ -z "$MISSING" ] || fail_pairing "this manifest is missing:$MISSING — it cannot be paired (see the migration section of the protocol)"
if [ -n "$CODE" ] && [ "$M_CODE" != "$CODE" ]; then
    fail_pairing "asked for $CODE but $SOURCE/$CODE/manifest.json describes $M_CODE — the source and the code disagree"
fi
TARGET="$M_CODE"

PLATFORM=$(platform_id)
ENTRY=$(json "$MANIFEST_FILE" "((m.servers||[]).find(b => b.platform + '-' + b.arch === '$PLATFORM') || {}).tar")
EXPECT_SHA=$(json "$MANIFEST_FILE" "((m.servers||[]).find(b => b.platform + '-' + b.arch === '$PLATFORM') || {}).sha256")
ENTRY_RUNTIME=$(json "$MANIFEST_FILE" "((m.servers||[]).find(b => b.platform + '-' + b.arch === '$PLATFORM') || {}).runtime && ((m.servers||[]).find(b => b.platform + '-' + b.arch === '$PLATFORM') || {}).runtime.node")
if [ -z "$ENTRY" ]; then
    HAVE=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
process.stdout.write((m.servers||[]).map(b=>b.platform+"-"+b.arch).join(", "))' "$MANIFEST_FILE")
    fail_manifest "no entry for $PLATFORM — this release carries: ${HAVE:-nothing}"
fi
EXPECT_SHA=$(bare_sha "$EXPECT_SHA")
[ -n "$PIN_SHA" ] && EXPECT_SHA=$(bare_sha "$PIN_SHA")
[ -n "$EXPECT_SHA" ] || fail_manifest "the $PLATFORM entry carries no sha256"

[ -n "$ENTRY_RUNTIME" ] && [ "$NODE_MAJOR" -lt "$ENTRY_RUNTIME" ] \
    && fail_preflight "node $NODE_MAJOR is below this release's floor (node >= $ENTRY_RUNTIME required, found $(node -v))"

# ── R-7.1: the two things that make an unpack fail halfway ───────────────────
# Target writability is probed with a directory that is removed again: `test -w`
# lies for root, and a failed mkdir under the prefix is exactly the state the
# "no third state" promise exists to prevent.
PREFIX_PARENT=$(dirname "$PREFIX")
mkdir -p "$PREFIX_PARENT" 2>/dev/null || fail_preflight "cannot create $PREFIX_PARENT"
PROBE="$PREFIX_PARENT/.theia-remote-probe.$$"
mkdir "$PROBE" 2>/dev/null || fail_preflight "$PREFIX_PARENT is not writable — pass --prefix <writable dir>"
rmdir "$PROBE" 2>/dev/null || true

check_port

# ── what a human must see before bytes move ──────────────────────────────────

say "[install] code   $TARGET"
say "[install] keys   deps $M_DEPS · servercore $M_SERVERCORE · generation $M_IDVER"
say "[install] target $PLATFORM · $ENTRY"
say "[install] root   $PREFIX"
say "[install] data   $DATA_DIR"

# ── idempotence: same code AND same config means zero change ─────────────────

config_value() { sed -n "s/^  $1: //p" "$2" 2>/dev/null | head -1 | sed 's/^"//; s/"$//'; }

SKIP_INSTALL=0

if [ -n "$INSTALLED" ] && [ "$INSTALLED" = "$TARGET" ]; then
    SAME=1
    [ -n "$PORT" ] && [ "$(config_value port "$PREFIX/config/server.yaml")" != "$PORT" ] && SAME=0
    [ -n "$TOKEN" ] && [ "$(config_value token "$PREFIX/config/server.yaml")" != "$TOKEN" ] && SAME=0
    if [ "$SAME" = "1" ]; then
        if [ "$SERVICE" = "none" ]; then
            say "[install] already at $TARGET — nothing to do"
            exit 0
        fi
        # Same tree, but a service was requested: the tree is not the promise,
        # "it is running" is. Skip the unpack and go straight to the service.
        SKIP_INSTALL=1
        say "[install] already at $TARGET — nothing to unpack, checking the service"
    fi
fi

[ "$DRY" = "1" ] && { say "[install] dry run — nothing was written"; exit 0; }

# ── fetch + verify (before unpacking, per the contract) ──────────────────────

if [ "$SKIP_INSTALL" = "0" ]; then

WORK="$(mktemp -d)" || fail_preflight "cannot create a temporary directory"
NEW="$PREFIX.new-$TARGET"
# A failure after unpacking must not leave a `.new-*` tree behind: the promise
# is "either the old install or the new one", never a third state.
cleanup() { rm -rf "$WORK" "$NEW"; }
trap cleanup EXIT INT TERM

TARBALL="$WORK/$ENTRY"
# --manifest may name a release that is not under --source; the URL in the message
# is the hint, so a deployer sees which of the two inputs to change.
fetch "$SOURCE/$TARGET/$ENTRY" "$TARBALL"
GOT_SHA=$(sha256_of "$TARBALL")
[ "$GOT_SHA" = "$EXPECT_SHA" ] || fail_integrity "sha256 mismatch for $ENTRY: expected $EXPECT_SHA, got $GOT_SHA"

# R-7.1: an unpack needs room for the tree plus the tarball that produced it.
NEED_KB=$(( ($(wc -c < "$TARBALL") + 1023) / 1024 * 2 ))
AVAIL_KB=$(df -Pk "$PREFIX_PARENT" 2>/dev/null | awk 'END { print $4 }')
if [ -n "$AVAIL_KB" ] && [ "$AVAIL_KB" -lt "$NEED_KB" ] 2>/dev/null; then
    fail_preflight "not enough space at $PREFIX_PARENT: need about $((NEED_KB / 1024)) MB (unpack + tarball), have $((AVAIL_KB / 1024)) MB"
fi

# ── unpack into a temp root, then rename: no half-installed root ever ────────

rm -rf "$NEW" 2>/dev/null || true
mkdir -p "$NEW" || fail_preflight "cannot create $NEW"
tar xzf "$TARBALL" -C "$NEW" || fail_integrity "unpacking $ENTRY failed"

# The archive carries its own brand stamp. If it disagrees with the manifest,
# the release was built from a different tree than the one it names — the
# download and the digest can both be fine and the artifact still wrong.
STAMP=$(sed -n 's/^code: //p' "$NEW/config/server.yaml" | head -1)
[ -n "$STAMP" ] || fail_pairing "the archive's config/server.yaml carries no brand stamp"
[ "$STAMP" = "$TARGET" ] || fail_pairing "the archive stamps $STAMP but the manifest says $TARGET — this release was built from a different tree"

# The manifest's launcher digest is checked HERE, before anything is renamed
# into place: a spawner that checks after starting has already started.
L_SHA=$(bare_sha "$(json "$MANIFEST_FILE" 'm.server && m.server.sha256')")
if [ -n "$L_SHA" ]; then
    [ -f "$NEW/bin/theia-remote-server" ] || fail_integrity "the archive has no bin/theia-remote-server"
    GOT_L=$(sha256_of "$NEW/bin/theia-remote-server")
    [ "$GOT_L" = "$L_SHA" ] || fail_integrity "launcher sha256 mismatch: expected $L_SHA, got $GOT_L"
fi

# ── config: point-replace three scalars, refuse on ambiguity ────────────────

CFG="$NEW/config/server.yaml"
[ -f "$CFG" ] || fail_manifest "the archive carries no config/server.yaml"

# Reuse the token already in place, so a re-run never rotates it silently.
if [ -z "$TOKEN" ] && [ -f "$PREFIX/config/server.yaml" ]; then
    TOKEN=$(config_value token "$PREFIX/config/server.yaml")
fi
if [ -z "$TOKEN" ]; then
    if need openssl; then TOKEN=$(openssl rand -hex 32)
    else TOKEN=$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))'); fi
    say "[install] generated a bearer token (kept in config/server.yaml, mode 0600)"
fi
[ -n "$PORT" ] || PORT=$(config_value port "$CFG")
[ -n "$PORT" ] || PORT=3000
check_port

# patch <key> <value>: the line must exist exactly once, or we refuse. A
# "best effort" replace is how an installer silently rewrites the wrong key.
patch_key() {
    key="$1"; value="$2"
    count=$(grep -c "^  $key: " "$CFG" 2>/dev/null || true)
    [ "$count" = "1" ] || fail_manifest "config/server.yaml has $count lines matching '  $key: ' (expected exactly 1) — edit it by hand, suggested value: $value"
    ESCAPED=$(printf '%s' "$value" | sed 's/[\/&]/\\&/g')
    sed "s|^  $key: .*|  $key: $ESCAPED|" "$CFG" > "$CFG.tmp" || fail_preflight "cannot write $CFG"
    mv "$CFG.tmp" "$CFG"
}

patch_key port "$PORT"
patch_key dataDir "$DATA_DIR"
patch_key token "$(printf '%s' "$TOKEN" | sed 's/^/"/; s/$/"/')"
chmod 600 "$CFG"

mkdir -p "$DATA_DIR" || fail_preflight "cannot create $DATA_DIR"

# ── swap in ─────────────────────────────────────────────────────────────────

if [ -d "$PREFIX" ]; then
    rm -rf "$PREFIX".old-* 2>/dev/null || true
    mv "$PREFIX" "$PREFIX.old-$INSTALLED" || fail_preflight "cannot move $PREFIX aside"
fi
mv "$NEW" "$PREFIX" || fail_preflight "cannot move the new tree into place"

fi # SKIP_INSTALL

HOSTNAME_V=$(config_value hostname "$PREFIX/config/server.yaml")
[ -n "$HOSTNAME_V" ] || HOSTNAME_V="127.0.0.1"
if [ -z "$PORT" ]; then PORT=$(config_value port "$PREFIX/config/server.yaml"); fi
[ -n "$PORT" ] || PORT=3000

if [ "$SKIP_INSTALL" = "1" ]; then
    say "[install] already installed: $TARGET at $PREFIX"
else
    say "[install] installed $TARGET at $PREFIX"
fi
say "[install]   code    $TARGET"
say "[install]   deps    $M_DEPS"
say "[install]   servercore $M_SERVERCORE"
say "[install]   host    $HOSTNAME_V:$PORT"
say "[install]   token   $([ -n "$TOKEN" ] && printf 'set (config/server.yaml, 0600)' || printf 'empty — no auth')"
say "[install]   data    $DATA_DIR"
say "[install]   start   $PREFIX/bin/theia-remote-server --port $PORT"
if [ -n "$INSTALLED" ] && [ "$INSTALLED" != "$TARGET" ]; then
    say "[install]   rollback: sh install.sh --code $INSTALLED   (or unpack $PREFIX.old-$INSTALLED)"
fi

# ── keep it running ─────────────────────────────────────────────────────────
# The launcher has no restart policy on purpose: staying up is the service
# manager's jurisdiction. This block is the deployer's half of that deal.

CONFIG_PATH="$PREFIX/config/server.yaml"
LOG_DIR="$DATA_DIR/$(config_value prefix "$CONFIG_PATH")/logs"
NODE_DIR=$(dirname "$(command -v node)")

case "$SERVICE" in
    none)
        say "[install] service none — start it yourself:"
        say "            $PREFIX/bin/theia-remote-server --config $CONFIG_PATH"
        ;;

    systemd)
        # A user unit is the default; a root-owned prefix gets a system unit,
        # because a user unit cannot start a binary under /opt without a session.
        case "$PREFIX" in
            /opt/*|/usr/*) SYSTEM_UNIT=1 ;;
            *) SYSTEM_UNIT=0 ;;
        esac
        if [ "$SYSTEM_UNIT" = "1" ]; then
            [ "$(id -u)" = "0" ] || fail_preflight "installing under $PREFIX needs root for a system unit — rerun with sudo, or use --prefix ~/.local/share/theia-remote"
            UNIT_DIR="/etc/systemd/system"
            USER_LINE="User=${SUDO_USER:-root}
WorkingDirectory=$PREFIX"
            ENABLE="systemctl enable --now $UNIT"
            RELOAD="systemctl daemon-reload"
            IS_ACTIVE="systemctl is-active --quiet $UNIT"
            RESTART="systemctl restart $UNIT"
        else
            UNIT_DIR="$HOME/.config/systemd/user"
            USER_LINE=""
            ENABLE="systemctl --user enable --now $UNIT"
            RELOAD="systemctl --user daemon-reload"
            IS_ACTIVE="systemctl --user is-active --quiet $UNIT"
            RESTART="systemctl --user restart $UNIT"
        fi
        mkdir -p "$UNIT_DIR" || fail_preflight "cannot create $UNIT_DIR"
        {
            printf '[Unit]\n'
            printf 'Description=theia-remote-server edge (%s)\n' "$TARGET"
            printf 'After=network-online.target\n\n'
            printf '[Service]\n'
            printf 'Type=simple\n'
            printf '%s\n' "$USER_LINE"
            printf 'ExecStart=%s/bin/theia-remote-server --config %s\n' "$PREFIX" "$CONFIG_PATH"
            printf 'Environment="PATH=%s:/usr/local/bin:/usr/bin:/bin"\n' "$NODE_DIR"
            printf 'Restart=always\n'
            printf 'RestartSec=5\n\n'
            printf '[Install]\n'
            printf 'WantedBy=default.target\n'
        } > "$UNIT_DIR/$UNIT" || fail_preflight "cannot write $UNIT_DIR/$UNIT"
        # Was it already running? That is the question the upgrade turns on.
        WAS_ACTIVE=0
        if $IS_ACTIVE; then WAS_ACTIVE=1; fi
        $RELOAD || fail_preflight "systemctl daemon-reload failed"
        $ENABLE || fail_preflight "could not enable $UNIT — see the log with: journalctl -u $UNIT -n 50"
        # A process already running holds the OLD binary in memory, and
        # `enable --now` is a no-op for a unit that is already active (it only
        # starts an inactive one) — so an upgrade would replace the tree and
        # leave the old server answering /brand. Restarting is the whole point
        # of the upgrade, not a flourish.
        if [ "$SKIP_INSTALL" = "0" ] && [ "$WAS_ACTIVE" = "1" ]; then
            $RESTART || fail_preflight "could not restart $UNIT — see the log with: journalctl -u $UNIT -n 50"
        fi
        say "[install] systemd unit $UNIT_DIR/$UNIT (enabled, Restart=always)"
        if [ "$SYSTEM_UNIT" = "0" ] && need loginctl; then
            LINGER=$(loginctl show-user "$USER" -p Linger 2>/dev/null | cut -d= -f2)
            [ "$LINGER" = "yes" ] || say "[install] note: without a linger, the edge stops when you log out — run: loginctl enable-linger $USER"
        fi
        if ! wait_ready "$HOSTNAME_V" "$PORT"; then
            warn "the service is enabled but /brand never reported ready for $TARGET — last log lines:"
            warn "  /brand said: $(http_body "http://$HOSTNAME_V:$PORT/brand" | cut -c1-200)"
            journalctl -u "$UNIT" -n 20 2>/dev/null || tail -n 20 "$LOG_DIR/launcher.log" 2>/dev/null || true
            exit "$E_PREFLIGHT"
        fi
        say "[install] service ready at http://$HOSTNAME_V:$PORT/brand"
        ;;

    launchd)
        PLIST_DIR=$(dirname "$PLIST")
        mkdir -p "$PLIST_DIR" || fail_preflight "cannot create $PLIST_DIR"
        mkdir -p "$LOG_DIR" 2>/dev/null || true
        cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PREFIX/bin/theia-remote-server</string>
    <string>--config</string>
    <string>$CONFIG_PATH</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$NODE_DIR:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>$LOG_DIR/launcher.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/launcher.log</string>
</dict>
</plist>
PLIST_EOF
        # bootout/bootstrap is the modern pair; load/unload is the fallback for
        # older launchctl builds. Doing only one of them fails on the other.
        launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
        launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null \
            || launchctl load -w "$PLIST" \
            || fail_preflight "launchctl could not load $PLIST"
        say "[install] launchd agent $PLIST (KeepAlive on failure)"
        if ! wait_ready "$HOSTNAME_V" "$PORT"; then
            warn "the agent is loaded but /brand never reported ready for $TARGET — last log lines:"
            warn "  /brand said: $(http_body "http://$HOSTNAME_V:$PORT/brand" | cut -c1-200)"
            tail -n 20 "$LOG_DIR/launcher.log" 2>/dev/null || true
            launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | head -20 || true
            exit "$E_PREFLIGHT"
        fi
        say "[install] service ready at http://$HOSTNAME_V:$PORT/brand"
        ;;
esac
