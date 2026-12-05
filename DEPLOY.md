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

Loadouts are saved in your browser's local storage, per address. The live site, `localhost:8642` (from `start.bat`) and opening `index.html` directly each have their own separate saves. To move loadouts between them, use **Export** in one and **Import** in the other.

## Updating the item list

New items on the wiki? Run this from the repo folder, then commit and push:

```powershell
python tools/fetch_wiki.py
```
