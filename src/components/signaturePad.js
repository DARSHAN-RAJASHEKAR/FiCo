// A box to sign in with a mouse, finger or pen.
export function createSignaturePad({ getColor }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sign-pad';
  canvas.width = 1400;
  canvas.height = 400;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Signature drawing area. To sign without drawing, choose Type.');
  const ctx = canvas.getContext('2d');

  let strokes = [];
  let current = null;

  function drawStroke(points) {
    ctx.lineWidth = 7;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle = getColor();
    ctx.beginPath();
    if (points.length < 3) {
      ctx.arc(points[0].x, points[0].y, 4.5, 0, Math.PI * 2); // a dot
      ctx.fill();
      return;
    }
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const next = points[i + 1];
      ctx.quadraticCurveTo(points[i].x, points[i].y, (points[i].x + next.x) / 2, (points[i].y + next.y) / 2);
    }
    ctx.stroke();
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach(drawStroke);
  }

  function pointFrom(e) {
    const box = canvas.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / box.width) * canvas.width, y: ((e.clientY - box.top) / box.height) * canvas.height };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    current = [pointFrom(e)];
    strokes.push(current);
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    for (const move of e.getCoalescedEvents?.() || [e]) current.push(pointFrom(move));
    if (!e.getCoalescedEvents?.().length) current.push(pointFrom(e));
    redraw();
  });
  const stop = () => { current = null; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  return {
    el: canvas,
    redraw,
    undo() { strokes.pop(); redraw(); },
    clear() { strokes = []; redraw(); },
  };
}
