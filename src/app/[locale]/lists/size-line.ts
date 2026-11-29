import {getTranslations} from "next-intl/server";
import {sizeLabel} from "./tabs";

const lineKinds = ["tops", "bottoms", "waist", "length", "shoes"] as const;

/**
 * "Tops M · Bottoms L · Shoes 9": the one-line sizes summary on My list's and You's "My sizes" rows.
 * Every main size someone gave shows, bottoms by chip or by waist and inseam; null when none yet.
 */
export async function sizeLine(noClothes: boolean, sizes: Readonly<Record<string, string | undefined>>) {
  const t = await getTranslations("lists");
  if (noClothes) return t("noClothes");
  const parts = lineKinds.flatMap((kind) => {
    const value = sizes[kind];
    return value ? [t(`sizeLine.${kind}`, {size: sizeLabel(value)})] : [];
  });
  return parts.length ? parts.join(" · ") : null;
}
