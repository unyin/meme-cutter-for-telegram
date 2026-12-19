# Issue tracker: Trekker

Issues for this repo live in [Trekker](https://www.npmjs.com/package/@obsfx/trekker), a CLI issue tracker. Its data is `.trekker/trekker.db` (SQLite), committed to git. Trekker is installed globally (`bun add -g @obsfx/trekker`); run every command from the repo root.

- Read `trekker quickstart` once per session for the full command list. Add `--toon` to commands for compact output.
- Kanban board: `trekker serve` (http://127.0.0.1:3000/).
- Statuses: `todo`, `in_progress`, `completed`, `wont_fix`, `archived`.
- Long documents (research notes, specs) live as markdown in `.scratch/<effort>/` and are linked from task comments, not pasted in.

## When a skill says "publish to the issue tracker"

`trekker task create -t "<title>" -d "<body>" [-e <epic-id>] [--tags "a,b"]`

## When a skill says "fetch the relevant ticket"

`trekker task show <id>` and `trekker comment list <id>`.

## Wayfinding operations

Used by `/wayfinder`.

- **Map**: an epic (prefix `MAP-`). The epic description holds the map body: Destination, Notes, Decisions so far, Not yet specified, Out of scope. Edit it with `trekker epic update <MAP-id> -d "<whole body>"`, which replaces the whole description, so read it first with `trekker epic show`.
- **Child ticket**: a task (prefix `TKT-`) created with `-e <MAP-id>`. The description holds the `## Question`. The ticket type is a tag: `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling` or `wayfinder:task`.
- **Blocking**: `trekker dep add <ticket> <blocker>`. `trekker dep list <ticket>` shows both directions.
- **Frontier**: `trekker ready` lists unblocked `todo` tasks. Filter to the map's tasks; the lowest id wins unless priority says otherwise.
- **Claim**: `trekker task update <id> -s in_progress`, before any work.
- **Resolve**: `trekker comment add <id> -a agent -c "Answer: ..."`, then `trekker task update <id> -s completed`, then add a line to the map epic's Decisions so far: `- <ticket title> (<id>): <one-line gist>`.
- **Out of scope**: `trekker task update <id> -s wont_fix`, plus one line in the map's Out of scope section.
