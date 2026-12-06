# Deploying to GitHub Pages

The repo already contains the workflow, `.github/workflows/deploy.yml`. Once you switch Pages on (a one-time step), every push to `main` publishes the app automatically.

Your site address will be:

**https://army-man-gif.github.io/Wukong/**

## One-time setup (about 2 minutes)

1. Open the repo on GitHub: https://github.com/Army-man-gif/Wukong
2. Click **Settings** (top bar of the repo), then **Pages** in the left sidebar.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
   (Not "Deploy from a branch". The workflow handles the build.)
4. That's it. Push any commit to `main`, or start it by hand:
   **Actions** tab → **Deploy to GitHub Pages** → **Run workflow**.
5. Wait for the green tick (under a minute). The live URL appears on the run's summary page and in **Settings → Pages**.

> If the repo is private, GitHub Pages needs a paid plan (Pro, Team or Enterprise). On a free account, make the repo public first: **Settings → General → Danger Zone → Change visibility**.

## What the workflow does

| Step | Why |
|---|---|
| `on: push: branches: [main]` | Runs on every push to `main`. `workflow_dispatch` adds a manual **Run workflow** button. |
| `permissions: pages: write, id-token: write` | Lets the job publish to Pages. Nothing else in the repo can be written. |
| `concurrency: group: pages` | Two pushes close together deploy one after the other instead of clashing. |
| `actions/checkout@v5` | Gets the code. |
| `actions/configure-pages@v5` | Reads your Pages settings. |
| "Collect the site files" | Copies only `index.html`, `css/`, `js/` and `data/` into `_site`, so `start.bat`, `tools/` and docs are not published. |
| `actions/upload-pages-artifact@v5` | Packages `_site`. |
| `actions/deploy-pages@v5` | Publishes it and prints the URL. |

## Troubleshooting

- **"Get Pages site failed" / 404 on configure-pages**: Pages isn't switched on yet, or Source is still "Deploy from a branch". Do step 3, then re-run.
- **Workflow didn't start**: check that the **Actions** tab is enabled (Settings → Actions → General → Allow all actions).
- **"Branch is not allowed to deploy to github-pages"**: Settings → Environments → github-pages → Deployment branches: add `main`.
- **Old version still showing**: hard-refresh with Ctrl+F5. Pages caches for up to 10 minutes.

## Your data on the live site

On the live site, visitors' edits are kept in their own browser (localStorage), so they survive a refresh, but nobody else sees them. The editor says so in a banner, and **Reset builds** in the top bar drops them and loads the published builds again. Builds a visitor marks with ♥ show up in their **Favorites** tab, also kept in their browser. To keep a change, send it from **Submit for review**; it goes live for everyone once you approve it in **Admin**.

Running `start.bat` edits `data/loadouts.json` directly, and opening `index.html` straight from disk keeps edits in that browser's localStorage.

## Updating the item list

New items on the wiki? Run this from the repo folder, then commit and push:

```powershell
python tools/fetch_wiki.py
```

## Community submissions (Supabase)

Every change to the shared builds goes through review. On the public site, visitors can edit, add and delete builds in the editor as usual, but that only changes their own browser copy. The **Submit for review** tab lists those changes (new build / edit / remove) and sends the ones they tick to a Supabase table, with an optional reason. It also has a form for typing a new build in from scratch. You approve or reject each one in the **Admin** tab (edits show exactly which slots and fields changed), and a GitHub Action applies approved ones to `data/loadouts.json` and republishes the site.

When you run the app locally with `start.bat` you edit `loadouts.json` directly; that is the owner path and skips review.

```
visitor ──submit──▶ Supabase pending_builds (kind: create / edit / delete, status: pending)
you (Admin tab) ──approve──▶ status: approved
GitHub Action (every 5 min) ──▶ adds / updates / removes in data/loadouts.json, commits, redeploys ──▶ status: merged
```

### 1. Supabase URL and anon key

1. In Supabase, open your project → **Project Settings** → **API** (or **Data API**).
2. Copy the **Project URL** (`https://<ref>.supabase.co`, without `/rest/v1/`) and the **anon public** key.
3. Put both in `js/config.js` as `SUPABASE_URL` and `SUPABASE_ANON_KEY`. They're already filled in for this project.

The anon key is meant to be public. The database rules only let it add pending builds; it can't read or change anything.

### 2. Create the table and rules

1. Supabase → **SQL Editor** → **New query**.
2. Paste all of [`supabase/setup.sql`](supabase/setup.sql) and click **Run**. It's safe to run again, and it adapts a `pending_builds` table you already made (adds missing columns, replaces its old policies).
3. Make an admin token: any long random string, 24+ characters. One way, in PowerShell:
   ```powershell
   [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
   ```
4. Save it in Supabase by running this in the SQL Editor (with your token pasted in):
   ```sql
   insert into private.admin_token (id, token) values (1, 'YOUR-TOKEN')
   on conflict (id) do update set token = excluded.token;
   ```
   Keep the token somewhere safe (a password manager). Don't commit it.

What the rules do: anyone can **insert** a row, but only with status `pending`. **Reading** and **updating** rows need the request header `x-admin-token` to match the saved token. Nobody can delete through the API.

### Resetting the admin token later

[`tools/set-admin-token.ps1`](tools/set-admin-token.ps1) does it in one go. It makes a new random token, saves it in Supabase, updates the GitHub secret (if the GitHub CLI `gh` is installed and signed in), and copies the token to your clipboard:

```powershell
powershell -ExecutionPolicy Bypass -File toolsset-admin-token.ps1
```

It asks for your Supabase **service_role** key (Project Settings → API). The key is used for that one request and isn't saved anywhere. You can also set `$env:SUPABASE_SERVICE_ROLE_KEY` first. Use `-Token "..."` to pick your own token, and `-SkipGitHub` to leave the secret alone.

It needs the `set_admin_token` function from `supabase/setup.sql`, so run that file once first if you set up before it existed.

### 3. Admin PIN

Change `ADMIN_PIN` in `js/config.js` from `change-me` to your own PIN, then commit and push.

The PIN only hides the Admin tab from casual visitors. Since `js/config.js` is public, it isn't real protection: the admin token from step 2 is. After the PIN, the Admin tab asks for the token once per browser session (tick **Remember on this device** to keep it).

### 4. GitHub Action secrets

The workflow [`.github/workflows/approve-build.yml`](.github/workflows/approve-build.yml) needs three secrets. On GitHub: repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Name | Value |
|---|---|
| `SUPABASE_URL` | the Project URL from step 1 |
| `SUPABASE_ANON_KEY` | the anon key from step 1 |
| `SUPABASE_ADMIN_TOKEN` | the admin token from step 2 |

Also check **Settings** → **Actions** → **General** → **Workflow permissions** is set to **Read and write permissions**, so the Action can commit `loadouts.json`.

Until the secrets exist, the workflow runs and exits without doing anything.

### Reviewing

1. Open the site → **Admin** → PIN → token.
2. Each pending build shows its items, tags, gating and notes. **Copy to my loadouts** opens it in your editor (in your browser only) so you can look closer.
3. **Approve** or **Reject**. Approved builds move to "Approved, waiting to merge". Within about 5 minutes (GitHub can delay scheduled runs, sometimes 15+ minutes) the Action adds them to `loadouts.json`, marks them merged and redeploys. To skip the wait: **Actions** tab → **Merge approved community builds** → **Run workflow**.

After the Action commits, run `git pull` before editing `loadouts.json` locally.

### Bots and the Archive

- **Bot detection:** someone who sends 5 or more separate submissions within 10 seconds is stopped. That burst still reaches the Admin tab, marked **⚠ flagged: rapid submissions** with a red alert at the top, and anything else they send in the next 10 minutes is dropped and counted ("37 later submissions from this sender were blocked"). Approve or reject flagged ones as usual, or press **Not a bot** to clear the flag and lift the block. Sending lots of builds at once is fine: ticking 20 changes and sending them together is one submission. The check runs in the database (`supabase/setup.sql`, "Bot detection"), so it also catches scripts that skip the website; senders are told apart by a short hash of their IP address, never the address itself.
- **Archive:** rejected submissions stay under **Rejected** for 6 hours, then move to the **Archive** section at the bottom of the Admin tab. From there, **Back to pending** or **Approve** brings one back.

- **Duplicate builds:** a submission whose items are the same as a build already on the site, or one already waiting for review, is refused with a message naming that build. Only the gear counts (the build's final phase; curio and relic order and "not relevant" tags are ignored), so a copy with a new name or new notes is still caught. An edit to a build isn't compared with that build itself. The site checks the published builds; the database checks the review queue (`supabase/setup.sql`, "Duplicate builds").

Both need the latest `supabase/setup.sql`: if you set up before they existed, run it again in the SQL Editor.

### Optional: merge straight away with a Supabase webhook

Instead of waiting for the 5-minute schedule, Supabase can poke GitHub when a row changes:

1. On GitHub make a **fine-grained personal access token** for this repo only, with **Contents: Read and write**.
2. Supabase → **Database** → **Webhooks** → **Create a new hook**: table `pending_builds`, event **Update**, type **HTTP Request**, method `POST`, URL `https://api.github.com/repos/Army-man-gif/Wukong/dispatches`.
3. Headers: `Authorization: Bearer <your token>`, `Accept: application/vnd.github+json`, `Content-Type: application/json`.
4. Body: `{"event_type": "build-approved"}`.

The schedule keeps running as a backup either way.

### Troubleshooting submissions

- **"column … does not exist"** in the Admin tab or on submit: run `supabase/setup.sql` again.
- **"null value in column …"** on submit: your old table has a required column this app doesn't fill. If it holds nothing you need, run `drop table public.pending_builds;` and then `setup.sql` again.
- **Admin tab shows an empty list but you know there are submissions**: the token is wrong. Click **Forget token** and enter it again.
- **Action fails with 401/403 from Supabase**: check the three secrets match `js/config.js` and the saved token.
