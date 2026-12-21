---
name: session-start
description: Resume work on this repo from its handover notes. Use when the user says "pick up handover notes" or asks what's next at the start of a session.
argument-hint: "Nothing for a briefing, or a ticket id / \"go\" to start work straight away"
---

# Session start

Turn the handover notes into a **briefing**: where things stand, and the one ticket to work next.

## 1. Board

The Trekker board runs at http://127.0.0.1:3000/. Check for a listener first with `lsof -nP -iTCP:3000 -sTCP:LISTEN`.

- **Nothing listening**: run `trekker serve` from the repo root as a background task. It is now this session's process, and `session-end` stops it.
- **Something listening**: `lsof -a -p <pid> -d cwd` shows which folder it serves. If that is this repo, reuse it. If it is anything else, leave it running and say in the briefing that the port is taken.

Done when: the page answers `curl -sf`, or the briefing will say why it doesn't.

## 2. Notes against reality

Read `.scratch/sticker-editor/HANDOFF.md` in full, then check it against `git status --short`, `git log origin/main..main --oneline`, `trekker ready` and `trekker task list --status in_progress`.

The notes were true when written; the repo and Trekker are true now. Where they disagree, trust the repo and Trekker, and put the difference in the briefing.

Done when: uncommitted files, unpushed commits, in-progress tickets and ready tickets are each known, including when the answer is "none".

## 3. Pick the ticket

In order: the ticket the user named, then one already in progress, then the lowest id in `trekker ready`. Read it with `trekker task show`, `trekker subtask list` and `trekker comment list`, plus the spec sections it names.

## 4. Briefing

- Where things stand, in one or two lines, with the board link.
- Any difference found in step 2.
- The next ticket: its title and id, what will work once it's finished, its subtasks, and anything it needs from the user.
- Last line: ask whether to start that ticket.

If the user passed a ticket id or "go", give the briefing, claim the ticket (`trekker task update <id> -s in_progress`) and start work. Otherwise the ticket stays unclaimed until they answer.
