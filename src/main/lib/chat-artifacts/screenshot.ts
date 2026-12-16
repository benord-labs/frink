import type { ChatArtifact, PageIssues, PageRef } from '../../../shared/types/chat-artifacts';
import { createId } from '../db/utils';
import { type EncodableImage, type ModelView, toModelView, toUserCopy } from './encode';
import { chatArtifactsRoot, writeArtifactFiles } from './store';

export type SavedScreenshot = {
  artifact: Extract<ChatArtifact, { kind: 'screenshot' }>;
  /** The JPEG the model may be shown, with the scale that maps its pixels back to CSS pixels. */
  model: ModelView;
};

/** Encodes a capture twice (model view, user copy) and writes both files under the sub-chat. */
export async function saveScreenshotArtifact(input: {
  subChatId: string;
  image: EncodableImage;
  cssWidth: number;
  page: PageRef;
  issues?: PageIssues;
  root?: string;
}): Promise<SavedScreenshot> {
  const root = input.root ?? chatArtifactsRoot();
  const id = createId();
  const model = toModelView(input.image, input.cssWidth);
  const user = toUserCopy(input.image);
  const mime = 'image/jpeg' as const;
  const [view, full] = await writeArtifactFiles(
    input.subChatId,
    [
      { name: `${id}.view.jpg`, bytes: model.bytes, meta: { ...model, mime } },
      { name: `${id}.full.jpg`, bytes: user.bytes, meta: { ...user, mime } },
    ],
    root,
  );
  const artifact: SavedScreenshot['artifact'] = {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'screenshot',
    page: input.page,
    view,
    full,
    ...(input.issues && hasIssues(input.issues) && { issues: input.issues }),
  };
  return { artifact, model };
}

function hasIssues(issues: PageIssues): boolean {
  return issues.console.length > 0 || issues.network.length > 0;
}
