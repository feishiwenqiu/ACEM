// Stand-in character used until a Live2D model is installed: an SVG face whose eyes follow the cursor and
// whose mouth follows the voice. Lets the voice pipeline be tested without any Live2D files.
import type { Character } from './character';
import type { Emotion } from './env';

const SVG_NS = 'http://www.w3.org/2000/svg';
const BOTTOM_RESERVED = 64;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function createPlaceholderCharacter(container: HTMLElement): Character {
  const svg = el('svg', { viewBox: '0 0 200 240', class: 'placeholder' });
  const body = el('path', { d: 'M40 240 Q40 170 100 165 Q160 170 160 240 Z', fill: '#f4c2d7' });
  const head = el('circle', { cx: 100, cy: 100, r: 72, fill: '#fff4ea', stroke: '#e9b8c9', 'stroke-width': 3 });
  const hair = el('path', {
    d: 'M28 102 Q26 30 100 26 Q174 30 172 102 Q160 62 128 56 Q104 78 64 70 Q40 80 28 102 Z',
    fill: '#6b4a5e',
  });
  const eyeL = el('circle', { cx: 74, cy: 104, r: 8, fill: '#3b2a35' });
  const eyeR = el('circle', { cx: 126, cy: 104, r: 8, fill: '#3b2a35' });
  const blushL = el('ellipse', { cx: 62, cy: 126, rx: 10, ry: 5, fill: '#f6a6bf', opacity: 0.6 });
  const blushR = el('ellipse', { cx: 138, cy: 126, rx: 10, ry: 5, fill: '#f6a6bf', opacity: 0.6 });
  const mouth = el('ellipse', { cx: 100, cy: 136, rx: 9, ry: 1.5, fill: '#b5485f' });
  const label = el('text', { x: 100, y: 228, 'text-anchor': 'middle', 'font-size': 11, fill: '#7a5466' });
  label.textContent = '占位形象 · 未安装 Live2D 模型';
  svg.append(body, head, hair, eyeL, eyeR, blushL, blushR, mouth, label);
  container.appendChild(svg);

  const layout = () => {
    const h = window.innerHeight - BOTTOM_RESERVED;
    svg.style.height = `${Math.min(h * 0.8, 420)}px`;
    svg.style.bottom = `${BOTTOM_RESERVED}px`;
  };
  layout();
  window.addEventListener('resize', layout);

  const toSvg = (x: number, y: number) => {
    const r = svg.getBoundingClientRect();
    return { sx: ((x - r.left) / r.width) * 200, sy: ((y - r.top) / r.height) * 240 };
  };

  return {
    kind: 'placeholder',
    name: 'placeholder',
    view: svg,
    setMouth(v) {
      const k = Math.max(0, Math.min(1, v));
      mouth.setAttribute('ry', String(1.5 + k * 11));
      mouth.setAttribute('rx', String(9 - k * 2));
    },
    lookAt(x, y) {
      const { sx, sy } = toSvg(x, y);
      for (const [eye, cx] of [
        [eyeL, 74],
        [eyeR, 126],
      ] as const) {
        const dx = sx - cx;
        const dy = sy - 104;
        const d = Math.hypot(dx, dy) || 1;
        const m = Math.min(4, d / 30);
        eye.setAttribute('cx', String(cx + (dx / d) * m));
        eye.setAttribute('cy', String(104 + (dy / d) * m));
      }
    },
    contains(x, y) {
      const r = svg.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      return Math.abs(x - cx) < r.width * 0.38 && y > r.top + r.height * 0.08 && y < r.bottom - r.height * 0.06;
    },
    tap() {
      svg.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-10px)' }, { transform: 'translateY(0)' }], {
        duration: 260,
        easing: 'ease-out',
      });
    },
    react(emotion: Emotion) {
      const color = { composed: '#f6a6bf', pleased: '#ff8fb1', concerned: '#c9b6e4', surprised: '#ffb36b', cold: '#77689f', serious: '#8799ad' }[emotion];
      blushL.setAttribute('fill', color);
      blushR.setAttribute('fill', color);
    },
    headTop() {
      return svg.getBoundingClientRect().top;
    },
    destroy() {
      window.removeEventListener('resize', layout);
      svg.remove();
    },
  };
}
