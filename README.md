# Agent Control Room

A team of AI agents that runs an Etsy shop of printable digital products and helps run a Shopify dropshipping store, operated from a 3D control room in your browser.

- **Scout** finds products people are searching for.
- **Maker** designs the printable PDFs (A4 and US Letter) and five listing photos.
- **Lister** writes the title, 13 tags, description and price.
- **Analyst** reads your sales and tells Scout what to make more of.
- **Marketer** prepares your weekly posts and ads for the Shopify store (you post them yourself).
- **Support** drafts replies to customer messages you paste in.
- **Coordinator** passes work along and waits for your OK.

Nothing is published on Etsy or changed in Shopify until you press **Approve**. The one exception is Shopify prices, which agents may set within your limits (see Shopify mode).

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

## Shopify mode

The agents also look after your Shopify store (built for a CJ Dropshipping store, where the CJ cost already includes shipping). Tell the agents what the store sells in **Settings → Shopify → What the store sells**; change it whenever the store changes direction.

**Connect it once.** In Shopify admin open Settings → Apps → Develop apps, which opens the Dev Dashboard, and create an app called "Agent Control Room". On its Versions page add the scopes `read_products`, `write_products`, `read_orders`, `read_inventory`, `read_online_store_pages`, `read_legal_policies`, `read_shipping` and press Release. Press Install app and install it on your store. Then copy the Client ID and Client secret from the app's Settings page into **Settings → Shopify**, press **Save**, then **Test connection**. They stay in `data/secrets.json` on your computer and are never shown again; the app gets a fresh 24-hour Shopify token from them automatically.

**What happens on its own:**

- **New products get tidied.** On every run, products you imported after connecting are checked. Lister writes a clean title, description, tags, search title and option names, and you approve or send back each one under **Waiting for your OK**. On approval, a price below 2.3 × the CJ cost is raised to that (rounded up to .99); a price already above it is kept. Press **Tidy my current products** in Settings to have products you listed before connecting reviewed the same way.
- **Every Monday:** Analyst writes a sales report, prices are adjusted, Scout suggests new products with CJ search links, and Marketer prepares a pack of Pinterest pins, photo slideshows for TikTok and Instagram, Google Shopping titles, ad text and messages to pet creators. Open the **Marketing** and **Reports** tabs to see them. A text copy of each pack is saved in the `marketing` folder.

**Pricing limits.** Agents never price below 1.8 × cost, never change a price by more than 25% in a week, and never go above your price ceiling ($120 by default). A product that can't be sold profitably under the ceiling becomes a "Hide this product?" card instead (press **Keep it for sale** to say no). Every change is listed in **Reports** with an **Undo** button; Undo works on the latest change for an item, as long as nobody changed that price in Shopify since. Turn off **Let agents set prices** in Settings to have every price change wait for your OK instead.

**Talking to them.** Use the Etsy / Shopify switch above the chat to choose which store you're talking about. Marketer and Support always talk about Shopify. To answer a customer, click Support, paste their message, and copy the reply. Support can look up an order's shipping status and your refund and shipping policies. It never sees your address or customers' payment details.

**Buttons in Settings:** **Check Shopify now** looks for new products right away. **Run weekly now** makes the Monday report, prices, ideas and marketing pack immediately.

Agents never claim health benefits, invent reviews, or add fake urgency or discounts in anything they write.

## Turning Etsy off

If you're only using Shopify for now, leave **Settings → Etsy → Make Etsy printables in the daily run** off (it is off by default). The daily run then does only Shopify work, so no AI budget goes on printables. You can still chat with every agent.

## Spending

Every AI call is checked against a daily limit ($5 by default). When the limit is reached the run stops and the agents tell you so. Today's spend shows at the top of the screen. In Settings you can change the limit, or switch to a cheaper model (Sonnet or Haiku). Cheaper models can lower quality.

## Development

```bash
npm test
npm run typecheck
npm run dev
```

`npm run dev` runs the server on 4747 and the front end on http://127.0.0.1:5173 with live reload. The design is in `docs/design.md` and the build plan in `docs/superpowers/plans/`.
