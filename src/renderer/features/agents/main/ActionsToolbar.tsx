import type { ReactElement } from 'react';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import type { CodexSpeed } from '../../../../shared/types/execution';
import { PromptInputActions } from '../../../components/ui/prompt-input';
import type { ModelVariant } from '../../../lib/ai-providers/chat-options';
import { AgentSendButton } from '../components/agent-send-button';
import { StagedAutoModeToggle } from '../components/auto-mode-toggle';
import { ComposerAttachButton } from '../components/ComposerAttachButton';
import { DictationButton } from '../components/DictationButton';
import { DictationLine } from '../components/DictationLine';
import { ModeSelector } from '../components/mode-selector';
import { type ModelItem, ModelSelector } from '../components/model-selector';
import { COMPOSER_ACTION_ROW_CLASS } from './chat-composer-shell-classes';

type Props = {
  /** Names this form's text box for dictation. */
  composer: string;
  /** Codex Fast staged by this New Chat form for the chat it creates. */
  codexSpeedRef: { current: CodexSpeed };
  // Mode selector props
  chatMode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
  modeDropdownOpen: boolean;
  onModeDropdownOpenChange: (open: boolean) => void;
  modeTooltip: {
    visible: boolean;
    position: { top: number; left: number };
    mode: ChatMode;
  } | null;
  onModeTooltipChange: (
    tooltip: {
      visible: boolean;
      position: { top: number; left: number };
      mode: ChatMode;
    } | null,
  ) => void;
  tooltipTimeoutRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  hasShownTooltipRef: React.MutableRefObject<boolean>;

  autoMode: React.ComponentProps<typeof StagedAutoModeToggle>;

  // Model selector props
  selectedModel: ModelItem;
  availableModels: ModelItem[];
  onModelChange: (model: ModelItem) => void;
  /** Selects the model list / grouping: Claude (default), Codex, or an agent's flat list. */
  modelVariant?: ModelVariant;
  /** A line under the model list, such as how to load an agent's models. */
  modelHint?: string;
  isModelDropdownOpen: boolean;
  onModelDropdownOpenChange: (open: boolean) => void;
  onOpenModelSettings?: () => void;

  // Attachment props
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onAttachClick: () => void;
  onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;

  /** Modes this chat can't use (Debug without a project, or ones the agent lacks). */
  hiddenModes?: readonly ChatMode[];

  // Send button props
  hasContent: boolean;
  isUploading: boolean;
  isSubmitting: boolean;
  onSend: () => void;
};

/** What dictation is doing, over a toolbar with mode, model, attach, dictate and send. */
export function ActionsToolbar({
  composer,
  codexSpeedRef,
  chatMode,
  onModeChange,
  modeDropdownOpen,
  onModeDropdownOpenChange,
  modeTooltip,
  onModeTooltipChange,
  tooltipTimeoutRef,
  hasShownTooltipRef,
  autoMode,
  selectedModel,
  availableModels,
  onModelChange,
  modelVariant = 'claude',
  isModelDropdownOpen,
  onModelDropdownOpenChange,
  onOpenModelSettings,
  modelHint,
  fileInputRef,
  onAttachClick,
  onFileInputChange,
  hiddenModes,
  hasContent,
  isUploading,
  isSubmitting,
  onSend,
}: Props): ReactElement {
  return (
    <>
      <DictationLine composer={composer} />
      <PromptInputActions
        className="mt-0.5 w-full gap-2 border-t border-border/35 pt-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={COMPOSER_ACTION_ROW_CLASS}>
          <ModeSelector
            chatMode={chatMode}
            onModeChange={onModeChange}
            modeDropdownOpen={modeDropdownOpen}
            onDropdownOpenChange={onModeDropdownOpenChange}
            modeTooltip={modeTooltip}
            onTooltipChange={onModeTooltipChange}
            tooltipTimeoutRef={tooltipTimeoutRef}
            hasShownTooltipRef={hasShownTooltipRef}
            hiddenModes={hiddenModes}
          />

          <StagedAutoModeToggle {...autoMode} />

          <ModelSelector
            selectedModel={selectedModel}
            availableModels={availableModels}
            onModelChange={onModelChange}
            modelVariant={modelVariant}
            isOpen={isModelDropdownOpen}
            onOpenChange={onModelDropdownOpenChange}
            onOpenModelSettings={onOpenModelSettings}
            newChatSpeedRef={codexSpeedRef}
            hint={modelHint}
          />
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <input type="file" ref={fileInputRef} hidden multiple onChange={onFileInputChange} />
          <ComposerAttachButton label="Attach files" onClick={onAttachClick} />
          <DictationButton composer={composer} />
          <div className="ml-1">
            <AgentSendButton
              isStreaming={false}
              isSubmitting={isSubmitting}
              disabled={Boolean(!hasContent || isUploading)}
              onClick={onSend}
              chatMode={chatMode}
              hasContent={hasContent}
            />
          </div>
        </div>
      </PromptInputActions>
    </>
  );
}
