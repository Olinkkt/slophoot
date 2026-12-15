# Slophoot

Self-hosted Kahoot-style quiz. The GitHub repository is [Olinkkt/slophoot](https://github.com/Olinkkt/slophoot); the app name is Slophoot. A host creates a room (and can remove a player by clicking their nickname in the lobby), players join with a PIN and nickname, the host picks a quiz and starts it, and everyone plays timed multiple-choice rounds with scoring, streaks and a final podium. Quizzes are made in the editor at `/editor` and stored in SQLite. Room and game state live in memory and are cleared when the server restarts. Players cannot join once a game has started, and a player who disconnects mid-game leaves it.

## Run in development

```bash
npm install
npm run dev
```

`npm run dev` runs `tsx watch server.ts`, which serves Next.js and Socket.io on the same HTTP server.

- Host: [http://localhost:3000/host](http://localhost:3000/host)
- Players: [http://localhost:3000](http://localhost:3000)
- Quiz editor: [http://localhost:3000/editor](http://localhost:3000/editor)

Reloading the host page asks for confirmation. If the host reloads anyway, or the connection drops, the room stays open for 12 seconds. Players see "Host is reconnecting…" until the host is back. The host page keeps a host token in `sessionStorage` and, on reconnect, reclaims the same PIN and player list, including when the previous socket is still marked connected. Players see "The room was closed" only if the host does not come back in that time.

## Production

```bash
npm run build
npm start
```

For deploying with **Coolify**, see the [Coolify Deployment Guide](COOLIFY.md).


## Folder structure

- `server.ts` — HTTP server, Next.js request handler, and Socket.io
- `src/server/rooms.ts` — in-memory rooms, PIN generation, and join rules
- `src/server/socket.ts` — host, player, and disconnect events
- `src/shared/events.ts` — shared Socket.io event types
- `src/lib/socket.ts` — typed Socket.io client hook
- `src/app/page.tsx` — player join page
- `src/app/host/page.tsx` — host lobby and host game screens
- `src/app/editor/page.tsx` — quiz editor
- `src/app/api/quizzes/route.ts` — list and create quizzes
- `src/server/game.ts` — game rounds, timer, and scoring
- `src/server/quizzes.ts` — SQLite quiz store (`node:sqlite`, needs Node 22.5 or newer)
- `src/components/game.tsx` — host and player game screens

Room rules are covered by `npm test`. `npm run lint` checks the source, and `npm run typecheck` generates Next.js route types and then runs `tsc --noEmit`.

## Configuration

`PORT` (default `3000`) is the HTTP port.

`HOST_PASSWORD` protects `/host`, `/editor` and the quiz API. Players don't need it. A sign-in lasts 12 hours, and ten wrong passwords lock sign-in for ten minutes. If it is unset, anyone can host games and edit quizzes.

`DB_PATH` (default `data/slophoot.db`) is the SQLite quiz database. An empty database gets a demo quiz. In Docker, mount a volume at `/app/data` to keep quizzes across deploys.

`HOST` sets the bind address. Leave it unset to listen on every interface, which is what you want when players join from phones on the same network. The startup log then lists those LAN addresses next to `http://localhost:<port>`. `HOST=0.0.0.0` and `HOST=::` listen on every interface too; the log still shows `http://localhost:<port>` and the LAN addresses, not `http://0.0.0.0:<port>`. Set `HOST=127.0.0.1` to accept connections from this machine only.

`HOST_CREATE_COOLDOWN_MS` (default `1000`) is the minimum time between room creates on one connection. `HOST_CREATE_MAX_PER_IP` (default `20`) is how many rooms one client address can have open. The cap uses the socket's remote address. When every PIN is already taken, the host gets an error instead of staying on "Creating room…".

`ALLOWED_ORIGINS` is an optional comma-separated list of extra browser origins allowed to open a Socket.io connection, for example `https://quiz.example.com`. A connection is allowed when its `Origin` host matches the request `Host`, when that origin is in the list, or when the request has no `Origin` header (non-browser clients). Other origins are refused.

`ALLOWED_HOSTS` is an optional comma-separated list of hostnames or IP addresses this server should answer for. A port is optional (`localhost`, `127.0.0.1`, `192.168.1.20:3000`, `[::1]`). When the variable is set, HTTP requests and Socket.io connections whose `Host` header is not in the list are rejected. An entry without a port matches that host on any port; an entry with a port must match exactly. When `ALLOWED_HOSTS` is unset, every `Host` value is accepted and the origin check is unchanged. Set it when the process is reachable from a network you do not fully trust, so a DNS-rebinding client cannot pass the origin check by sending a matching `Host` and `Origin`.

## AI quiz generation

The quiz editor has a "Make a quiz with AI" panel. A teacher types a topic, or adds slides and notes (PDF, PPTX, DOCX, TXT, MD), picks the number of questions, difficulty and language, and gets a draft quiz in the editor to read through and fix before saving. The panel stays hidden until `OPENAI_API_KEY` is set.

The server passes the files to the OpenAI Responses API as they are and asks for a strict JSON schema (`src/server/ai-quiz.ts`). Questions that break the editor's rules, such as one with no right answer, are skipped. Limits: 5 files, 8 MB each, 20 MB in total.

`OPENAI_API_KEY` enables generation. Keep it on the server only.

`OPENAI_MODEL` (default `gpt-6-luna`) is the model used. It has to be a reasoning model that supports structured outputs and file input.

`AI_ACCESS_CODE` is an optional code the editor asks for before generating. Set it if the site is reachable by people you don't trust, because anyone who can open the editor can otherwise spend your API credit. Ten wrong codes lock generation for ten minutes.

`AI_MAX_PER_HOUR` (default `30`) caps generations for the whole server. At most two run at once.

## Dependency audit

`npm audit` reports [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) on upstream `braces` (a transitive ESLint dependency, dev-only). It only expands glob patterns from this repo's own ESLint config, so the advisory is accepted. Do not run `npm audit fix --force` to clear it: that downgrades `eslint-config-next`.

ESLint itself is on 10.x. `eslint-config-next@16.4.2` still pulls `eslint-plugin-import`, `eslint-plugin-jsx-a11y`, and `eslint-plugin-react`, whose published peer ranges stop at ESLint 9. Those plugins run under ESLint 10. `.npmrc` sets `legacy-peer-deps=true` so `npm ci` does not warn about that range or install the unsupported ESLint 9 release.
