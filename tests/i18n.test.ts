import { expect, test } from "vitest";
import { MESSAGES } from "@/i18n/config";

type Tree = { [key: string]: string | Tree };

const flatten = (tree: Tree, prefix = ""): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [[prefix + key, value] as [string, string]] : flatten(value, `${prefix}${key}.`),
  );
const variables = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

test("русский и узбекский содержат одни и те же тексты и переменные", () => {
  const ru = flatten(MESSAGES.ru);
  const uz = new Map(flatten(MESSAGES["uz-Cyrl"]));
  expect([...uz.keys()].sort()).toEqual(ru.map(([key]) => key).sort());
  for (const [key, text] of ru) {
    expect(uz.get(key), key).toBeTruthy();
    expect(variables(uz.get(key) ?? ""), key).toEqual(variables(text));
  }
});
