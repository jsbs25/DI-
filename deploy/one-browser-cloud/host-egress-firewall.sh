#!/usr/bin/env bash
set -euo pipefail

# Only browser-session containers use dynamic addresses in this dedicated subnet.
# Caddy (.2) and SealSkin (.3) are trusted control-plane containers.
SESSION_SUBNET="172.30.0.0/24"
TRUSTED_CADDY_IP="172.30.0.2"
TRUSTED_SEALSKIN_IP="172.30.0.3"
CHAIN="ONE_BROWSER_EGRESS"

if ! command -v iptables >/dev/null 2>&1; then
  echo "iptables is required to enforce the One browser egress policy." >&2
  exit 1
fi
if ! iptables -nL DOCKER-USER >/dev/null 2>&1; then
  echo "Docker DOCKER-USER chain is missing. Start Docker before enabling this policy." >&2
  exit 1
fi

iptables -N "$CHAIN" 2>/dev/null || true
iptables -F "$CHAIN"

# Deny loopback, private, link-local, shared, reserved, multicast and metadata
# destinations. Public IPv4 destinations remain reachable.
for network in \
  0.0.0.0/8 \
  10.0.0.0/8 \
  100.64.0.0/10 \
  127.0.0.0/8 \
  169.254.0.0/16 \
  172.16.0.0/12 \
  192.0.0.0/24 \
  192.0.2.0/24 \
  192.168.0.0/16 \
  198.18.0.0/15 \
  198.51.100.0/24 \
  203.0.113.0/24 \
  224.0.0.0/4 \
  240.0.0.0/4 \
  255.255.255.255/32
do
  iptables -A "$CHAIN" -d "$network" -j DROP
done
iptables -A "$CHAIN" -j RETURN

# Remove previous copies so the script is safe to run after a reboot/redeploy.
while iptables -C DOCKER-USER -s "$TRUSTED_CADDY_IP" -j RETURN 2>/dev/null; do
  iptables -D DOCKER-USER -s "$TRUSTED_CADDY_IP" -j RETURN
done
while iptables -C DOCKER-USER -s "$TRUSTED_SEALSKIN_IP" -j RETURN 2>/dev/null; do
  iptables -D DOCKER-USER -s "$TRUSTED_SEALSKIN_IP" -j RETURN
done
while iptables -C DOCKER-USER -s "$SESSION_SUBNET" -j "$CHAIN" 2>/dev/null; do
  iptables -D DOCKER-USER -s "$SESSION_SUBNET" -j "$CHAIN"
done

# The trusted proxy/control-plane containers need to reach the isolated browser
# containers. Browser sessions themselves cannot reach private destinations.
iptables -I DOCKER-USER 1 -s "$TRUSTED_CADDY_IP" -j RETURN
iptables -I DOCKER-USER 2 -s "$TRUSTED_SEALSKIN_IP" -j RETURN
iptables -I DOCKER-USER 3 -s "$SESSION_SUBNET" -j "$CHAIN"

# DOCKER-USER handles forwarded traffic, not packets addressed to the Docker
# host itself. Block the whole browser bridge from reaching host INPUT services
# (including services bound to the bridge gateway or the host's public address).
while iptables -C INPUT -s "$SESSION_SUBNET" -j DROP 2>/dev/null; do
  iptables -D INPUT -s "$SESSION_SUBNET" -j DROP
done
iptables -I INPUT 1 -s "$SESSION_SUBNET" -j DROP

echo "One browser egress policy installed for session subnet $SESSION_SUBNET."
