# SLUGGER Platform: Technology Transfer

Written at the end of Fall 2026 by James Ritter (JHU SARG) for whoever picks up SLUGGER next. Read this first, then the README of whichever repo you're working in.

## 1. What SLUGGER is and why it exists

SLUGGER is a web platform at alpb-analytics.com that gives Atlantic League (ALPB) players, coaches and front-office staff easy access to statistics and scouting reports. The ALPB has Trackman cameras in its parks but no in-house analytics department. SLUGGER turns that pitch-level data, plus box-score stats from iScore, into tools a coach can use before or during a game.

The architecture is a **host website plus a registry of widgets**. The website (`slugger-website`) handles accounts, permissions and the widget catalog. Each widget is its own app in its own repo, and the catalog's database table stores where each widget is served.

**Current usage:** SLUGGER isn't widely used yet, but the ALPB has told us it plans to use it more this coming season. iPads may be allowed in the dugout, which makes it even more important that the widgets work well and load fast during games.

## 2. Repository map (`slugger-analytics` GitHub org)

| Repo | What it is | Stack | Deploys via |
|---|---|---|---|
| `slugger-website` | Host site: accounts, permissions, widget catalog, admin pages | Next.js frontend, Node/Express backend, Aurora PostgreSQL, Cognito | `ecs-cicd.yml` → ECS Fargate on push to `main` |
| `General-Batter` (private) | General Batting widget: SLG heat maps by pitch, spray charts, performance vs. pitch types, PDF exports by player and team | Python/Dash, same structure as the Pitching Widget | GitHub Actions CI/CD, set up the same way as `ALPB_Pitching_Widget` |
| `ALPB_Pitching_Widget` | Pitcher scouting widget; General Batter's template | Python/Dash | `deploy.yml` (see its `HANDOFF.md` and `DEPLOYMENT_README.md`) |
| `baseball_flashcard` | Batter Flashcard: one-page scouting card on how to pitch to a hitter, plus team print packets | Node server + static client | `deploy.yml` → AWS Lambda behind the shared ALB on push to `main` |
| `SLUGGER-Stats-Widget` | League and player statistics, PDF reports | Python | `deploy.yml` |
| `slugger-outfielder` | Outfielder positioning optimizer (deployed version) | Python | `deploy.yml` |
| `new-outfielder-widget` | Alternative positioning formula, **never deployed** (see §6–7) | Python | `deploy.yml` exists but unused |
| `slugger-player-portal` | Searchable pool of available players | Node monorepo (turbo) | `deploy.yml` |
| `clubhouse-widget` | Clubhouse Management | Next.js + Supabase | Vercel (no GitHub workflow) |
| `Terraform-infrastructure` | Infrastructure as code for widgets and lineup optimization | Terraform | manual |
| `slugger-lambda-functions` | Scheduled data Lambda functions | Python | manual |
| `ClubhouseWidget_OLD` | Superseded; don't build on it | — | — |

## 3. Getting access and setting up locally

**Access**
- **AWS / Cognito:** granted by JHU's tech administrators. Coordinate with Dr. Dahbura to request it.
- **GitHub org:** ask James Ritter, or go through the `jhu-sarg` account, which has access.
- **iScore:** no key needed. All iScore pulls are public.
- **Trackman API key:** issued when you're given access to the SLUGGER site.
- **Never commit keys or `.env` files.** Get values from the current maintainers.

**Running `slugger-website` locally** (full detail in `DEVELOPMENT-GUIDE.md`, `DEPLOYMENT.md` and `WIDGET-AUTH.md`):

```bash
npm install
cp backend/.env.example backend/.env   # fill in values from the maintainers
npm run db:local:start                 # local PostgreSQL in Docker
./pull-rds-data.sh                     # optional: copy production data down
npm run dev                            # frontend and backend together
```

**Tests**

```bash
cd backend && npm test      # account permissions, invites, widget access, sessions, activity
cd frontend && npm test     # vitest
```

**Deploys:** the website's workflow runs on **every** push to `main`, docs-only changes included. Each merge rebuilds and redeploys the live site, so check that the site loads after you merge.

## 4. The account system (rebuilt Fall 2026)

This was the semester's largest project. **Read `backend/lib/accountPermissions.js` before changing anything about who can see what.** It's the single source of truth, mirrored in `frontend/src/lib/accountPermissions.ts`, with tests in `backend/test/account-permissions.test.js`.

**What we did and why**
- **We wiped all old accounts** and rebuilt the structure from the ground up. There were many unused accounts, and reassigning each one to the new permissions would have been a nightmare and more work than it was worth.
- Accounts fall into three groups: **team**, **league office**, and **website developer/admin**. Each account holds one "seat":
  - Team seats: player, coach, clubhouse manager, team admin, private widget developer
  - League office
  - Public widget developer, website admin
  - Public and team side also exist
- Sign-ups for every account type are paused. **Accounts are created only through invite links.**
  - The inviter chooses the account type.
  - Links can be single-person or shared, and can be cancelled.
  - League Office and team admins invite their own people, so the league no longer needs SARG to step in.
- Deleting an account fully deletes it, instead of just deactivating it.
- Older database rows still use the legacy roles (`league`, `admin`, `widget developer`). `accountPermissions.js` maps them, so no data migration is needed.
- A database constraint (`chk_role_team_id`) requires role `league` on any account with a team, so **a team seat lives in `team_role`, not `role`**. This trips people up.

**Admin pages added:** Site Activity (sign-ins and sign-ups), Admin Staff, League Staff, and the invite-links card.

## 5. Design decisions worth knowing

- **Each widget is an independent app**, registered in the catalog by URL. To add a widget, deploy it, then register it with a seed script (see `backend/db/seed-batting-widget.js` for the pattern).
- **New Python widgets should copy the Pitching Widget's structure.** General Batter was built this way and inherited its CI/CD with no extra setup.
- **PDF export is expected of every widget.** Coaches print these.
- **Pull data per player, not the full dataset.** In the Flashcard widget, querying one batter's pitches (~1,000 rows) instead of everything sped it up dramatically. Keep this pattern; it matters even more if widgets are used live on dugout iPads.
- **We removed defunct widgets** and the unmaintained "Superwidget" instead of fixing them.

## 6. Deferred work, known issues and next steps

**Deferred**
- **Historical stats database:** stats that didn't migrate from Pointstreak to iScore when Pointstreak was retired. After talking with Dr. Dahbura about how far back stats actually need to go, this may not be needed. Confirm with him before building it.

**Known issues**
- Nothing should be especially fragile, but **watch for bugs or security issues we may have missed**, especially around the new permissions.
- **Clubhouse Management** was pushed aside while we redid account types. Its protections need a redesign under the new account system, and it's hard to test without a team telling you what they need in a clubhouse.
- **Teams can now create private widgets.** Expect teams to need time to adjust to this, and expect support questions.
- **Launch tracking:** the database already records widget launches, but the history isn't trustworthy for usage analysis. Reset it so it records when each launch happened and by whom.

**Next steps (rough priority)**
1. **Give Clubhouse Management real focus**, including its protections under the new account types.
2. A **widget-usage dashboard** built on reset launch data, to see which widgets get used and which get passed over.
3. **Try the Superwidget again:** a widget that pulls PDF summaries from the other widgets (see §7).
4. **Fix the outfielder formulas** (see §7). Then compare `slugger-outfielder` and `new-outfielder-widget`, and consider deploying both so managers can choose.
5. Decide with the league whether to make the site **fully private** (no public accounts).
6. A team-admin version of the Site Activity dashboard, so teams can monitor their own users.
7. Advanced stats, such as an ALPB Wins Above Replacement. Watch out for small samples.

## 7. What we tried that didn't work

- **The Superwidget was an abject failure.** We deleted it. The goal behind it, one place to pull the PDF summaries from every widget, is still worth another attempt, built cleanly on the current widgets.
- **Both outfielder formulas are works in progress.** We struggled to limit how far the recommended positions could stray from straight-up positioning. Neither version reliably keeps its recommendations realistic yet, which is why the alternate formula in `new-outfielder-widget` was never deployed.

## 8. Who to ask

- **James Ritter**: reach him at his Hopkins email (jritte18@jh.edu) or through Dr. Dahbura. Owned the website, Flashcard, Pitching Widget and General Batter, and knows all the widgets.
- **Ariana Shafiee** (ashafie1@jhu.edu): website and account system
- **Aaron Ressom** (aressom1@jh.edu): website and account system
- **Nick Lee** (nlee98@jhu.edu): Stats widget
- **Aden Li** (ali95@jh.edu): Flashcard UI, Outfielder, smaller Pitching Widget changes
- **Dr. Anton Dahbura and Tad Berkery**: project direction, the league relationship, and AWS access requests
