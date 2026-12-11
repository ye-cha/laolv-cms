# laolv — one core, four shells

[Chinese](README.md) · **English** · [English docs site](docs-en/index.html)

Four self-hosted publishing programs that run alone or together:

| Product | What it is | Module | Default port |
|---|---|---|---|
| **laolvblog** | Blog. Posts, pages, comments, media library, 6 layouts | `blog` | 3300 |
| **laolvforum** | Forum. Boards, threads, DMs, reports, bans, trust levels | `bbs` | 3400 |
| **laolvstat** | Web analytics. 29 reports, hostnames, referrers, visitor profile | `stat` | 3100 |
| **laolvcom** | Business site. Products, cases, custom pages, contact form, 5 themes | `corp` | 3300 |

License: **MIT** (see `LICENSE`).

---

## 1. Why "one core + four shells"

This started as four standalone programs: 110k lines across 415 files. The problem was
not the line count — it was that **the same thing was written four times**: login, media
library, categories and tags, the admin frame, module switches. Fix one, forget three,
and the four sites quietly drift apart.

So it became:

```
        +---------------- laolvcore (one copy of the code) ----------------+
        |  accounts - permissions - admin frame - media - taxonomy        |
        |  theme engine - audit - backup - export - install wizard        |
        +------------------------------+----------------------------------+
                                       |  four site.config.js files
        +--------------+---------------+--------------+------------------+
     laolvblog      laolvforum                  laolvstat          laolvcom
     modules:       modules:                    modules:           modules:
     [blog]         [bbs]                       [stat]             [corp]
```

**A shell is one `modules` array.** Install a different set of modules and three things
change at once: the admin menu, the routing table, and the tabs in the user's own
dashboard. No commented-out code, no four build artifacts.

The four configurations live in `shells/`. Want a "blog + forum" site? Add `bbs` to the
array in `shells/blog/site.config.js` and restart.

---

## 2. No module, no admin

This is a **hard constraint in the code**, not a hidden button:

1. **The menu is generated from modules.** `menuFor()` in `shared/modules.js` only emits
   entries for modules that are actually installed.
2. **Routing is blocked per module.** `ROUTE_OWNER` in `blogsrv/lib/installed.js` maps
   every admin path to its owning module; uninstalled means 404. Doing only step 1 gives
   you "not in the menu, but type the URL and you're in".
3. **The user dashboard behaves the same way.** `NAV.needs` in `blogsrv/lib/uc.js`:
   "My threads" needs `bbs`, "My sites" needs `stat`.

All three stages were measured, not eyeballed: running `menuFor` for the four shells
gives 16 / 12 / 12 / 26 menu entries.

---

## 3. One admin, switchable

The admin is **the same shell**. Whatever channels you installed, the top bar offers that
many entries (`channelBar()` in `blogsrv/lib/admin.js`):

```
[site]  [Blog] [Business] [Forum] [Analytics]     View site   Help       + Write   Logout
```

- Only installed channels appear.
- With a single channel the whole bar is not rendered — a one-blog install should not
  carry a "switcher" that has exactly one choice.
- The current channel is a static label, not a link: a link that does nothing is more
  confusing than no link.
- A red dot when a service is unreachable, same signal as `.am-down` in the left menu.

The personal side lives at `/my` (`/user` and `/account` are legacy addresses served by
the same implementation):

```
/my                overview (profile, password, cross-channel counts)
/my/favorites      favorites        /my/notes          notes and annotations
/my/notifications  notifications    /my/comments       my comments
/my/messages       direct messages  /my/forum          my threads
/my/history        reading history  /my/sites          my sites (needs stat)
```

---

## 4. Getting it running

### 4.1 Prepare

**Prerequisites**: Docker with `docker compose`. `laolvctl` is a Node script, so you
also need **Node 22+** — or use the Docker one-liner below instead. Both do the same thing.

```bash
./laolvctl init
```

One command writes `.env`: three secrets filled with random values (24 bytes hex),
`LAOLV_SRC` pointed at the repository root (the parent of `opensource/`), file mode 600.
Secrets are never printed.

<details>
<summary>No Node? Run the same command in Docker</summary>

```bash
# Run from inside opensource/. A container cannot know your host paths, so pass it in:
ABS="$(cd .. && pwd)"
docker run --rm -v "$ABS":/w -w /w/opensource \
  -u "$(id -u):$(id -g)" -e LAOLV_SRC="$ABS" \
  node:22-alpine node ./laolvctl init
```

`-e LAOLV_SRC` is not optional: without it `.env` gets the in-container `/w`, which
does not exist on your host, and `docker compose up` then fails with a mount error
that does not mention paths at all. Inside a container `laolvctl` detects that case
and stops instead of writing a bad value.
</details>

<details>
<summary>Prefer to manage the secrets yourself (or you already have a .env)</summary>

```bash
cp .env.example .env
# Three values are required (compose uses ${X:?...}, not defaults):
#   CHANNEL_ADMIN_KEY  = openssl rand -hex 24
#   BBS_ADMIN_KEY      = openssl rand -hex 24   <- different from the one above
#   STAT_SALT          = openssl rand -hex 24   <- generate once, never change it
$EDITOR .env
```

`LAOLV_SRC` must point at the repository root (the directory containing `blogsrv/`,
`bbssrv/`, `stat2/`, `accountd/`). If you copy `opensource/` out on its own, use an
absolute path.
</details>

### 4.2 Start

```bash
# Blog only (core is the shared account service; every combination needs it)
docker compose --profile core --profile blog up -d

# Blog + business site
docker compose --profile core --profile blog --profile corp up -d

# All four
docker compose --profile core --profile blog --profile forum --profile stat --profile corp up -d

# Public, with per-domain routing and automatic certificates
docker compose --profile core --profile blog --profile proxy up -d
```

**For local testing you don't need Caddy** — use the loopback ports directly:

| Shell | Address |
|---|---|
| accounts | http://127.0.0.1:8081 |
| blog | http://127.0.0.1:8082 |
| forum (public) | http://127.0.0.1:8083 |
| forum (admin) | http://127.0.0.1:8084 |
| analytics | http://127.0.0.1:8085 |
| business site | http://127.0.0.1:8086 |

### 4.3 Create the first account

The first visit goes through the install wizard (`/install`). Accounts live in
`accountd`; all four shells share one `users` table — that is how "one account, four
sites" works.

---

## 5. Layout

```
opensource/
├── LICENSE                  MIT
├── docker-compose.yml       full stack + four profiles
├── Caddyfile                routes by Host (domains come from .env, not hard-coded)
├── .env.example             every variable, and why it must not be changed casually
└── shells/
    ├── blog/site.config.js   modules: [core, content, blog]
    ├── forum/site.config.js  modules: [core, content, bbs]
    ├── stat/site.config.js   modules: [core, content, stat]
    └── corp/site.config.js   modules: [core, content, corp]
```

The core lives in the rest of the repository: `blogsrv/` (admin and content core),
`shared/` (module table, the single source of truth), `accountd/` (accounts),
`bbssrv/` (forum), `stat2/` (analytics).

---

## 6. Deliberate trade-offs

**No open registration unless you turn it on.** The forum's `reports`, `messages` and
`notifications` tables are empty in the default dataset, and the moderation queue has
never seen real traffic. Until those paths have been exercised for real, the forum shell
ships with **open registration off**.

**Payments are implemented, but you supply the merchant credentials.** Orders, stock
reservation, coupons, refunds and reconciliation export all exist (`blogsrv/lib/pay/`).
Channels are "one file plus one registration": WeChat Native, WeChat JSAPI, Alipay
desktop, Alipay mobile web, cash on delivery. Adding a sixth does not touch the core.
**A channel without merchant config simply does not appear at checkout** (rather than
failing when clicked). The gate `blogsrv/tools/check-p11-shop.js` runs 14 checks without
mocking the adapter: real RSA keys, real AES-GCM decryption, real signature verification;
only the WeChat server is replaced.

**Change `SALT` and history breaks.** Visitor IDs are hashes of `salt + ip + ua`;
changing the salt turns every returning visitor into a new one. Generate it once on the
first deploy, put it in `.env`, and leave it alone.

**Time is stored in UTC and rendered in Asia/Shanghai.** `published_at` in the database
is a UTC second-precision string; the page adds 8 hours via `T.bj()` before formatting.
That keeps exports, server moves and timezone changes from shifting everything by
8 hours. (We have been bitten by this: a value stored as local time and then offset
again showed 20:15 as 04:15 the next day.) When importing old data, subtract 8 hours
before storing.

---

## 7. Backup: `laolvctl backup --all`

A product that asks you to install it must let you take your data out intact.

```bash
# Five databases (accounts / blog / business / analytics / forum) in one run,
# written to data/backups/<timestamp>/
node laolvctl backup --all --keep 7

# One only
node laolvctl backup --db blog

# List existing backups
node laolvctl list
```

- **Every database is snapshotted with `VACUUM INTO`, not `cp`.** Copying a live SQLite
  file (which in WAL mode also has `-wal`/`-shm` siblings) can capture a half-finished
  transaction; `integrity_check` then fails on restore, and that copy is all you have.
- **Every backup is verified on the spot**: `integrity_check` plus row counts of key
  tables. Anything off means failure. An unverified backup is not a backup.
- **The honest version of "four databases at one instant"**: these are four independent
  SQLite files with no cross-database transaction. What we can promise is "inside one
  backup window". The window is recorded as `window_ms` in `manifest.json`, along with
  each database's `snapshot_at`. Measured on five databases: about **55 ms**.
- A missing database is **skipped, not a failure**: a two-shell deployment backs up
  fine, and cron does not turn red every night.

A crontab entry (adjust the time):

```cron
20 4 * * * cd /path/to/laolv-cms/opensource && node laolvctl backup --all --keep 14 >> /var/log/laolv-backup.log 2>&1
```

---

## 8. Where the login page lives (two modes, don't mix them up)

There is one login page, but which domain serves it is decided by `PUBLIC_ORIGIN_BLOG`:

| Setting | Mode | Behaviour |
|---|---|---|
| **unset** | single site (open-source default) | the login page renders **on this site**; the password is still forwarded to the account service, and the session cookie is set on this domain |
| set (e.g. `https://example.com`) | multi-site | `/login`, `/register`, `/search` and other login-required redirects **302 to that domain**, so several sites share one session |

- Setting it to the same address as `PUBLIC_ORIGIN` is collapsed into single-site mode
  automatically — otherwise `/login` redirects to itself and the browser reports
  "too many redirects".
- There is still only one account store (`accountd`). Single-site mode is **not** a
  second account system: password checks, lockouts and audit all happen in the account
  service; the analytics shell merely sets the session on its own domain.
- With `AUTH_LOCAL=1` (reading the shared read-only account database) no login form is
  shown — in that deployment sessions can only be created by the main site, and a form
  that cannot submit is just dishonest.

---

## 9. Status

| Item | Status |
|---|---|
| Module gating (menu / routes / dashboard) | measured: 16 / 12 / 12 / 26 entries for the four shells |
| Admin channel bar | measured (appears with several channels, absent with one) |
| `/my` personal admin | measured (three entry points, one implementation, `/my` is canonical) |
| Full-stack compose | **measured**: each shell opens `/login` in under 3 seconds (`tools/check-g1-compose.sh`, 7/7) |
| Login path | **measured**: form submits, session set on the local domain, `/api/me` agrees, wrong password rejected (`tools/check-g1b-login.sh`, 6/6) |
| Backup | **measured**: `laolvctl backup --all`, five databases, consistent snapshot while writing (`tools/check-p1-8-backup.js`, 7/7) |
| Forum open registration | **not recommended**, see section 6 |
| Payments | **implemented** (orders, stock reservation, coupons, refunds, reconciliation, five channels, `check-p11-shop.js` 14/14); merchant config is yours |


---

## 10. License

**MIT**. See `LICENSE`.

Use it, change it, redistribute it, sell it — no attribution payment, no permission
needed. All it asks is that you keep the copyright notice and the license text.
There is no "community edition" crippled on purpose: this repository is the code
that runs in production.

---

Open an issue if something is off. In the report please state: which shell (what
`modules`), which step, expected versus actual.
