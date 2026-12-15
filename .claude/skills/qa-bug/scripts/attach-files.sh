#!/usr/bin/env bash
# Add uploaded attachment URLs to a work item as "Attached File" relations.
# Usage: attach-files.sh <work-item-id> <attachment-url>...
# Uses jq when installed, otherwise python (Windows/Git Bash has no jq).
set -euo pipefail

id="${1:?usage: attach-files.sh <id> <url>...}"
shift
(( $# > 0 )) || { echo "no attachment urls given" >&2; exit 1; }

py() { if command -v python3 >/dev/null 2>&1 && python3 -c '' 2>/dev/null; then python3 "$@"; else python "$@"; fi; }

org=$(az devops configure --list | sed -n 's/^organization = //p')
token=$(az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --query accessToken -o tsv)
if command -v jq >/dev/null 2>&1; then
	patch=$(printf '%s\n' "$@" | jq -R '{op:"add",path:"/relations/-",value:{rel:"AttachedFile",url:.}}' | jq -s .)
else
	patch=$(py -c 'import sys,json;print(json.dumps([{"op":"add","path":"/relations/-","value":{"rel":"AttachedFile","url":u}} for u in sys.argv[1:]]))' "$@")
fi

# System.AttachedFileCount is not returned by this project's process; count relations instead
summary='import sys,json;d=json.load(sys.stdin);n=sum(r["rel"]=="AttachedFile" for r in d.get("relations",[]));print("#%s now has %d attached file(s)"%(d["id"],n))'
curl -sSf -X PATCH \
	-H "Authorization: Bearer $token" \
	-H "Content-Type: application/json-patch+json" \
	--data "$patch" \
	"${org%/}/_apis/wit/workitems/${id}?api-version=7.1" \
	| if command -v jq >/dev/null 2>&1; then jq -r '"#\(.id) now has \([.relations[]? | select(.rel=="AttachedFile")] | length) attached file(s)"'; else py -c "$summary"; fi
