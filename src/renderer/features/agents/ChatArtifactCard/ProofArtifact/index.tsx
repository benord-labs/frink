import { type CSSProperties, useState } from 'react';
import type { ArtifactFile, ChatArtifact } from '../../../../../shared/types/chat-artifacts';
import type { ReadImageFile } from '../../../../lib/code-editor/files/use-read-image-file';
import { ImagePlaceholder } from '../../ui/AgentImageGenerationTool/ImagePlaceholder';
import { ImageFullscreen } from '../../ui/ImageFullscreen';
import { MissingArtifact } from '../MissingArtifact';

type ProofData = Extract<ChatArtifact, { kind: 'proof' }>;
type Region = ProofData['regions'][number];

type Props = { artifact: ProofData; useReadImage: ReadImageFile };

/** A changed region as percentages of the frame, so it tracks the image at any width. */
function regionStyle(region: Region, frame: ArtifactFile): CSSProperties {
  const pct = (value: number, of: number) => `${(value / of) * 100}%`;
  return {
    left: pct(region.x, frame.width),
    top: pct(region.y, frame.height),
    width: pct(region.w, frame.width),
    height: pct(region.h, frame.height),
  };
}

function changeSummary(artifact: ProofData): string {
  const { before, after } = artifact;
  if (before.width !== after.width || before.height !== after.height) return 'Screen size changed';
  if (artifact.regions.length === 0) return 'No visible change';
  const pct = artifact.changedPct;
  return `${pct < 1 ? '<1' : Math.round(pct)}% changed`;
}

/** Before and after in one frame: the slider wipes between them and boxes mark what changed. */
export function ProofArtifact({ artifact, useReadImage }: Props) {
  const [split, setSplit] = useState(50);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const before = useReadImage(artifact.before.path);
  const after = useReadImage(artifact.after.path);
  if (before.error || after.error) return <MissingArtifact />;
  if (!before.dataUrl || !after.dataUrl) return <ImagePlaceholder />;
  return (
    <div>
      <button
        type="button"
        aria-label="Open before and after"
        className="relative block w-full cursor-zoom-in overflow-hidden rounded-md border border-border/60"
        onClick={() => setIsFullscreen(true)}
      >
        <img src={after.dataUrl} alt="After" className="block h-auto w-full" />
        <img
          src={before.dataUrl}
          alt="Before"
          className="absolute inset-0 h-full w-full object-cover object-left-top"
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        />
        {artifact.regions.map((region) => (
          <span
            key={`${region.x}:${region.y}:${region.w}:${region.h}`}
            data-slot="proof-region"
            className="pointer-events-none absolute rounded-sm border-2 border-amber-500/80"
            style={regionStyle(region, artifact.after)}
          />
        ))}
        <span
          className="pointer-events-none absolute inset-y-0 w-px bg-background/90"
          style={{ left: `${split}%` }}
        />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        aria-label="Slide between before and after"
        className="mt-2 w-full accent-foreground"
        onChange={(event) => setSplit(Number(event.target.value))}
      />
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>Before</span>
        <span>{changeSummary(artifact)}</span>
        <span>After</span>
      </div>
      {isFullscreen && (
        <ImageFullscreen
          images={[
            { id: artifact.before.path, filename: 'Before', url: before.dataUrl },
            { id: artifact.after.path, filename: 'After', url: after.dataUrl },
          ]}
          initialIndex={1}
          onClose={() => setIsFullscreen(false)}
        />
      )}
    </div>
  );
}
