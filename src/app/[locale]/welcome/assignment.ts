import "server-only";
import type {Viewer} from "@/server/auth";
import {DrawError, memberDrawStatus, myPerson} from "@/server/draw";
import {InvalidSeal} from "@/server/draw/store";
import {getListExchangeCard} from "@/server/lists";

export async function welcomeAssignment(viewer: Viewer) {
  const unavailable = {status: "unavailable" as const, assignment: null};
  const exchange = await getListExchangeCard(viewer);
  if (!exchange) return unavailable;
  try {
    const state = await memberDrawStatus(viewer, exchange.id);
    if (state.status !== "ready") return {status: state.status, assignment: null};
    const assignment = await myPerson(viewer, exchange.id);
    return assignment
      ? {status: "ready" as const, assignment: {...assignment, exchangeId: exchange.id, budgetAmount: exchange.budgetAmount}}
      : unavailable;
  } catch (error) {
    if (error instanceof InvalidSeal || (error instanceof DrawError &&
      (error.code === "notFound" || error.code === "repairImpossible" || error.code === "checkTimedOut"))) return unavailable;
    throw error;
  }
}
