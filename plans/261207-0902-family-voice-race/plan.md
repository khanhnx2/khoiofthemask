# Family room: voice chat + 3-player race (paused)

Status: code done and checked locally (login, takeover, race, voice signalling with a fake mic);
waiting for the user to log in to Cloudflare so the Worker can be deployed and `PROD_URL` set.

## Decisions (from the user)
- Cloudflare (Workers + Durable Objects + Realtime TURN), free tier.
- Login with a 6-digit PIN per member (Bố, Khôi, Nguyên). PINs live ONLY in the Worker secret `PINS`
  (JSON `{ "<pin>": "bo" | "khoi" | "nguyen" }`), never in the repo (the repo is public).
- Same member logging in twice: the newer login wins, the older device is logged out.
- Low security is fine (family app).

## Done
- `assets/scripts/logic/family-room.ts`: protocol + RoomCore (login, takeover, relay, races, ranking). Tested in `tests/family-room.test.ts` (npm test: 1040 pass).
- `server/` Worker + Durable Object (`src/worker.ts`, `wrangler.toml`, `package.json`, `tsconfig.json`); deps installed; `npx tsc --noEmit -p server` passes.
- `.gitignore`: `server/.dev.vars`, `server/.wrangler/`.
- `assets/scripts/net/family-link.ts`: WebSocket client, PIN storage, reconnect, voice mesh (WebRTC). Not yet typechecked.

## Remaining
1. Typecheck family-link.ts (scratchpad tsconfig.check.json; recreate if the scratchpad was cleared).
2. game-root: GIA ĐÌNH menu button; PIN keypad screen; lobby (online, mic on/off, race, logout);
   race flow (countdown, same seed, no pause, send pos ~10 Hz, ghosts, results/ranking); kicked notice.
3. world-view: draw other racers as translucent ghosts.
4. Local end-to-end: `server/.dev.vars` with test PINs, `npx wrangler dev` (port 8787) + preview (8723), two tabs.
5. Deploy with the user: they run `npx wrangler login`, `npx wrangler secret put PINS`, optional TURN key secrets
   (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`), then `npx wrangler deploy`; put the workers.dev URL in `PROD_URL`.
6. Docs (docs/huong-dan.md), commit, push, verify live.
