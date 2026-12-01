import {unstable_rethrow} from "next/navigation";
import {beginMove, type PageMove} from "@/components/ui/motion/page-motion";
import type {AuthResult} from "./actions";

export async function tryAuthAction<T extends AuthResult | void>(action: () => Promise<T>, move?: PageMove): Promise<T | AuthResult> {
  const finish = move ? beginMove(move) : undefined;
  try {
    const result = await action();
    finish?.();
    return result;
  } catch (error) {
    unstable_rethrow(error);
    finish?.();
    return {error: "connectionFailed"};
  }
}
