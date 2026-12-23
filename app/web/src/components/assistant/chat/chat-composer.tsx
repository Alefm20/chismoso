"use client";

import { ASSISTANT_MESSAGE_MAX_CHARS } from "@/lib/api/assistant-types";
import { cn } from "@/lib/utils";
import { useAssistant } from "../state/assistant-provider";
import { useComposer } from "../state/composer-context";
import { useActiveScope, useSubmitMessage } from "../state/hooks";
import { AttachmentChips } from "../ui/attachments";
import { ChatInput } from "../ui/chat-input";
import { ModelPicker } from "../ui/model-picker";
import { SlashMenu, useSlashMenu } from "../ui/slash-menu";
import { chipText, SubagentsChipView, summarize } from "../ui/subagents-chip";
import { useOptionalPlanActivity } from "../state/plan-activity-provider";

/** `bare`: sin la franja de fondo (la página pone su propio marco). */
export function ChatComposer({ bare = false, className }: { bare?: boolean; className?: string }) {
  const a = useAssistant();
  const composer = useComposer();
  const submit = useSubmitMessage();
  // La conversación abierta conserva su ámbito: sus skills, no las de la pantalla.
  const slash = useSlashMenu(composer.draft, useActiveScope()?.skills ?? [], composer.fill);
  const hasFiles = composer.files.length > 0 || composer.rejected;

  return (
    <div className={cn(!bare && "px-3 pb-3", className)}>
      <ChatInput
        value={composer.draft}
        inputRef={composer.inputRef}
        maxLength={ASSISTANT_MESSAGE_MAX_CHARS}
        disabled={a.enabled === false}
        running={a.running}
        onChange={composer.setDraft}
        onSubmit={submit}
        onStop={() => void a.stop()}
        onPickFiles={composer.addFiles}
        onKeyDown={slash.onKeyDown}
        above={
          <>
            <SlashMenu menu={slash} known={a.scopes.length > 0} />
            {hasFiles && (
              <div className="space-y-1 px-3 pt-3">
                <AttachmentChips names={composer.files.map((f) => f.name)} onRemove={composer.removeFile} />
                {composer.rejected && (
                  <p role="alert" className="text-xs text-destructive">{composer.rejected}</p>
                )}
              </div>
            )}
          </>
        }
        toolbar={
          <>
            <ModelPicker models={a.models} value={a.model ?? a.defaultModel ?? ""} disabled={a.running} onChange={a.setModel} />
            <SubagentsChip />
          </>
        }
      />
    </div>
  );
}

// Subagentes en marcha, junto al modelo: el clic abre el grafo del plan.
function SubagentsChip() {
  const ctx = useOptionalPlanActivity();
  if (!ctx) return null;
  const summary = summarize(ctx.activity);
  return (
    <>
      {/* Región viva siempre montada (fuera del botón): anuncia altas y cambios. */}
      <span className="sr-only" aria-live="polite">
        {summary.planIds.length ? `Subagentes: ${chipText(summary)}` : ""}
      </span>
      <SubagentsChipView activity={ctx.activity} onOpenPlan={ctx.openPlan} />
    </>
  );
}
