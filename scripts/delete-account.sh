#!/usr/bin/env bash
# Delete a user's account and personal data from the production database.
#
#   ./scripts/delete-account.sh someone@example.com          # dry run: shows what would change
#   ./scripts/delete-account.sh someone@example.com --apply  # actually deletes
#
# What happens:
#   - the user row and all their sessions are deleted;
#   - their player record keeps its id (so friends' scores and debts still add up)
#     but loses the email, account link and name (renamed "Deleted player").
# Games stay, because other players' history depends on them.
set -euo pipefail

EMAIL="$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')"
APPLY="${2:-}"
if [[ ! "$EMAIL" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  echo "Usage: $0 <email> [--apply]" >&2
  exit 1
fi

export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-ea32de48360f726ad07ff2037787b528}"
d1() { npx wrangler d1 execute cambio --remote --command "$1"; }

d1 "SELECT u.id AS user_id, u.name, p.id AS player_id,
      (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sessions,
      (SELECT COUNT(*) FROM game_members gm WHERE gm.player_id = p.id) AS games
    FROM users u LEFT JOIN players p ON p.email = u.email
    WHERE u.email = '$EMAIL'
    UNION ALL
    SELECT NULL, p.name, p.id, 0, (SELECT COUNT(*) FROM game_members gm WHERE gm.player_id = p.id)
    FROM players p WHERE p.email = '$EMAIL' AND NOT EXISTS (SELECT 1 FROM users WHERE email = '$EMAIL')"

if [[ "$APPLY" != "--apply" ]]; then
  echo "Dry run. Re-run with --apply to delete."
  exit 0
fi

NOW="$(($(date +%s) * 1000))"
d1 "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = '$EMAIL');
    UPDATE players SET name = 'Deleted player', email = NULL, user_id = NULL, updated_at = $NOW
      WHERE email = '$EMAIL' OR user_id IN (SELECT id FROM users WHERE email = '$EMAIL');
    DELETE FROM users WHERE email = '$EMAIL';"
echo "Deleted account data for $EMAIL."
