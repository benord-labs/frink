import type React from 'react';
import { createContext, useContext } from 'react';
import { cn } from '../../lib/utils';

const PromptInputContext = createContext<React.ReactNode>(null);

type PromptInputProps = {
  children: React.ReactNode;
  className?: string;
  contextItems?: React.ReactNode;
};

function PromptInput({ className, children, contextItems }: PromptInputProps) {
  return (
    <PromptInputContext.Provider value={contextItems}>
      <div className={cn('flex flex-col gap-2', className)}>{children}</div>
    </PromptInputContext.Provider>
  );
}

type PromptInputActionsProps = React.HTMLAttributes<HTMLDivElement>;

function PromptInputActions({ children, className, ...props }: PromptInputActionsProps) {
  return (
    <div className={cn('flex items-center gap-2 min-w-0', className)} {...props}>
      {children}
    </div>
  );
}

// Used for displaying context items (components, shapes, etc.) that are added to the chat context
function PromptInputContextItems() {
  return <>{useContext(PromptInputContext)}</>;
}

export { PromptInput, PromptInputActions, PromptInputContextItems };
