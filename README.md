# Agent Control Room

A team of AI agents that runs an Etsy shop of printable digital products, operated from a 3D control room in your browser.

- **Scout** finds products people are searching for.
- **Maker** designs the printable PDFs (A4 and US Letter) and five listing photos.
- **Lister** writes the title, 13 tags, description and price.
- **Analyst** reads your sales and tells Scout what to make more of.
- **Coordinator** passes work along and waits for your OK.

Nothing is published, priced on Etsy, or sent anywhere until you press **Approve**.

## Install

You need [Node.js](https://nodejs.org) 22.13 or newer (the LTS download is fine). Nothing is compiled during install, so no other tools are needed.

```bash
npm install
npx playwright install chromium
npm run build
```

## Start

```bash
npm start
```

Open http://127.0.0.1:4747. The app runs only on your computer.

To try it without an API key or any cost, start it with pretend agents:

```bash
npm run demo
```

## First run

1. Click **Settings**, paste your Anthropic API key (from console.anthropic.com) and press **Save key**.
2. Press **Start a run**. Watch the robots work. New listings appear under **Waiting for your OK**.
3. Click a robot (or the glowing orb) to chat with it. Standing instructions like "focus on teacher planners" are remembered for future runs.
4. **Approve** a listing, or **Send back** with a note. Sent-back listings are revised at the start of the next run.

The agents also run every day at 09:00. Change the time in Settings.

## Practice mode (the default)

Approved listings are saved to `exports/<date>-<name>/`:

- `files/`: the PDFs your customers download
- `photos/`: five listing photos (2000 × 2000)
- `listing.txt`: title, price, tags and description to paste into Etsy

Uploading one takes about two minutes in Etsy's "Add a listing" page (choose **Digital** as the type).

To let Analyst learn from sales, export **Sold Order Items** from Etsy and use **Settings → Import sales**.

## Live mode (publish straight to Etsy)

1. Request an app at https://www.etsy.com/developers/register. Set the callback URL to `http://127.0.0.1:4747/api/etsy/callback`. Approval can take a few days.
2. In **Settings → Etsy**, paste the keystring, shared secret, your shop number, and the category number for your products. Press **Save Etsy details**, then **Connect to Etsy**.
3. Turn on **Publish approved listings straight to Etsy**.

In live mode, sales are pulled from Etsy before each daily run.

> The Etsy connection was written without access to Etsy's documentation site, so check the first live publish closely. The notes at the top of `server/etsy/client.ts` and `server/etsy/oauth.ts` list what to verify.

## Spending

Every AI call is checked against a daily limit ($3 by default). When the limit is reached the run stops and the agents tell you so. Today's spend shows at the top of the screen. In Settings you can change the limit, or switch to a cheaper model (Sonnet or Haiku). Cheaper models can lower quality.

## Development

```bash
npm test
npm run typecheck
npm run dev
```

`npm run dev` runs the server on 4747 and the front end on http://127.0.0.1:5173 with live reload. The design is in `docs/design.md` and the build plan in `docs/superpowers/plans/`.
