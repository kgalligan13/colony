# Shopify mode + Marketing and Support agents: design

Date: 2026-11-28 · Status: waiting for owner approval
Builds on: `docs/design.md` (the Agent Control Room, Etsy printables), already shipped in this repo.

## Why

The owner now runs two businesses: the Etsy printables shop (already run by the agents) and a new
Shopify dropshipping store, **PawsEase** (`w7x0g3-pg.myshopify.com`): comfort products for senior
and anxious dogs, supplied and shipped by CJdropshipping. Today the Shopify store is run by hand
(by the owner, or by Claude in chat). The owner wants the same agent team, in the same 3D control
room, to help run the Shopify store too, and wants a new Marketing agent, because getting visitors
is now the main job. The owner can't make product videos.

Success: every product the owner lists from CJ is cleaned up within a day (one approval click);
every Monday the owner gets a sales report, product ideas and a ready-to-post marketing pack;
customer replies take a minute instead of ten.

## Goals

1. **Shopify connection**: the app reads and (only after approval) updates the PawsEase store.
2. **Lister: product cleanup**. Finds products the owner listed from CJ that haven't been cleaned
   yet and proposes a full cleanup: title, description, per-variant prices, option names and order,
   product type, tags (which also put it in collections), SEO title and description. The owner
   approves or sends back with a note, as with Etsy drafts.
3. **Analyst: weekly Shopify report**. Orders, revenue, estimated profit, best and worst sellers,
   suggestions. Also feeds Scout and the Marketer.
4. **Scout: weekly Shopify product ideas**. 3–5 ideas for the dog-comfort niche with a reason, search
   terms, a target price and a CJ search link. Ideas only; the owner lists them from CJ by hand.
5. **Support agent (new desk)**. The owner pastes a customer message into its chat; it drafts a reply
   using the store's policies and, if an order number is given, that order's status. The owner copies
   and sends it. Support never sends anything.
6. **Marketer agent (new desk)**. Every Monday it prepares a content pack for the owner to post by hand:
   - Pinterest pins (pin title, description, which product photo, board name, link)
   - TikTok and Instagram photo-slideshow posts (5 slide texts, caption, hashtags, which photos)
   - Google Shopping title suggestions for each product
   - short ad texts (3 variants per featured product) for Meta/Google ads
   - creator outreach messages offering a free product for an honest video
   The owner can also chat with the Marketer ("make 3 pins for the snuffle mat").
7. **One control room**: two new desks (Marketer, Support) in the cozy studio; approval cards and the
   activity log say which store each item is for (Etsy or Shopify).

## Non-goals (this version)

- Posting to social networks automatically, or buying ads.
- Reading Gmail or sending email (Support works from pasted messages).
- Talking to CJ (listing from CJ stays manual; there is no CJ API work).
- Creating products from scratch, deleting products or variants, refunds, editing orders or customers,
  theme changes.
- Video generation of any kind.

## Anti-goals (failure even if it "works")

- Anything changes in the Shopify store without the owner's approval click.
- Marketing that misleads: invented reviews or testimonials, fake "my dog" stories presented as real,
  health or medical claims ("relieves arthritis", "cures anxiety"), fake scarcity or fake discounts.
- A price set below a safe margin, or changed without approval.
- Spending runs past the daily cap.
- Customer details stored or logged beyond what a reply needs.

## Constraints

- Same app, same stack (TypeScript, Node 22.13+, built-in `node:sqlite`, Fastify, Three.js, Vite,
  Vitest, the Anthropic TypeScript SDK with the current `llm/client.ts` wrapper). Must keep installing
  on Windows with no compiler.
- **Shopify access** uses an Admin API access token from a custom app the owner creates once in Shopify
  admin, with these scopes: `read_products`, `write_products`, `read_orders`, `read_inventory`.
  The token is pasted in Settings, stored in `data/secrets.json` like the other keys, never sent to the
  browser. GraphQL Admin API, the API version pinned in one constant.
- Every Shopify write goes through the approval path (`approvals.ts`), never through an agent tool.
- One shared daily cost cap (default stays $3; the settings screen notes that Mondays use more).
- Same honesty rules as Etsy, plus the marketing rules under Anti-goals, in every prompt and enforced in
  code where checkable (for example, a banned-phrase check on generated copy).

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Extend the existing app** | Biggest build; one room, one queue, one cap | **Chosen by owner** |
| B. A second, separate Shopify app | Simpler code, but two apps, queues and caps | Rejected |
| C. Scheduled Claude chats using the Shopify connector | Almost nothing to build; no room, no approval buttons | Rejected |

Within A, Support starts from **pasted messages**; a Gmail connection is a later add-on.
Marketing **prepares posts only**; auto-posting is a later add-on.

## How it works

### Store connection and settings

Settings gets a **Shopify** section: store address (prefilled `w7x0g3-pg.myshopify.com`), access token
(write-only field), a "Test connection" button showing the shop name, a target price multiplier
(default **2.3×**, minimum allowed **1.8×**), and a "free shipping threshold" note used in copy ($50).
Store name for copy comes from Shopify (`shop.name`, currently "PawsEase").

### Product cleanup (Lister)

- **Which products:** active or draft products that don't have the tag `pawsease-cleaned`. The tag is
  added when a cleanup is approved, so each product is proposed once (and again only if sent back).
- **When:** as part of the daily run (after the Etsy pipeline), plus a "Check Shopify now" button.
- **The proposal** (one approval card per product) shows before → after for: title, description, each
  variant's price, option names and value names, product type, tags, SEO title/description.
- **Pricing rule (code, not the model):** price = variant unit cost × multiplier, rounded up to the next
  `.99`. If cost is missing, the agent proposes no price change and says so. Any variant whose current
  price is under 1.8× cost is flagged on the card. If the product can't reach 1.8× at a sensible price,
  the card proposes **setting it to draft** instead (as was done for the $111 ramp).
- **Too many variants:** the card notes it (for example "54 variants; consider fewer sizes and colors")
  but never deletes variants in this version.
- **Collections:** chosen through tags (`senior-comfort`, `calm-cozy`), which the existing PawsEase
  collections already use. The agent may propose other tags but only from a list the owner can edit in
  Settings.
- **Approve:** the app applies everything in one go through the Admin API and adds `pawsease-cleaned`.
  If any part fails, nothing is marked cleaned and the card stays in the queue with the error.
- **Send back:** the note goes back to Lister, which proposes again on the next run.

### Weekly Monday jobs

Run at the daily run time on Mondays (or with a "Run weekly now" button):
1. **Analyst** reads the last 7 and 28 days of orders and the products, and writes a report card:
   orders, revenue, estimated profit (price minus unit cost minus an editable fee estimate, default
   3% + $0.30 per order), best/worst sellers, products with no sales in 28 days, and 3 suggestions.
   With no orders yet, it says so plainly and skips the model call.
2. **Scout** proposes 3–5 product ideas (uses web search), each with a CJ search link
   (`https://www.cjdropshipping.com/search/<terms>.html`), skipping products the store already has.
3. **Marketer** builds the weekly content pack from the current products, the report and the store's
   photos (product image URLs from Shopify; it never invents image links).

### Content pack (Marketer)

Shown as cards in a **Marketing** tab of the side panel (not in the approval queue, since nothing is
published). Each item has **Copy** buttons per field and a **Mark as posted** button. The pack is also
saved to `marketing/<date>/` as plain-text files, one per item, so it can be opened outside the app.
Default weekly amounts: 10 Pinterest pins, 4 slideshow posts, Google titles for every product,
3 ad texts for each of the 2 featured products, 3 creator outreach messages.

### Support

The Support desk's chat is the only interface: paste a message, get a draft. The agent knows the store's
published pages (shipping, returns, FAQ), the shipping rate, and can look up an order by number
(`read_orders`) for status and tracking. Replies are short, kind, never promise anything the policies
don't say, and end with the store name. Pasted messages are kept only in that agent's chat history,
the same as other chats. Order lookups show order status and tracking only, never addresses or payment.

### Control room

- Two new desks with robots in the same style: **Marketer** (a megaphone prop, coral) and **Support**
  (a headset prop, teal). They join the pipeline paths in the studio.
- Approval cards get a small **Etsy** / **Shopify** label; Shopify cards show photo 1 and before → after.
- The side panel gets tabs: **Waiting for your OK** · **Marketing** · **Reports**.

## Owner's decisions so far

- Extend the existing app (approach A).
- Marketing prepares posts; the owner posts them.
- Focus marketing on Pinterest, photo slideshows, Google Shopping titles, ad text and creator outreach.
- Support drafts from pasted messages for now.

## Builder's calls (decided by me; owner can change)

- Target multiplier 2.3×, floor 1.8×, `.99` rounding.
- Weekly jobs on Mondays at the daily run time.
- Content pack sizes as above.
- Tag-based collections and the `pawsease-cleaned` marker tag.
- Fee estimate 3% + $0.30 per order.

## Left to the builder

- GraphQL queries and mutations (verify against the current Admin API schema; the store's API rejects
  deprecated fields such as `collectionUpdate(input:)`, so use the current forms).
- How the custom-app token is obtained (Shopify's admin flow changes; write the Settings help text from
  current Shopify docs).
- Robot prop modelling and panel layout details within the existing style.
- Prompt wording within the roles and rules above.
