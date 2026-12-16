export { type CapturedImage, captureFrame, type PageFrame, withPageEmulation } from './capture';
export { outlineBoxes, type PixelBox } from './image-diff';
export {
  baselineFile,
  baselineFor,
  compareToBaseline,
  PROOF_SETTLE_MS,
  type ProofBaseline,
  type ProofComparison,
  rememberBaseline,
  takeAutoBaseline,
} from './proof';
export { nameRegionsAt } from './region-names';
