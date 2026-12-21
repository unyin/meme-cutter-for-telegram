---
name: session-end
description: Close out a work session on this repo with tickets, handover notes, commit, push and process cleanup. Use when the user says they are done, wants to stop here or end the session, or asks for handover notes.
argument-hint: "Optional: what the next session should focus on"
---

# Session end

Leave the repo so that `session-start` can resume it with no memory of this conversation.

## 1. Tickets

For each ticket touched this session:

- Decisions the user made that aren't on the ticket yet: `trekker comment add <id> -a user -c "..."`.
- **Finished** (its "Done when" check passes): mark its subtasks and the ticket `completed`, with a summary comment.
- **Unfinished**: keep it `in_progress`, with a checkpoint comment (`-a agent`) covering what is done, what is next, and which files are half-changed.

Done when: every decision from this conversation is on a ticket or in the spec, and every touched ticket's status matches the work.

## 2. Handover notes

Update `.scratch/sticker-editor/HANDOFF.md` in place. It is a description of now, so rewrite what changed and delete what stopped being true. Point to the spec, tickets and commits for detail.

"Start the next session here" names the next ticket, or the user's focus if they passed one. Record anything this session learned the hard way: a command that needed a workaround, a permission the user declined, a check that is still unverified.

Done when: each claim about tickets, commits and how to run the app has been checked against Trekker, git or the command itself.

## 3. Commit

Run the tests if code changed since they last passed. Failing tests go in the handover notes and the report; the work still gets committed, with the failure named in the commit message.

Review `git status` and stage by path: this session's work, the notes and `.trekker/trekker.db`. The GitHub repo is public, so look over the diff for secrets, personal details and third-party images. Files this session didn't touch stay uncommitted and go in the report.

## 4. Push

- **The user typed `/session-end` or asked for a push**: that is the go-ahead. List `git log origin/main..HEAD --oneline`, then push the current branch. If the push is rejected, report it and stop there; force-pushing needs its own yes.
- **Triggered by other wording** ("leave handover notes"): keep the commits local and ask about pushing in the last line of the report.

## 5. Processes

Stop every server and background task **this session** started, including the board if `session-start` launched it here. Delete this session's own temporary files, after moving anything worth keeping into the repo.

Processes from earlier sessions keep running. List them with name, port and pid, and offer to stop them.

Done when: each process this session started no longer answers on its port.

## 6. Report

- What now works or is decided.
- Tickets closed, and tickets still open.
- Commit hashes, and whether they are pushed.
- Anything left running, uncommitted, failing or unverified.
- Last line: the next ticket, and that `/session-start` picks it up.
