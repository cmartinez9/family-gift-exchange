"use client";

import {useTranslations} from "next-intl";
import {useTransition} from "react";
import {TextButton} from "@/components/ui/button";
import {haptic} from "@/components/ui/motion/haptic";
import {toast} from "@/components/ui/toast";
import {runQuestionAction} from "../../lists/questions/client-action";
import {takeBackQuestion} from "./actions";

/** Takes back an unanswered question you asked; it leaves the board for everyone. */
export function TakeBack({questionId, label, name}: {questionId: string; label: string; name: string}) {
  const t = useTranslations("questions");
  const errors = useTranslations("questions.errors");
  const [pending, start] = useTransition();
  return (
    <TextButton className="self-start text-snow-white" disabled={pending} aria-label={name} onClick={() => start(async () => {
      const result = await runQuestionAction(() => takeBackQuestion(questionId));
      if ("error" in result) {
        toast(errors(result.error));
        return;
      }
      haptic("success");
      toast(t("tookBack"));
    })}>{label}</TextButton>
  );
}
