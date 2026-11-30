"use server";

import {getLocale, getTranslations} from "next-intl/server";
import {revalidatePath} from "next/cache";
import QRCode from "qrcode";
import {requireViewer} from "@/server/auth";
import {issueKey, markKeySent, type KeyKind} from "@/server/auth/access";
import {addMembers, changeCoOrganizer, removeMember, saveHousehold, saveMember} from "@/server/auth/families";
import {authenticatorSecret} from "@/server/auth/pin";
import {appOrigin} from "@/server/auth/request";
import {uuidPattern} from "@/server/auth/session";
import {withFamily} from "@/server/db/client";
import {DrawError, setKeepApart} from "@/server/draw";
import type {AuthResult} from "../sign-in/actions";

function field(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value.trim() : "";
}

async function refreshFamily(error: string | null): Promise<AuthResult> {
  if (error) return {error};
  revalidatePath(`/${await getLocale()}/family`);
  return {success: "saved"};
}

export async function updateMember(id: string | null, _: AuthResult, data: FormData): Promise<AuthResult> {
  const viewer = await requireViewer();
  const name = field(data, "name");
  const language = field(data, "language");
  const helperId = field(data, "helper") || null;
  const householdId = field(data, "household") || null;
  if (!name || name.length > 60) return {error: "invalidName"};
  if ((language !== "en" && language !== "es") || [id, helperId, householdId].some((value) => value !== null && !uuidPattern.test(value))) {
    return {error: "unavailable"};
  }
  const error = await withFamily(viewer.familyId, (tx) => saveMember(tx, viewer, id, {name, language, helperId, householdId}));
  return refreshFamily(error);
}

export async function deleteMember(id: string): Promise<AuthResult> {
  if (!uuidPattern.test(id)) return {error: "unavailable"};
  const viewer = await requireViewer();
  return refreshFamily(await withFamily(viewer.familyId, (tx) => removeMember(tx, viewer, id, new Date())));
}

export async function updateHousehold(id: string | null, remove: boolean, _: AuthResult, data: FormData): Promise<AuthResult> {
  if (id !== null && !uuidPattern.test(id)) return {error: "unavailable"};
  const name = field(data, "name");
  if (!remove && (!name || name.length > 60)) return {error: "invalidName"};
  const viewer = await requireViewer();
  return refreshFamily(await withFamily(viewer.familyId, (tx) => saveHousehold(tx, viewer, id, remove ? null : name)));
}

export async function updatePair(exchangeId: string, pair: [string, string] | null, _: AuthResult, data: FormData): Promise<AuthResult> {
  const [first, second] = pair ?? [field(data, "first"), field(data, "second")];
  if (!uuidPattern.test(exchangeId) || !uuidPattern.test(first) || !uuidPattern.test(second)) return {error: "unavailable"};
  const viewer = await requireViewer();
  try {
    await setKeepApart(viewer, exchangeId, first, second, pair ? null : "custom");
  } catch (error) {
    const code = error instanceof DrawError ? error.code : "unavailable";
    return {error: code === "drawLocked" || code === "closed" ? "drawStarted"
      : code === "invalidKeepApart" ? "differentPeople" : code === "forbidden" ? "forbidden" : "unavailable"};
  }
  revalidatePath(`/${await getLocale()}/exchanges`, "layout");
  return refreshFamily(null);
}

export async function updateCoOrganizer(_: AuthResult, data: FormData): Promise<AuthResult> {
  const id = field(data, "coOrganizer") || null;
  if (id && !uuidPattern.test(id)) return {error: "unavailable"};
  const viewer = await requireViewer();
  return refreshFamily(await withFamily(viewer.familyId, (tx) => changeCoOrganizer(tx, viewer, id)));
}

export type Prepared = AuthResult & {
  key?: {
    id: string; kind: KeyKind; url: string; familyAddress: string; code: string; message: string; qr?: string; expiresAt: string;
    /** The same unused key as before, shown again without telling its owner anything new. */
    reused: boolean;
  };
};

export async function prepareKey(personId: string, kind: KeyKind, replace = false, refresh = true): Promise<Prepared> {
  if (!uuidPattern.test(personId) || !["share", "qr", "print", "reset"].includes(kind) || typeof replace !== "boolean"
    || typeof refresh !== "boolean") {
    return {error: "unavailable"};
  }
  const viewer = await requireViewer();
  const origin = appOrigin();
  const result = await withFamily(viewer.familyId, (tx) => issueKey(tx, viewer, personId, kind, authenticatorSecret(), new Date(), replace));
  if ("error" in result && result.error) return {error: result.error};
  const url = new URL(`/${result.language}/key/${viewer.familyId}~${result.token}`, origin).href;
  const familyAddress = new URL(`/${result.language}/sign-in?family=${viewer.familyId}`, origin).href;
  const t = await getTranslations({locale: result.language, namespace: "auth"});
  const message = t(kind === "reset" ? "resetMessage" : "keyMessage", {name: result.name, url});
  if (refresh && (kind === "qr" || kind === "print")) revalidatePath(`/${await getLocale()}/family/keys`);
  return {key: {
    id: result.id, kind, reused: result.reused, url, familyAddress, code: result.code, message, expiresAt: result.expiresAt.toISOString(),
    qr: kind === "qr" || kind === "print" ? await QRCode.toDataURL(url, {width: 320, margin: 4}) : undefined,
  }};
}

export async function sentKey(keyId: string): Promise<AuthResult> {
  if (!uuidPattern.test(keyId)) return {error: "unavailable"};
  const viewer = await requireViewer();
  const ok = await withFamily(viewer.familyId, (tx) => markKeySent(tx, viewer, keyId, new Date()));
  if (!ok) return {error: "unavailable"};
  const locale = await getLocale();
  revalidatePath(`/${locale}/family`);
  revalidatePath(`/${locale}/family/keys`);
  return {success: "sent"};
}

/** Who's in: one name, or a pasted list (one per line or separated by commas). */
export async function addNames(_: AuthResult, data: FormData): Promise<AuthResult & {added?: number}> {
  const names = field(data, "names").split(/[\n,;]+/).map((name) => name.trim()).filter(Boolean);
  if (!names.length || names.length > 30 || names.some((name) => name.length > 60)) return {error: "invalidName"};
  const viewer = await requireViewer();
  const language = await getLocale() === "es" ? "es" : "en";
  const error = await withFamily(viewer.familyId, (tx) => addMembers(tx, viewer, names, language));
  if (error) return {error};
  revalidatePath(`/${await getLocale()}/exchanges`, "layout");
  revalidatePath(`/${await getLocale()}/family`);
  return {success: "saved", added: names.length};
}
