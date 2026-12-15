#!/usr/bin/env bash
# Upload one local file to Azure DevOps work item attachments; print its URL.
# Usage: upload-attachment.sh <file>
# Uses curl because `az devops invoke --in-file` corrupts binary files.
# Uses jq when installed, otherwise python (Windows/Git Bash has no jq).
set -euo pipefail

file="${1:?usage: upload-attachment.sh <file>}"
[[ -f "$file" ]] || { echo "not a file: $file" >&2; exit 1; }

py() { if command -v python3 >/dev/null 2>&1 && python3 -c '' 2>/dev/null; then python3 "$@"; else python "$@"; fi; }
uri() { if command -v jq >/dev/null 2>&1; then printf %s "$1" | jq -sRr @uri; else py -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$1"; fi; }
url_of() { if command -v jq >/dev/null 2>&1; then jq -r .url; else py -c 'import sys,json;print(json.load(sys.stdin)["url"])'; fi; }

org=$(az devops configure --list | sed -n 's/^organization = //p')
project=$(az devops configure --list | sed -n 's/^project = //p')
token=$(az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --query accessToken -o tsv)
name=$(uri "$(basename "$file")")
project_enc=$(uri "$project")

curl -sSf -X POST \
	-H "Authorization: Bearer $token" \
	-H "Content-Type: application/octet-stream" \
	--data-binary "@$file" \
	"${org%/}/${project_enc}/_apis/wit/attachments?fileName=${name}&api-version=7.1" \
	| url_of
