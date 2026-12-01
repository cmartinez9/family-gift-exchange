import localFont from "next/font/local";

/**
 * Familjen Grotesk, self-hosted: the variable font (weights 400 to 700) for the Latin subset, which covers
 * English and Spanish. Licensed under the SIL Open Font License 1.1; see ./fonts/OFL.txt.
 */
export const familjen = localFont({
  src: "./fonts/familjen-grotesk-latin.woff2",
  weight: "400 700",
  style: "normal",
  display: "swap",
  variable: "--font-familjen",
  fallback: ["system-ui", "sans-serif"],
});
