import localFont from "next/font/local";

// Файлы лежат в проекте, чтобы запуск и сборка не зависели от Google. Откуда они — в fonts/SOURCE.txt.
// Каждый набор символов отдельным файлом: браузер берёт букву из того, где она есть. Порядок задан в globals.css.
// Запасной шрифт подгоняется по размеру латиницы: у файлов с кириллицей нужных для этого букв нет.
const displayLatin = localFont({
  src: "./fonts/geologica-latin.woff2",
  weight: "100 900",
  variable: "--font-display-latin",
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});
const displayCyrillicExt = localFont({
  src: "./fonts/geologica-cyrillic-ext.woff2",
  weight: "100 900",
  variable: "--font-display-cyrillic-ext",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" }],
});
const displayCyrillic = localFont({
  src: "./fonts/geologica-cyrillic.woff2",
  weight: "100 900",
  variable: "--font-display-cyrillic",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" }],
});
const textLatin = localFont({
  src: "./fonts/golos-text-latin.woff2",
  weight: "400 900",
  variable: "--font-text-latin",
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});
const textCyrillicExt = localFont({
  src: "./fonts/golos-text-cyrillic-ext.woff2",
  weight: "400 900",
  variable: "--font-text-cyrillic-ext",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" }],
});
const textCyrillic = localFont({
  src: "./fonts/golos-text-cyrillic.woff2",
  weight: "400 900",
  variable: "--font-text-cyrillic",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" }],
});

export const fontVariables = [displayLatin, displayCyrillicExt, displayCyrillic, textLatin, textCyrillicExt, textCyrillic]
  .map((font) => font.variable)
  .join(" ");
