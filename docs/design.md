# Agent Control Room: design

Date: 2026-11-28 · Status: waiting for owner approval

## Why

The owner wants a team of AI agents that earns money by running an Etsy shop of digital
products, operated from a 3D "control room" they enjoy using. The agents do the repetitive
work (research, making, listing, analysis); the owner approves anything that goes public.

Success in the first two months: a steady flow of good products into the shop (target 3–5 new
listings a week), the first sales, and a clear weekly read of what sells. Expect slow early
sales; Etsy is crowded, and niche choice matters more than volume.

## Goals

- Four working agents plus a Coordinator: **Scout** (finds demand), **Maker** (makes product
  files and photos), **Lister** (writes title, tags, description, price), **Analyst** (reads
  sales, steers Scout).
- A 3D control room in the browser, in the approved **Cozy studio** look (mockup:
  https://claude.ai/artifact/SoG5uLvBCuwGiq4RUvi6KQ), showing what each agent is really doing.
- Chat with any single agent by clicking it, or with the Coordinator by clicking the orb.
  Replies come from the real agent, using real shop data.
- An approval queue: nothing is published, priced, or sent without the owner's yes.
- Runs on a schedule (daily) or when the owner presses **Start a run**.

## Non-goals (for now)

- Crypto, trading, or anything that moves money on its own.
- Physical or print-on-demand products.
- Illustrated art or AI-generated pictures as the product itself.
- Shopify storefront (later, once Etsy works).
- Voice chat (typing first).

## Anti-goals (failure even if it "works")

- The agents publish or change anything in the shop without approval.
- Spending runs away: AI costs exceed the daily cap.
- Low-quality, copycat, or trademark-infringing products that get the shop flagged.
- Breaking Etsy rules (undisclosed AI use, scraping Etsy pages instead of using the API).

## Constraints

- **Etsy access:** Etsy's Open API v3 needs an approved app, even to use your own shop. Until
  approval arrives, the system runs in **practice mode** (below).
- **Etsy disclosure:** every description says the product was designed with AI help.
- **Cost:** pay-per-use Anthropic API key, with a daily cap (default $3/day) enforced in code.
  The current spend is shown in the HUD.
- **Products:** printable PDFs (planners, trackers, checklists, worksheets) built from
  templates with code, plus mockup photos rendered the same way. Both A4 and US Letter.
- **Where it runs:** on the owner's own computer, opened at a local browser address. It can
  move to a small server later.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Own app: agent backend + 3D web front end** | Most work, but runs on its own, can drive a custom 3D UI, and keeps memory | **Chosen.** It's the only one that supports the control room |
| Agents inside Claude Code chats | Almost no setup, but only runs when started by hand, and there's no custom UI | Rejected |
| Hosted no-code agent builders | Quick, but no 3D UI, weak control over approvals and spending | Rejected |

For the 3D look the owner chose A (Cozy studio) over B (Orbital deck) and C (Sky workshop).
For talking to agents the owner chose direct chat with the clicked agent; the Coordinator
stays available.

## How it works

**Pipeline (one run):**
1. Analyst summarizes recent sales and listing performance → notes for Scout.
2. Scout picks 1–3 product ideas, with the search terms behind each and competitor price
   ranges. It uses Etsy's API for search data where available, plus web search.
3. Maker fills a product template, then renders the PDFs and 5 mockup photos.
4. Lister writes the title, 13 tags, description (with the AI disclosure line) and a price.
5. The Coordinator puts the finished draft in the **approval queue**.
6. Owner approves → in **live mode** Lister creates the Etsy listing via the API (as a draft
   first, then active). In **practice mode** it's exported to a folder, ready to upload by
   hand. Send back → Maker or Lister revises it with the owner's note.

**Practice mode vs live mode:** a single switch. Practice mode needs no Etsy credentials.
Live mode turns on once the Etsy app is approved and connected.

**Memory:** a local database of products, listings, sales, approvals, chat history and
owner instructions ("focus on planners"). Agents read relevant memory before each step.

**Chat:** clicking an agent opens its chat. Messages go to that agent, which answers with its
role, memory and tools. Instructions it receives are saved to memory and applied to future
runs. Replies also appear as a speech bubble over the robot.

**Control room:** the Cozy studio scene from the mockup, wired to live events from the
backend: agent status, screen text, packets moving between agents, approval queue, activity
log, cost today. Example data is removed.

**Safety rails, in code, not just in instructions:**
- The publish, price-change and delete tools only run on an approval record from the owner.
- The daily cost cap stops all agent calls once it's reached.
- No agent can send email or messages to customers in version 1.

## My calls (owner said "it's all up to you")

- Practice mode first; live Etsy publishing once the API is approved.
- Printable PDF products only for version 1.
- One language end to end (TypeScript): backend on Node, front end with Three.js.
- The official Anthropic TypeScript SDK (`@anthropic-ai/sdk`), with each agent step as a
  tool-use call the pipeline code controls. (The Claude Agent SDK was the first idea, but it
  is a coding agent with file and shell access the agents don't need.)
- Model: `claude-opus-5-5` at `medium` effort by default. The model and effort can be
  changed in settings; switching to Sonnet or Haiku lowers cost, but that's the owner's call.
- Local SQLite database for memory.
- Daily run at 9:00 local time, plus manual runs.
- $3/day cost cap, adjustable in the control room.

## Left to the builder

- Exact project layout, template engine and PDF rendering method (headless Chromium is
  fine).
- Which Etsy endpoints cover listing stats; if views aren't in the API, Analyst reads an
  Etsy stats CSV the owner exports.
- Wording of agent instructions, within the roles above.

## Needed from the owner before or during the build

1. Anthropic API key (entered in a settings screen, never pasted into chat).
2. Whether an Etsy shop already exists. If not, they create one; it's free to open.
3. Etsy developer app request (the builder gives step-by-step help). Practice mode works
   meanwhile.
4. A GitHub repository to save the code in. This cloud workspace is temporary.
