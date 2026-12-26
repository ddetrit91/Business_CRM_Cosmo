import { readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { GUIDE_PAGES, guideFor } from "@/components/guide/pages";
import { MESSAGES } from "@/i18n/config";

const ROOT = "src/app/(crm)";
const routes = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
  .map((file) => `/${file.replace(/\/?page\.tsx$/, "").replace(/\[\w+\]/g, "0b9f")}`);

test("подсказка есть у каждой страницы, и ни одна не осталась без страницы", () => {
  expect(routes.length).toBeGreaterThan(20);
  for (const route of routes) expect(guideFor(route), route).toBeDefined();
  expect(new Set(routes.map(guideFor))).toEqual(new Set(Object.keys(GUIDE_PAGES)));
});

test("у каждого шага есть текст, и нет текстов без шага", () => {
  for (const messages of Object.values(MESSAGES)) {
    const pages: Record<string, Record<string, string>> = messages.guide.pages;
    expect(Object.keys(pages).sort()).toEqual(Object.keys(GUIDE_PAGES).sort());
    for (const [name, { steps }] of Object.entries(GUIDE_PAGES)) {
      expect(Object.keys(pages[name] ?? {}).sort(), name).toEqual(["title", "about", ...steps.map((step) => step.id)].sort());
    }
  }
});
