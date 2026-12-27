// Keyboard + pointer-lock mouse. read() returns one frame of input and
// clears edge-triggered presses and mouse deltas.
const keys = new Set();
const pressed = new Set();
let mdx = 0, mdy = 0;
const BLOCKED = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'];

export function initInput(canvas, { onKey, onLockChange }) {
  window.addEventListener('keydown', (e) => {
    if (!keys.has(e.code)) pressed.add(e.code);
    keys.add(e.code);
    if (BLOCKED.includes(e.code)) e.preventDefault();
    onKey?.(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas) {
      mdx += e.movementX;
      mdy += e.movementY;
    }
  });
  document.addEventListener('pointerlockchange', () => onLockChange?.(document.pointerLockElement === canvas));
}

export function readInput() {
  const k = (...c) => c.some((x) => keys.has(x));
  const p = (...c) => c.some((x) => pressed.has(x));
  const fwd = (k('KeyW', 'ArrowUp') ? 1 : 0) - (k('KeyS', 'ArrowDown') ? 1 : 0);
  const right = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
  const out = {
    moveZ: fwd,
    moveX: right,
    throttle: fwd,
    steer: right,
    sprint: k('ShiftLeft', 'ShiftRight'),
    jump: p('Space'),
    handbrake: k('Space'),
    action: p('KeyF', 'Enter'),
    horn: p('KeyH'),
    radio: p('KeyR'),
    camKeys: (k('KeyQ') ? 1 : 0) - (k('KeyE') ? 1 : 0),
    camDX: mdx,
    camDY: mdy,
  };
  pressed.clear();
  mdx = mdy = 0;
  return out;
}

/** Test hook: hold or release a key code programmatically. */
export function setKey(code, down) {
  if (down) {
    if (!keys.has(code)) pressed.add(code);
    keys.add(code);
  } else keys.delete(code);
}
