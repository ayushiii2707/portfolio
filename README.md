# ayushiranjan.in

A tiny fake Mac in the browser. Plain HTML/CSS/JS with no build step.

## Edit your content
Everything personal is in **`js/data.js`**: name, socials, notes, message threads, ChatGPT answers, X posts, LinkedIn, photos and music. Replace anything in `[square brackets]`.

- Profile photo: `assets/avatar.jpg` (square). If it's missing, initials show instead.
- Photos: put images in `assets/photos/` and set `src` in `PHOTOS`.
- Note header image: set `image` on a note.
- Music: add `src: "assets/music/x.mp3"` to a song for real playback. Without it, playback is simulated.

## Live GitHub projects
The ChatGPT app, Finder's **Projects** folder and the terminal's `projects` command read your public repos and READMEs live from GitHub (`js/github.js`), so new repos show up on their own. Keep your READMEs up to date: the chat answers project questions (what it is, tech stack, results, how to run it, team…) straight from them.

- On Vercel, `api/github.js` fetches GitHub once an hour (CDN-cached) so visitors never hit GitHub's rate limit. Optionally add a `GITHUB_TOKEN` env var in Vercel for a higher limit.
- Running locally (or if the function is unavailable), the browser fetches from GitHub directly.
- `GITHUB_EXTRA` in `js/data.js`: extra words that should point at a repo (e.g. `leblanc` → the CWE repo) and repos to hide.

## Run locally
```
python3 -m http.server 5173
```
Then open http://localhost:5173

## Deploy
Upload the folder to any static host (Vercel, Netlify, Cloudflare Pages or GitHub Pages) and point `ayushiranjan.in` at it. Routes are hash-based (`/#/notes/about-me`), so no rewrite rules are needed.
