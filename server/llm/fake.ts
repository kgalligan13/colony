import type { Llm, RunOpts } from './client';

/** Canned, free replies for trying the app without an API key (FAKE_LLM=1). Not used in tests or real runs. */
export function createFakeLlm(): Llm {
  let n = 0;
  const ideas = ['Teacher Lesson Planner', 'Baby Feeding Tracker', 'Weekly Workout Log', 'Plant Care Checklist', 'Monthly Budget Tracker', 'Meal Prep Planner'];
  const kinds = ['weekly_planner', 'habit_tracker', 'weekly_planner', 'checklist', 'budget_tracker', 'meal_planner'];
  const palettes = [
    { paper: '#fbf8f2', ink: '#2b2a28', primary: '#6f8f9a', accent: '#e3a86b' },
    { paper: '#f7f9f6', ink: '#253028', primary: '#6c9a7a', accent: '#f0b7a4' },
    { paper: '#f8f7fb', ink: '#29263a', primary: '#7c74b8', accent: '#f2c46d' },
  ];
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

  return {
    async run<T>(o: RunOpts<T>) {
      await wait(1500);
      const prompt = JSON.stringify(o.messages.at(-1));
      let out: any;
      const shop = (o.system ?? '').includes('Store rules:');
      if (shop && o.agent === 'lister') {
        const optionId = /gid:\/\/shopify\/ProductOption\/\d+/.exec(prompt)?.[0];
        const valueId = /gid:\/\/shopify\/ProductOptionValue\/\d+/.exec(prompt)?.[0];
        out = { title: 'Steam Grooming Brush for Cats and Dogs', descriptionHtml: '<p>A soft brush with a fine water mist that catches loose hair as you groom.</p><ul><li>USB rechargeable</li><li>Works on cats and dogs</li></ul>',
          productType: 'Pet Grooming', tags: ['steam-brush', 'cat-grooming', 'dog-grooming'], seoTitle: 'Steam Grooming Brush for Cats and Dogs | PawsEase', seoDescription: 'A misting grooming brush that catches loose hair. USB rechargeable. Free shipping.',
          optionRenames: optionId && valueId ? [{ optionId, name: 'Set', values: [{ id: valueId, name: 'Brown, 3-pack' }] }] : [] };
      } else if (shop && o.agent === 'analyst') out = { suggestions: ['The lick mat is your only seller so far; feature it in this week\'s pins.', 'Add a second photo to the dog bed. (demo data)'] };
      else if (shop && o.agent === 'scout') out = { ideas: [{ title: 'Orthopedic dog ramp', why: 'Searches rise in winter for older dogs. (demo data)', searchTerms: ['dog ramp'], targetPriceUsd: 59.99 }] };
      else if (shop && o.agent === 'marketer') {
        const gid = 'gid://shopify/Product/2';
        out = { pins: [{ title: 'A calmer evening for your older dog', description: 'Slow licking helps many dogs settle down after a busy day.', imageUrl: '', board: 'Senior dog comfort', productHandle: 'lick-mat' }],
          slideshows: [], googleTitles: [{ productGid: gid, suggested: 'PawsEase Calming Lick Mat for Dogs, Suction Base, Dishwasher Safe' }],
          ads: [{ productGid: gid, primaryText: 'An easy wind-down for anxious evenings. Free shipping.', headline: 'Calming Lick Mat' }],
          outreach: [{ message: 'Hi! I love your senior dog videos. Could I send you a lick mat to try, no strings attached?' }] };
      }
      else if (o.agent === 'scout') {
        out = { ideas: [0, 1].map(() => { const i = n++ % ideas.length; return { title: ideas[i], niche: 'printables', keywords: [ideas[i].toLowerCase(), 'printable', 'pdf'], priceLowCents: 350, priceHighCents: 900, rationale: 'Steady searches and few polished listings (fake data).' }; }) };
      } else if (o.agent === 'maker') {
        const i = ideas.findIndex(t => prompt.includes(t));
        out = { kind: kinds[Math.max(0, i)], title: ideas[Math.max(0, i)], subtitle: 'Simple, printable, undated', palette: palettes[Math.max(0, i) % 3], font: 'Nunito', pageCount: 3, labels: [] };
      } else if (o.agent === 'lister') {
        const t = ideas.find(x => prompt.includes(x)) ?? 'Printable Planner';
        out = { title: `${t} Printable, Undated PDF, A4 and US Letter, Instant Download`, tags: ['printable planner', 'undated planner', 'pdf planner', 'instant download', 'a4 planner', 'letter planner', 'minimalist planner', 'productivity', 'organizer', 'digital download', 'planner insert', 'printable pdf', 'gift for her'], description: `A calm, simple ${t.toLowerCase()} you can print at home.\n\nWhat's included: A4 and US Letter PDFs.\nThis is a digital download. Nothing will be shipped.`, priceCents: 650 };
      } else if (o.agent === 'analyst') out = { notes: 'Planners sell best. (fake data)' };
      else if (o.agent === 'hub' && o.schema) out = { target: 'lister' };
      else return { text: `(Fake ${o.agent} reply) Got it. I'm running without an API key, so this answer is canned.`, parsed: undefined };
      return { text: JSON.stringify(out), parsed: (o.schema ? o.schema.parse(out) : undefined) as T };
    },
  };
}
