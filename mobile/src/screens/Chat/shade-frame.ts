/** Room above the message box for the words to fade in. */
const FADE = 28;

/** How tall the shade behind a message box of this height is, and its fade to the background. It is
 * solid from just under the top of the box, so no words show between the box's buttons. */
export function shadeFrame(boxHeight: number, background: string) {
  return {
    height: boxHeight + FADE,
    fade: `linear-gradient(180deg, ${background}00, ${background} ${FADE + 4}px)`,
  };
}
