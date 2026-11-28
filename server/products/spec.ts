import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb color');

export const PRODUCT_KINDS = ['weekly_planner', 'habit_tracker', 'checklist', 'budget_tracker', 'meal_planner'] as const;
export const FONTS = ['Inter', 'Lora', 'Nunito', 'Playfair Display', 'Work Sans'] as const;

export const ProductSpec = z.object({
  kind: z.enum(PRODUCT_KINDS),
  title: z.string().min(3).max(60),
  subtitle: z.string().max(80),
  palette: z.object({ paper: hex, ink: hex, primary: hex, accent: hex }),
  font: z.enum(FONTS),
  pageCount: z.number().int().min(1).max(30),
  labels: z.array(z.string().max(40)).max(20).describe('Section, habit, category or checklist labels the template fills in'),
});
export type ProductSpec = z.infer<typeof ProductSpec>;

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'product';
