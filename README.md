# Minesweeper Online RPG

## Run it on your computer
Install Node.js 20 or newer, then in this folder:

    npm install
    npm start

Open http://localhost:3000. Open a second private window to duel yourself.
Saves go to `data.json`.

## Put it online for free (Render + Upstash)
1. **GitHub**: create a repository and upload `server.js`, `index.html`, `package.json` and this file.
   Keeping your code here means no host can hold it hostage again.
2. **Upstash** (upstash.com): create a free Redis database. On its page, copy
   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. **Render** (render.com): New > Web Service > pick your repository.
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
   - Region: pick the one closest to your players (Frankfurt for Europe)
   - Environment variables: add the two Upstash values.
4. Open the `onrender.com` address Render gives you. The log should say `Upstash storage`.

**Do not skip step 2.** Without it, every account is erased whenever the free server sleeps or redeploys.
Keep the token secret; never put it in GitHub.

## Free plan limits (checked December 2026, they can change)
- Render sleeps after 15 minutes without traffic and takes about a minute to wake.
- Render gives 750 instance hours and 5 GB of bandwidth a month.
- Upstash gives 256 MB and 500,000 commands a month.

## Upkeep
- Back up now and then: in the Upstash data browser, export or copy `ms:users` and `ms:clubs`.
- Seasons change on 1 March, June, September and December (UTC), with no action from you.
- Themes, gear, quests, achievements, prices and ranks are plain lists near the top of `server.js`.
- There is no password reset and no chat moderation yet.
