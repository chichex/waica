/**
 * The default `touch-controls` UI Piece (ADR 0045): a stick in the
 * bottom-left corner and four buttons around the bottom-right one, inside
 * the safe area. Like every piece it only draws; `TouchPad` finds its parts
 * by `data-touch` and wires them. A project replaces it with its own
 * `src/ui/touch-controls.html` that keeps the same attributes:
 *
 * - `data-touch="stick"`: the stick. Its centre and half its width are the
 *   stick's centre and travel; `data-touch="knob"` inside it follows the
 *   thumb (by a CSS `transform`).
 * - `data-touch="A"` (`B`, `X`, `Y`, or any name of the project's own, as
 *   many as it draws): a button, whose code is `Touch:` and its name. It
 *   carries `data-held` while pressed, and a `data-touch-label` inside it
 *   shows the name of the first Action that binds it.
 *
 * A control no Action binds is hidden (`display: none`). The parts take
 * pointer events (`pointer-events: auto`) and keep the browser's own
 * gestures off them (`touch-action: none`); the rest of the piece lets taps
 * through to the game view, where the Pointer reads them.
 */
export const DEFAULT_TOUCH_CONTROLS_PIECE = `<style>
  .touch-controls {
    position: absolute;
    inset: 0;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    --left: calc(20px + env(safe-area-inset-left, 0px));
    --right: calc(20px + env(safe-area-inset-right, 0px));
    --bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  }
  .stick,
  .button {
    position: absolute;
    box-sizing: border-box;
    border-radius: 50%;
    border: 2px solid #ffffff73;
    background: #ffffff24;
    pointer-events: auto;
    touch-action: none;
  }
  .stick {
    left: var(--left);
    bottom: var(--bottom);
    width: 136px;
    height: 136px;
  }
  .knob {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 60px;
    height: 60px;
    margin: -30px 0 0 -30px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 2px solid #ffffffb3;
    background: #ffffff59;
    pointer-events: none;
  }
  .button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 64px;
    height: 64px;
    color: #fff;
    font: 600 12px system-ui, sans-serif;
    text-shadow: 0 1px 2px #000b;
  }
  .button[data-held] {
    background: #ffffff66;
  }
  .label {
    max-width: 90%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .a {
    right: var(--right);
    bottom: var(--bottom);
    width: 84px;
    height: 84px;
    font-size: 14px;
  }
  .b {
    right: calc(var(--right) + 96px);
    bottom: var(--bottom);
  }
  .x {
    right: calc(var(--right) + 10px);
    bottom: calc(var(--bottom) + 96px);
  }
  .y {
    right: calc(var(--right) + 92px);
    bottom: calc(var(--bottom) + 86px);
  }
</style>
<div class="touch-controls" aria-hidden="true">
  <div class="stick" data-touch="stick"><div class="knob" data-touch="knob"></div></div>
  <div class="button a" data-touch="A"><span class="label" data-touch-label></span></div>
  <div class="button b" data-touch="B"><span class="label" data-touch-label></span></div>
  <div class="button x" data-touch="X"><span class="label" data-touch-label></span></div>
  <div class="button y" data-touch="Y"><span class="label" data-touch-label></span></div>
</div>
`
