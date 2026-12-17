#!/usr/bin/env bash
# setup-uinput.sh — let the dsh-desktop-hyprland plugin use /dev/uinput
#
# The plugin moves the pointer, clicks, drags, scrolls and sends keycodes
# through ydotool, which needs read+write access to /dev/uinput. This script
# installs one udev rule that grants that access, verifies it, and can remove
# it again.
#
# Modes (pick one; the default is chosen from what the system provides):
#   --uaccess       udev TAG+="uaccess": systemd-logind grants the device to
#                   the user of the active local session. No group membership,
#                   nothing added permanently to the user. Default on systemd.
#   --group NAME    udev GROUP="NAME" MODE="0660" and add your user to NAME.
#                   Default on non-systemd systems. NOTE: on most systems
#                   GROUP="input" also grants read access to /dev/input/event*
#                   (all physical keyboards and mice), not just /dev/uinput.
#                   You must log out and back in for group membership to apply.
#   --mode 0666     world-readable/writable /dev/uinput. Convenience only:
#                   any local process can then inject input. Not the default.
#
# Usage:
#   sudo ./setup/setup-uinput.sh                 # install (auto mode)
#   sudo ./setup/setup-uinput.sh --uaccess       # force systemd-logind ACLs
#   sudo ./setup/setup-uinput.sh --group input   # force 0660 + input group
#   sudo ./setup/setup-uinput.sh --mode 0666     # force 0666 (not recommended)
#   sudo ./setup/setup-uinput.sh --uninstall     # remove this script's files
#   ./setup/setup-uinput.sh --check              # read-only: can you open it?
#   ./setup/setup-uinput.sh --force ...          # reinstall even if access works
#
# Options:
#   --user NAME      user that runs DSH (default: $SUDO_USER, else $USER)
#   --no-add-user    with --group: do not add the user to the group
#   -h, --help       this text
#
# This script only writes:
#   /etc/udev/rules.d/99-dsh-desktop-uinput.rules
#   /etc/modules-load.d/dsh-desktop-uinput.conf   (systemd only)
# and never edits or removes udev rules or module lists owned by other packages.
# The plugin itself checks real access to /dev/uinput, so `desktop` action
# `status` is the final word on whether pointer input is available.

set -euo pipefail

PROG=${0##*/}
RULE_FILE=/etc/udev/rules.d/99-dsh-desktop-uinput.rules
MODULES_FILE=/etc/modules-load.d/dsh-desktop-uinput.conf
DEV=/dev/uinput
DEFAULT_GROUP=input
ORIG_ARGS=("$@")

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
}

say()  { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

ACTION=install
FORCE=0
MODE_KIND=auto          # auto | uaccess | group | mode666
GROUP=$DEFAULT_GROUP
GROUP_SET=0
UACCESS_SET=0
MODE_SET=0
TARGET_USER=${SUDO_USER:-${USER:-}}
ADD_USER=1

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --check|--status) ACTION=check ;;
    --uninstall) ACTION=uninstall ;;
    --uaccess) MODE_KIND=uaccess; UACCESS_SET=1 ;;
    --group)
      [ $# -ge 2 ] || die "--group needs a group name"
      GROUP=$2; GROUP_SET=1; MODE_KIND=group; shift ;;
    --group=*) GROUP=${1#*=}; GROUP_SET=1; MODE_KIND=group ;;
    --mode)
      [ $# -ge 2 ] || die "--mode needs a value (0660 or 0666)"
      MODE=$2; MODE_SET=1; shift ;;
    --mode=*) MODE=${1#*=}; MODE_SET=1 ;;
    --user)
      [ $# -ge 2 ] || die "--user needs a user name"
      TARGET_USER=$2; shift ;;
    --user=*) TARGET_USER=${1#*=} ;;
    --no-add-user) ADD_USER=0 ;;
    --force) FORCE=1 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

# --mode 0660/0666: 0660 is the group mode, 0666 is standalone.
if [ "$MODE_SET" -eq 1 ]; then
  case "$MODE" in
    0660)
      if [ "$MODE_KIND" = uaccess ]; then die "--mode 0660 cannot be combined with --uaccess"; fi
      if [ "$MODE_KIND" = mode666 ]; then die "--mode 0660 cannot be combined with --mode 0666"; fi
      MODE_KIND=group ;;
    0666)
      if [ "$MODE_KIND" = uaccess ]; then die "--mode 0666 cannot be combined with --uaccess"; fi
      if [ "$GROUP_SET" -eq 1 ]; then die "--mode 0666 does not use a group"; fi
      MODE_KIND=mode666 ;;
    0664) die "--mode 0664 is not supported: the plugin needs write access to create a virtual device; use 0660 (group) or 0666" ;;
    *) die "unsupported --mode '$MODE' (use 0660 or 0666)" ;;
  esac
fi
if [ "$UACCESS_SET" -eq 1 ] && [ "$GROUP_SET" -eq 1 ]; then
  die "--uaccess cannot be combined with --group"
fi

if ! [[ "$GROUP" =~ ^[a-z_][a-z0-9_-]*$ ]]; then
  die "invalid group name '$GROUP'"
fi

is_systemd() { [ -d /run/systemd/system ]; }
have() { command -v "$1" >/dev/null 2>&1; }

# user_can_rw USER: true when USER can open /dev/uinput read+write right now.
# Runs the check as that user when we are root, because root can always open it
# and that would hide a missing permission for the desktop user.
user_can_rw() {
  local user=$1
  [ -e "$DEV" ] || return 2
  if [ "$(id -u)" -eq 0 ] && [ -n "$user" ] && [ "$user" != root ]; then
    if have runuser; then
      runuser -u "$user" -- test -r "$DEV" -a -w "$DEV" 2>/dev/null && return 0 || return 1
    elif have su; then
      su -s /bin/sh "$user" -c "test -r '$DEV' -a -w '$DEV'" 2>/dev/null && return 0 || return 1
    else
      return 1
    fi
  fi
  if [ -n "$user" ] && [ "$(id -un)" != "$user" ]; then
    return 1
  fi
  [ -r "$DEV" ] && [ -w "$DEV" ]
}

user_exists() { id -u "$1" >/dev/null 2>&1; }
group_exists() { getent group "$1" >/dev/null 2>&1; }
user_in_group() { id -nG "$1" 2>/dev/null | tr ' ' '\n' | grep -qx -- "$2"; }

rule_content() {
  local header
  header="# Managed by dsh-desktop-hyprland setup/setup-uinput.sh.
# Grants the desktop plugin access to /dev/uinput for pointer and keycode
# injection (ydotool). Remove with: sudo $PROG --uninstall"
  case "$MODE_KIND" in
    uaccess)
      printf '%s\n%s\n' "$header" \
        'SUBSYSTEM=="misc", KERNEL=="uinput", TAG+="uaccess", OPTIONS+="static_node=uinput"' ;;
    group)
      printf '%s\n%s\n' "$header" \
        "SUBSYSTEM==\"misc\", KERNEL==\"uinput\", GROUP=\"$GROUP\", MODE=\"0660\", OPTIONS+=\"static_node=uinput\"" ;;
    mode666)
      printf '%s\n%s\n' "$header" \
        'SUBSYSTEM=="misc", KERNEL=="uinput", MODE="0666", OPTIONS+="static_node=uinput"' ;;
  esac
}

print_device_state() {
  local user=$1
  say "device:  $DEV"
  if [ -e "$DEV" ]; then
    say "         $(ls -l "$DEV" 2>/dev/null || true)"
    if have getfacl; then
      local acl
      acl=$(getfacl -p "$DEV" 2>/dev/null | grep -E '^user:[^:]+:' || true)
      if [ -n "$acl" ]; then say "         ACL: $(printf '%s' "$acl" | tr '\n' ' ')"; fi
    fi
  else
    say "         (missing: the uinput kernel module is not loaded or not available)"
  fi
  if [ -n "$user" ]; then
    if user_can_rw "$user"; then
      say "access:  user '$user' can read+write $DEV: yes"
    else
      say "access:  user '$user' can read+write $DEV: no"
    fi
  else
    say "access:  no target user given; run with --user <name> or as your desktop user"
  fi
  say "rule:    $RULE_FILE ($([ -f "$RULE_FILE" ] && echo present || echo absent))"
  if [ -f "$RULE_FILE" ]; then sed 's/^/         | /' "$RULE_FILE"; fi
  if is_systemd; then
    say "systemd: yes (systemd-logind; uaccess ACLs are available)"
  else
    say "systemd: no (uaccess is not available; use --group)"
  fi
  if have udevadm; then
    say "udevadm: $(command -v udevadm)"
  else
    say "udevadm: not found (rules may need a replug or reboot to apply)"
  fi
}

apply_udev() {
  if have udevadm; then
    say "== reloading udev rules =="
    udevadm control --reload-rules 2>/dev/null || warn "udevadm control --reload-rules failed"
    udevadm trigger --name-match=uinput 2>/dev/null || warn "udevadm trigger --name-match=uinput failed"
    if have udevadm; then udevadm settle 2>/dev/null || true; fi
  else
    warn "udevadm not found; the rule will apply after a replug or reboot"
  fi
}

cmd_check() {
  local user=$TARGET_USER
  [ -n "$user" ] || user=$(id -un)
  print_device_state "$user"
  if user_can_rw "$user"; then
    say ""
    say "OK: '$user' can open $DEV read+write."
    return 0
  fi
  say ""
  say "NOT READY: '$user' cannot open $DEV read+write yet."
  if [ -f "$RULE_FILE" ]; then
    say "A rule is installed. If it uses --group and '$user' was just added to"
    say "group '$GROUP', log out and back in, then run --check again."
    say "On systemd, --uaccess only covers the active local session; from an"
    say "SSH or remote session the ACL is not applied."
  else
    say "Run 'sudo $PROG' once to install the udev rule."
  fi
  return 1
}

require_root() {
  if [ "$(id -u)" -ne 0 ]; then
    say "Root is required to write $RULE_FILE and reload udev."
    say "Re-run with root: sudo bash $0 ${ORIG_ARGS[*]:-}"
    exit 1
  fi
}

cmd_install() {
  local user=$TARGET_USER
  [ -n "$user" ] || user=$(id -un)

  # Already usable: do not touch anything unless --force was given.
  if [ "$FORCE" -eq 0 ] && user_can_rw "$user"; then
    say "OK: '$user' can already open $DEV read+write; nothing to do."
    say "Use --force to change the udev rule anyway."
    return 0
  fi

  # Resolve auto mode from the system, then validate the chosen mode.
  if [ "$MODE_KIND" = auto ]; then
    if is_systemd; then MODE_KIND=uaccess; else MODE_KIND=group; fi
  fi
  case "$MODE_KIND" in
    uaccess)
      if ! is_systemd; then
        die "systemd-logind was not detected (no /run/systemd/system); uaccess ACLs will not be applied. Use --group $DEFAULT_GROUP instead."
      fi ;;
    group)
      if ! group_exists "$GROUP"; then
        die "group '$GROUP' does not exist; create it first (e.g. sudo groupadd --system $GROUP) or pass --group <existing-group>"
      fi ;;
    mode666)
      warn "MODE 0666 lets ANY local process open $DEV and inject keyboard/mouse input. Use it only on a single-user machine you control." ;;
  esac
  if [ -n "$user" ] && [ "$user" != root ] && ! user_exists "$user"; then
    die "user '$user' does not exist"
  fi
  if [ "$user" = root ]; then user=""; fi

  require_root

  if ! [ -e "$DEV" ]; then
    say "== loading the uinput kernel module =="
    if have modprobe; then
      modprobe uinput 2>/dev/null || warn "modprobe uinput failed"
    else
      warn "modprobe not found; cannot load uinput"
    fi
  fi

  say "== module autoload =="
  if is_systemd && [ -d /etc/modules-load.d ]; then
    printf 'uinput\n' > "$MODULES_FILE"
    say "wrote $MODULES_FILE"
    if [ -f /etc/modules-load.d/uinput.conf ]; then
      warn "/etc/modules-load.d/uinput.conf exists (from another setup); left untouched"
    fi
  elif is_systemd; then
    warn "/etc/modules-load.d does not exist; relying on the module being builtin or loaded at boot"
  else
    say "non-systemd system: module loaded for now; add 'uinput' to your distro's"
    say "boot-time module list (for example /etc/modules or /etc/conf.d/modules)"
    say "if you want it loaded automatically after reboot."
  fi

  say "== udev rule =="
  local tmp
  tmp=$(mktemp "${RULE_FILE}.XXXXXX")
  rule_content > "$tmp"
  chmod 0644 "$tmp"
  chown root:root "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$RULE_FILE"
  say "wrote $RULE_FILE:"
  sed 's/^/  | /' "$RULE_FILE"

  local added_group=0
  if [ "$MODE_KIND" = group ] && [ "$ADD_USER" -eq 1 ] && [ -n "$user" ] && [ "$user" != root ]; then
    if user_in_group "$user" "$GROUP"; then
      say "user '$user' is already in group '$GROUP'"
    else
      if have usermod; then
        usermod -aG "$GROUP" "$user"
        added_group=1
        say "added user '$user' to group '$GROUP'"
      else
        warn "usermod not found; add '$user' to group '$GROUP' yourself"
      fi
    fi
  fi

  apply_udev

  say ""
  say "== result =="
  print_device_state "$user"

  if [ ! -e "$DEV" ]; then
    warn "$DEV is still missing. The rule is installed and will apply when the module"
    warn "is available, but pointer input cannot work until then. Containers, WSL and"
    warn "kernels built without uinput usually lack it."
    return 1
  fi

  if [ -n "$user" ] && user_can_rw "$user"; then
    say ""
    say "OK: '$user' can open $DEV read+write. Check with the 'desktop' action status."
    return 0
  fi

  case "$MODE_KIND" in
    group)
      if [ "$added_group" -eq 1 ]; then
        say ""
        say "Installed. Log out and back in (group membership is read at login),"
        say "then verify with: $PROG --check"
        say "Note: group '$GROUP' may also grant read access to /dev/input/event*"
        say "(physical keyboards and mice). Use --uaccess instead if you want to avoid that."
      else
        say ""
        say "Installed, but '$user' still cannot open $DEV. Run '$PROG --check' after"
        say "logging out and back in (or after a reboot), and check udev rule ordering."
      fi ;;
    uaccess)
      say ""
      say "Installed. The ACL is granted to the user of the active local session."
      say "If DSH runs in an SSH or remote session, log in locally or use --group."
      say "Verify with: $PROG --check (or the 'desktop' action status)." ;;
    mode666)
      say ""
      say "Installed the 0666 rule. Verify with: $PROG --check (or the 'desktop' action status)." ;;
  esac
  return 0
}

cmd_uninstall() {
  require_root
  local removed=0
  if [ -f "$RULE_FILE" ]; then
    rm -f "$RULE_FILE"
    say "removed $RULE_FILE"
    removed=1
  else
    say "no rule at $RULE_FILE (nothing to remove)"
  fi
  if [ -f "$MODULES_FILE" ]; then
    rm -f "$MODULES_FILE"
    say "removed $MODULES_FILE"
    removed=1
  fi
  if [ "$removed" -eq 1 ]; then
    apply_udev
  fi
  if [ -e "$DEV" ] && have modprobe; then
    modprobe -r uinput 2>/dev/null || say "uinput module is in use or builtin; it will unload at reboot"
  fi
  say ""
  say "Done. Rules and module lists owned by other packages were not touched."
  say "If you added your user to group '$GROUP' only for this plugin, remove it"
  say "yourself when nothing else needs it: sudo gpasswd -d <user> $GROUP"
  say "(the plugin's pointer input stops working until a rule is installed again)."
  return 0
}

case "$ACTION" in
  check) cmd_check ;;
  install) cmd_install ;;
  uninstall) cmd_uninstall ;;
esac
