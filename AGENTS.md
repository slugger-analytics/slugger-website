# SLUGGER platform: guidance for Codex

SLUGGER is the JHU SARG analytics platform for the Atlantic League (ALPB). This repo, `slugger-website`, is the host site. The widgets (General Batter, Flashcard, Pitching, Stats, Outfielder, Player Portal, Clubhouse) live in their own repos.

Read `TRANSFER.md` at the repo root before making substantial changes. It holds the project history, the repo map, design decisions, known issues and next steps. This file covers how to work in the repos day to day. (The same guidance is in the `slugger-platform` skill: `.claude/skills/slugger-platform/SKILL.md` for Claude Code and `.agents/skills/slugger-platform/SKILL.md` for Codex. Keep all three in step.)

## Architecture in one paragraph

`slugger-website` is the host: Next.js frontend, Node/Express backend, Aurora PostgreSQL, AWS Cognito for sign-in. Each widget is a separate app in its own repo, listed in the site's widget catalog (a database table of widget name → URL). Data comes from Trackman (pitch-level) and iScore (box scores, public, no key).

## Working in `slugger-website`

- Local setup: `npm install`, then `npm run db:local:start`, then `npm run dev` from the repo root. Details in `DEVELOPMENT-GUIDE.md`.
- Run `cd backend && npm test` and `cd frontend && npm test` before proposing any change to accounts, invites or widget access.
- **Every push to `main` that changes code redeploys the live site** (`.github/workflows/ecs-cicd.yml`). Docs-only changes (Markdown files and `.claude/`) don't, except files in `frontend/public/`. Work on a branch and open a pull request, never push to `main` directly.
- Register a new widget with a seed script modeled on `backend/db/seed-batting-widget.js`.

## Permissions: read before touching

- `backend/lib/accountPermissions.js` is the single source of truth for who can see and do what. The frontend mirror is `frontend/src/lib/accountPermissions.ts`. Change both together and update `backend/test/account-permissions.test.js`.
- A team seat is stored in `team_role`, not `role`. The `chk_role_team_id` constraint requires `role = "league"` on any account with a team.
- Legacy roles (`league`, `admin`, `widget developer`) still exist in old rows and are mapped in `accountPermissions.js`. Don't remove that mapping.
- Sign-ups were paused during the account rebuild. Public sign-up is allowed again, but it only ever makes a Public Access account; every other account type comes from an invite link. Don't let public sign-up create any other type.
- League Office sees every league team but not the Johns Hopkins research team (`teamHiddenFrom` in `backend/lib/assignableTeams.js`).
- Treat any change that widens access as security-sensitive. Point it out to the user explicitly.

## Working on widgets

- New Python widgets copy the structure of `ALPB_Pitching_Widget`. That gives them its GitHub Actions CI/CD. `General-Batter` follows this pattern.
- Every widget needs a PDF export.
- Query data per player (for example one batter's pitches), never the full dataset. Widgets may be used live on dugout iPads, so speed matters.
- Check each repo's README and its `.github/workflows/` before deploying. Most widgets deploy automatically on push to `main`. Clubhouse Management deploys through Vercel.

## Rules

- Never commit secrets, `.env` files or API keys. Ask the user for values.
- Never edit production data or Cognito users directly. Confirm with the user first.
- Don't disable or delete API Gateway keys that look orphaned. The widgets run on keys from deleted accounts (`ApiKey-95`, `ApiKey-210`); see `TRANSFER.md` §6.
- Don't build on `ClubhouseWidget_OLD`, and don't restore the deleted Superwidget code. Any new attempt starts fresh (see `TRANSFER.md` §7).
