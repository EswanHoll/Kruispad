#!/usr/bin/env bash
# Presence check for secret *names* only — never prints values.
# ADR-0006 dual-read: reports SET / SET (legacy) / MISSING.
# ADR-0005: prefer SUPABASE_*__KRUISPAD; dual-read __SHARED (then unsuffixed / VITE_*)
# to match api/_supabaseAdmin.ts and api/_env.ts.
set -euo pipefail

# Each row: canonical|legacy_alias|...
# Host unsuffixed / VITE names are accepted as legacy during migration.
REQUIRED_GROUPS=(
  "SUPABASE_URL__KRUISPAD|SUPABASE_URL__SHARED|SUPABASE_URL|VITE_SUPABASE_URL"
  "SUPABASE_ANON_KEY__KRUISPAD|SUPABASE_ANON_KEY__SHARED|SUPABASE_ANON_KEY|VITE_SUPABASE_ANON_KEY"
  "SUPABASE_SERVICE_ROLE_KEY__KRUISPAD|SUPABASE_SERVICE_ROLE_KEY__SHARED|SUPABASE_SERVICE_ROLE_KEY"
  "SENDGRID_API_KEY__GEKKOTECH|SENDGRID_API_KEY__ORG_GEKKOTECH|SENDGRID_API_KEY__ORG|SENDGRID_API_KEY"
  "SENDGRID_FROM__KRUISPAD_NOREPLY|SENDGRID_FROM__KRUISPAD|SENDGRID_FROM__PROJ_KRUISPAD|SENDGRID_FROM_EMAIL|SENDGRID_FROM"
  "APP_BASE_URL__KRUISPAD|APP_BASE_URL__PROJ_KRUISPAD|APP_BASE_URL|VITE_APP_BASE_URL"
  "KRUISPAD_NOTIFY_SECRET__KRUISPAD|KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD|KRUISPAD_NOTIFY_SECRET"
)

is_set() {
  local key="$1"
  [[ -n "${!key:-}" ]]
}

missing=0
for group in "${REQUIRED_GROUPS[@]}"; do
  IFS='|' read -r -a names <<<"$group"
  canonical="${names[0]}"
  if is_set "$canonical"; then
    echo "SET $canonical"
    continue
  fi

  found_legacy=""
  for ((i = 1; i < ${#names[@]}; i++)); do
    legacy="${names[$i]}"
    if is_set "$legacy"; then
      found_legacy="$legacy"
      break
    fi
  done

  if [[ -n "$found_legacy" ]]; then
    echo "SET (legacy) $found_legacy (prefer $canonical)"
  else
    echo "MISSING $canonical"
    missing=1
  fi
done

exit "$missing"
