// Turns the rough mask from a background removal model into clean edges at the
// picture's full size. Plain number work, run inside cutout.worker.js.

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Average of the square around every pixel. */
function blur(source, width, height, radius) {
  const pass = (from, to, length, lines, step, stride) => {
    for (let line = 0; line < lines; line++) {
      const start = line * stride;
      let sum = 0;
      let count = 0;
      for (let i = 0; i < Math.min(radius, length); i++, count++) sum += from[start + i * step];
      for (let i = 0; i < length; i++) {
        if (i + radius < length) { sum += from[start + (i + radius) * step]; count++; }
        if (i - radius > 0) { sum -= from[start + (i - radius - 1) * step]; count--; }
        to[start + i * step] = sum / count;
      }
    }
  };
  const across = new Float32Array(source.length);
  const result = new Float32Array(source.length);
  pass(source, across, width, height, 1, width);
  pass(across, result, height, width, width, 1);
  return result;
}

/** Where a pixel of a big picture falls in a smaller one: two neighbours and the mix between them. */
function positions(size, smallSize) {
  return Array.from({ length: size }, (_, i) => {
    const at = clamp(((i + 0.5) * smallSize) / size - 0.5, 0, smallSize - 1);
    const low = Math.min(Math.floor(at), Math.max(0, smallSize - 2));
    return [low, Math.min(low + 1, smallSize - 1), at - low];
  });
}

function sampler(width, height, smallWidth, smallHeight) {
  const columns = positions(width, smallWidth);
  const rows = positions(height, smallHeight);
  return (map, x, y) => {
    const [left, right, mixX] = columns[x];
    const [top, bottom, mixY] = rows[y];
    const upper = map[top * smallWidth + left] * (1 - mixX) + map[top * smallWidth + right] * mixX;
    const lower = map[bottom * smallWidth + left] * (1 - mixX) + map[bottom * smallWidth + right] * mixX;
    return upper * (1 - mixY) + lower * mixY;
  };
}

const light = (data, i) => (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255;

/**
 * Cut the subject out of `picture`, changing its pixels.
 * @param {ImageData} picture - full size
 * @param {ImageData} small - the same picture, reduced
 * @param {Object} mask - { data: 0-1 per pixel, size: width and height of the mask }
 * @param {Object} edge - radius: how far, in pixels of `small`, the mask may be off;
 *   from, to: below `from` is background, above `to` is subject, between is see-through
 */
export function cutOut(picture, small, mask, { radius, from, to }) {
  const { width, height } = small;
  const count = width * height;

  // Guided filter: pull the edge of the mask onto the nearest edge in the picture.
  const maskAt = sampler(width, height, mask.size, mask.size);
  const rough = new Float32Array(count);
  const guide = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    rough[i] = maskAt(mask.data, i % width, Math.floor(i / width));
    guide[i] = light(small.data, i * 4);
  }
  const average = values => blur(values, width, height, radius);
  const meanGuide = average(guide);
  const meanMask = average(rough);
  const both = average(guide.map((g, i) => g * rough[i]));
  const squares = average(guide.map(g => g * g));
  const slope = new Float32Array(count);
  const base = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    slope[i] = (both[i] - meanGuide[i] * meanMask[i]) / (squares[i] - meanGuide[i] ** 2 + 0.0005);
    base[i] = meanMask[i] - slope[i] * meanGuide[i];
  }
  const slopes = average(slope);
  const bases = average(base);

  // The colours of the subject and of the background near every edge, so that
  // half see-through pixels don't keep a rim of the old background.
  const inside = average(rough);
  const subject = [];
  const behind = [];
  for (let channel = 0; channel < 3; channel++) {
    const colour = Float32Array.from({ length: count }, (_, i) => small.data[i * 4 + channel]);
    const inSubject = average(colour.map((c, i) => c * rough[i]));
    const inBehind = average(colour.map((c, i) => c * (1 - rough[i])));
    subject.push(inSubject.map((c, i) => c / Math.max(inside[i], 1e-4)));
    behind.push(inBehind.map((c, i) => c / Math.max(1 - inside[i], 1e-4)));
  }

  const { data } = picture;
  const at = sampler(picture.width, picture.height, width, height);
  for (let y = 0, i = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++, i += 4) {
      const raw = at(slopes, x, y) * light(data, i) + at(bases, x, y);
      const alpha = clamp((raw - from) / (to - from), 0, 1);
      if (!alpha) {
        data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
      } else if (alpha < 1) {
        for (let channel = 0; channel < 3; channel++) {
          const front = at(subject[channel], x, y);
          const back = at(behind[channel], x, y);
          data[i + channel] = front + alpha * (data[i + channel] - alpha * front - (1 - alpha) * back);
        }
        data[i + 3] *= alpha;
      }
    }
  }
}
