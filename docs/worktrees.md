# Worktrees on the laptop

Several agents work this repo at once on Ian's Mac. `treehouse` keeps a pool of
pre-warmed git worktrees so that two of them never edit one checkout, which is
silent while it happens. None of this applies to a cloud session.

Use `treehouse`, not Claude Code's `EnterWorktree`: other agents see claims through
`treehouse status`, and `prune` does not clean up a worktree made outside the pool.

## Taking one

```bash
echo "${TREEHOUSE_DIR:-not in a worktree}"                        # already in one? stop here
treehouse get --lease --lease-holder "claude-<short-task-slug>"   # prints the path
```

`--lease` matters. A bare `treehouse get` opens an interactive subshell, which an
agent cannot use. With it, only the path goes to stdout, and no later `get` or
`prune` takes the worktree while you are idle in it.

`treehouse status` shows the pool and what is running in each.
`treehouse enter <n> --print-path` gives the path of one already in use.

## Returning it

Do this at the end of the session, and also when a piece of work is handed over or
merged. Unreturned worktrees are how the pool runs out.

1. **Stop the Docker stacks.** `treehouse return` ends processes inside the
   worktree, such as `next dev`, but containers, volumes and ports belong to the
   Docker daemon and would collide with the next agent.
   - e2e: `npm run test:e2e:stop`
   - dev: `docker compose down` with the same `COMPOSE_PROJECT_NAME` and ports you
     started it with. See below before running it without them.
2. **Commit and push.** The worktree is reset and handed on, so anything unpushed
   is gone.
3. **`treehouse return "$TREEHOUSE_DIR"`.** The command is `return`; there is no
   `exit`. If it says the worktree is dirty, it is asking whether you meant to throw
   work away. Use `--force` only once the branch is confirmed pushed.

To remove a worktree that still holds unlanded work, use `treehouse destroy <path>`.
It is a dry run unless given `--include-unlanded --yes`. Never use it to get unstuck.

## Multiple worktrees: isolate the Docker Compose project

Compose names its project after the directory, and every worktree is in a directory
called `big-shop`. So a plain `docker compose` command (`up`, `ps`, `exec`, `logs`,
`down`...) in a second worktree silently acts on the *first* one's containers,
database included. `DB_PORT` and `API_PORT` avoid port clashes only; they don't
change which containers it finds.

For a separate dev stack, name the project and choose free ports:

```bash
COMPOSE_PROJECT_NAME=bigshop-<worktree-name> DB_PORT=3309 API_PORT=8081 \
  docker compose up -d db api
```

Take it down the same way: `COMPOSE_PROJECT_NAME=... docker compose down -v`. If you
are ever unsure whose container something is, ask:

```bash
docker inspect <container> --format '{{range .Mounts}}{{.Source}}{{end}}'
```

This applies to the dev stack only. The e2e stack and `scripts/test-db.sh` name
their own projects; see [testing.md](./testing.md).
