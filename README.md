# Scripture

A Bible reader with five public-domain translations: read by book, a daily verse, a quiz, prayers with reminders, highlights, and an overview of any verse or highlight.

## Run locally

    npm start

Then open http://localhost:10000. Without an API key the reader works fully; only the overviews and reflections are switched off.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New > Blueprint** and select the repository. Render reads `render.yaml`.
3. When asked, enter `GROQ_API_KEY`. Optionally enter `OPENROUTER_API_KEY` as a fallback if Groq fails. Keys are stored only on Render.
4. Apply. Render gives you a `https://lectio-….onrender.com` address.

Notes:
- The free plan sleeps after inactivity, so the first load can take a short while.
- Reading progress, highlights, saved quiz scores and reminder settings are stored in each visitor's own browser. They do not sync between devices.
- Overviews are limited to 60 per visitor per hour (set `OVERVIEW_LIMIT_PER_HOUR` to change it). Groq uses `llama-3.3-70b-versatile` and OpenRouter uses `meta-llama/llama-3.3-70b-instruct`; set `GROQ_MODEL` or `OPENROUTER_MODEL` to change them.
- Read-aloud uses the voices installed on the listener's device.

## Accounts and sync (optional)

Sign-up and log-in keep highlights, reading progress and settings on every device. Reading works without an account.

1. Create a free Postgres database at neon.com (the free plan keeps data; only compute suspends when idle).
2. Copy its connection string (it ends in `?sslmode=require`).
3. In Render, open the `lectio` service, go to Environment, and set `DATABASE_URL` to that string.
4. Redeploy. The server creates its tables on first start.

Without `DATABASE_URL` the app still works, and Settings says accounts are not set up.
