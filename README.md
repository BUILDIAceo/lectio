# Lectio

A King James Bible reader: read by book, a daily verse, a quiz, prayers with reminders, highlights, and a Claude overview of any verse or highlight.

## Run locally

    npm start

Then open http://localhost:10000. Without an API key the reader works fully; only the Claude overview and reflections are switched off.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, choose **New > Blueprint** and select the repository. Render reads `render.yaml`.
3. When asked, enter `ANTHROPIC_API_KEY` (from console.anthropic.com). It is stored only on Render.
4. Apply. Render gives you a `https://lectio-….onrender.com` address.

Notes:
- The free plan sleeps after inactivity, so the first load can take a short while.
- Reading progress, highlights, saved quiz scores and reminder settings are stored in each visitor's own browser. They do not sync between devices.
- Overviews are limited to 60 per visitor per hour (set `OVERVIEW_LIMIT_PER_HOUR` to change it). The model defaults to `claude-haiku-5-5` (set `OVERVIEW_MODEL` to change it).
- Read-aloud uses the voices installed on the listener's device.
