// "Claude 娘", regular proportions: drawn by hand for ACEM as SVG. Look follows the fan design that circulates as
// Claude 娘 (orange hair to the knees, orange flower on her left, white frilled blouse with a small black bow, short
// white cape, black belt, long white pleated skirt with orange and black bands, white lace-up boots, a brown book).
// No Anthropic logo or mascot is used.
import type { Art, ArtRig, FaceState, Spring } from './rig';
import { makeBlush, makeBook, makeBow, makeBrow, makeEye, makeFlower, makeMouth, makeSparkles, makeSweat, newId, type Palette } from './parts';
import { el, g, hairEdge, mirrorPath, path, pt } from './svg';

export const HAIR = { line: '#9c4a2c', shade: '#c25f3b', deep: '#a9502f', light: '#ffc29c' };
export const SKIN = { fill: '#fff1e9', line: '#d49c88', shade: '#f6d2c3' };
export const CLOTH = { fill: '#fffdf8', line: '#8c766a', shade: '#ece3d9' };
export const INK = { fill: '#2f2a2c', line: '#1c1819' };
export const ORANGE = { fill: '#e07c50', line: '#a8502f', light: '#f29a6c' };

export const FACE_PALETTE: Palette = {
  line: SKIN.line,
  eyeLine: '#3b2320',
  irisTop: '#6b3420',
  irisBottom: '#e38f4f',
  pupil: '#3a1a10',
  mouth: '#a63e3c',
  tongue: '#f08c8c',
  mouthLine: '#8a3a33',
  brow: '#6e3423',
  blush: '#ff9d8c',
};

/** A vertical hair gradient, light at the crown. */
export function hairGradient(defs: SVGDefsElement, top = '#f4a679', mid = '#e5845a', bottom = '#c9663f') {
  const id = newId('hair');
  const grad = el('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0', 'stop-color': top }, grad);
  el('stop', { offset: '0.4', 'stop-color': mid }, grad);
  el('stop', { offset: '1', 'stop-color': bottom }, grad);
  return `url(#${id})`;
}

const stroke = (color: string, width = 1.6) => ({ stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });

export const claudeChan: Art = {
  viewBox: [400, 920],
  fit: 0.8, // leaves room above her head for the speech bubble
  neck: [200, 236],
  feet: [200, 898],
  head: [200, 172],
  headTop: 44,
  waist: 432,
  motion: { shift: 6, tilt: 5, sway: 1, hop: 14 },
  build(svg, defs): ArtRig {
    const hairFill = hairGradient(defs);
    const hair = { fill: hairFill, ...stroke(HAIR.line, 1.7) };
    const skin = { fill: SKIN.fill, ...stroke(SKIN.line, 1.4) };
    const cloth = { fill: CLOTH.fill, ...stroke(CLOTH.line, 1.5) };
    const springs: Spring[] = [];

    el('ellipse', { cx: 200, cy: 900, rx: 74, ry: 9, fill: 'rgba(70,45,40,0.16)' }, svg);
    const root = g(svg);

    // ---------------------------------------------------------------- back hair (behind everything, follows head)
    const headBack = g(root);
    const backLayer = g(headBack);
    const backSwing = g(backLayer);
    springs.push({ el: backSwing, pivot: [200, 130], gain: 1.2, hang: 0.55, stiffness: 30, damping: 5, breeze: 0.35, limit: 5 });
    path(
      backSwing,
      // ends behind the skirt hem, so only the long sides show
      'M 200 70 C 150 70 128 98 126 142 C 120 230 118 340 117 460 C 116 560 118 650 121 734' +
        hairEdge([[121, 734], [136, 722], [148, 740], [164, 724], [180, 742], [200, 726], [220, 742], [236, 724], [252, 740], [264, 722], [279, 734]], 0.15) +
        ' C 282 650 284 560 283 460 C 282 340 280 230 274 142 C 272 98 250 70 200 70 Z',
      hair,
    );
    // the darker inside of the hair, seen around the body
    path(backSwing, 'M 150 190 C 146 330 142 480 140 650 Q 200 668 260 650 C 258 480 254 330 250 190 Z', { fill: HAIR.deep, opacity: 0.55 });
    for (const [x, dx] of [[132, -3], [146, -2], [254, 2], [268, 3]]) {
      path(backSwing, `M ${pt(x, 250)} C ${pt(x + dx, 400)} ${pt(x + dx * 1.5, 560)} ${pt(x + dx * 2, 712)}`, { fill: 'none', ...stroke(HAIR.shade, 1.1), opacity: 0.55 });
    }

    // ---------------------------------------------------------------- legs and boots
    for (const side of [-1, 1] as const) {
      const leg = 'M 178 724 C 176 770 178 802 180 836 L 196 836 C 197 802 198 770 197 724 Z';
      path(root, side < 0 ? leg : mirrorPath(leg), skin);
      const boot =
        'M 177 828 C 176 850 174 870 170 884 C 167 893 173 898 184 898 L 198 898 C 202 898 203 892 201 884 C 198 868 197 850 197 828 Q 187 824 177 828 Z';
      path(root, side < 0 ? boot : mirrorPath(boot), { fill: '#fffaf3', ...stroke(CLOTH.line, 1.4) });
      const sole = 'M 169 890 Q 186 902 202 893 L 202 898 Q 186 906 168 897 Z';
      path(root, side < 0 ? sole : mirrorPath(sole), { fill: '#3a3234' });
      const cuff = 'M 177 830 Q 187 826 197 830';
      path(root, side < 0 ? cuff : mirrorPath(cuff), { fill: 'none', ...stroke(ORANGE.fill, 2.2) });
      for (let k = 0; k < 4; k++) {
        const y = 840 + k * 10;
        const lace = `M 183 ${y} L 192 ${y + 6} M 192 ${y} L 183 ${y + 6}`;
        path(root, side < 0 ? lace : mirrorPath(lace), { fill: 'none', ...stroke(ORANGE.fill, 1.3) });
      }
    }

    // ---------------------------------------------------------------- skirt
    path(root, 'M 170 428 C 160 520 142 630 122 742 Q 160 756 200 752 Q 240 756 278 742 C 258 630 240 520 230 428 Z', cloth);
    path(root, 'M 170 432 C 162 520 146 630 128 724 Q 140 728 150 726 C 160 630 172 520 178 434 Z', { fill: CLOTH.shade, opacity: 0.8 });
    path(root, 'M 230 432 C 238 520 254 630 272 724 Q 262 728 252 726 C 242 630 230 520 224 434 Z', { fill: CLOTH.shade, opacity: 0.6 });
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      path(root, `M ${pt(200 + i * 8.5, 440)} Q ${pt(200 + i * 14, 590)} ${pt(200 + i * 22, 700)}`, { fill: 'none', ...stroke(CLOTH.line, 0.9), opacity: 0.45 });
    }
    // center panel and the layered hem: orange over black
    path(root, 'M 193 434 L 207 434 L 226 702 Q 200 708 174 702 Z', { fill: ORANGE.fill, ...stroke(ORANGE.line, 1.2) });
    path(root, 'M 196 440 L 186 700 M 204 440 L 214 700', { fill: 'none', ...stroke(INK.fill, 1), opacity: 0.55 });
    path(root, 'M 129 702 Q 200 716 271 702 L 275 722 Q 200 736 125 722 Z', { fill: ORANGE.fill, ...stroke(ORANGE.line, 1.2) });
    path(root, 'M 125 722 Q 200 736 275 722 L 278 742 Q 240 756 200 752 Q 160 756 122 742 Z', { fill: INK.fill, ...stroke(INK.line, 1.2) });
    path(root, 'M 128 712 Q 200 726 272 712', { fill: 'none', stroke: ORANGE.light, 'stroke-width': 1, opacity: 0.8 });

    // ---------------------------------------------------------------- torso (breathes)
    const torso = g(root);
    path(torso, 'M 189 214 L 189 262 Q 200 268 211 262 L 211 214 Z', skin);
    path(torso, 'M 189 226 Q 200 246 211 226 L 211 216 L 189 216 Z', { fill: SKIN.shade });
    path(torso, 'M 160 268 C 150 300 156 360 168 428 L 232 428 C 244 360 250 300 240 268 Q 200 256 160 268 Z', cloth);
    path(torso, 'M 167 420 Q 200 428 233 420 L 234 437 Q 200 445 166 437 Z', { fill: INK.fill, ...stroke(INK.line, 1.2) });
    // tassels hanging from the belt
    for (const x of [176, 224]) {
      const tg = g(torso);
      springs.push({ el: tg, pivot: [x, 438], gain: 3.5, hang: 0.9, stiffness: 40, damping: 4, breeze: 2 });
      path(tg, `M ${pt(x, 438)} L ${pt(x, 466)}`, { fill: 'none', ...stroke(ORANGE.line, 1.4) });
      el('circle', { cx: x, cy: 468, r: 3.4, fill: ORANGE.fill, ...stroke(ORANGE.line, 1) }, tg);
      path(tg, `M ${pt(x - 4, 470)} Q ${pt(x - 6, 488)} ${pt(x - 5, 496)} L ${pt(x + 5, 496)} Q ${pt(x + 6, 488)} ${pt(x + 4, 470)} Z`, { fill: ORANGE.fill, ...stroke(ORANGE.line, 1) });
      path(tg, `M ${pt(x - 2, 476)} L ${pt(x - 2.5, 494)} M ${pt(x + 2, 476)} L ${pt(x + 2.5, 494)}`, { fill: 'none', ...stroke(ORANGE.line, 0.7), opacity: 0.7 });
    }
    // sleeves (upper part hidden under the cape)
    const sleeve = 'M 152 292 C 140 322 136 360 142 392 C 150 412 160 424 174 430 L 184 414 C 170 408 162 394 160 376 C 158 350 162 322 170 298 Z';
    path(torso, sleeve, cloth);
    path(torso, mirrorPath(sleeve), cloth);
    path(torso, 'M 146 330 C 142 356 144 378 152 396', { fill: 'none', ...stroke(CLOTH.line, 0.9), opacity: 0.5 });
    path(torso, mirrorPath('M 146 330 C 142 356 144 378 152 396'), { fill: 'none', ...stroke(CLOTH.line, 0.9), opacity: 0.5 });
    // cape
    const cape =
      'M 200 252 C 178 252 156 258 144 278 C 133 298 128 326 128 350 Q 136 362 148 359 Q 158 372 172 365 Q 186 376 200 369 ' +
      'Q 214 376 228 365 Q 242 372 252 359 Q 264 362 272 350 C 272 326 267 298 256 278 C 244 258 222 252 200 252 Z';
    path(torso, cape, cloth);
    path(torso, 'M 128 350 Q 136 362 148 359 Q 158 372 172 365 Q 186 376 200 369 Q 214 376 228 365 Q 242 372 252 359 Q 264 362 272 350', {
      fill: 'none',
      ...stroke(ORANGE.fill, 2.4),
    });
    path(torso, 'M 156 300 C 150 322 148 340 150 354 M 176 296 C 172 320 172 344 174 362 M 224 296 C 228 320 228 344 226 362 M 244 300 C 250 322 252 340 250 354', {
      fill: 'none',
      ...stroke(CLOTH.line, 0.9),
      opacity: 0.45,
    });
    path(torso, 'M 144 278 C 156 262 178 256 200 256 C 222 256 244 262 256 278 C 242 271 222 268 200 268 C 178 268 158 271 144 278 Z', { fill: CLOTH.shade, opacity: 0.7 });
    // frilled collar and bow
    path(torso, 'M 174 254 Q 177 268 186 264 Q 192 275 200 266 Q 208 275 214 264 Q 223 268 226 254 Q 200 244 174 254 Z', cloth);
    makeBow(torso, { cx: 200, cy: 268, s: 9 });
    // the book and the hands holding it
    makeBook(torso, { x: 170, y: 348, w: 60, h: 84 });
    for (const side of [-1, 1] as const) {
      const hand = 'M 168 404 C 162 410 162 424 170 430 C 176 434 184 432 186 424 L 184 408 C 180 402 172 400 168 404 Z';
      path(torso, side < 0 ? hand : mirrorPath(hand), skin);
      const fingers = 'M 176 410 Q 182 409 184 412 M 176 417 Q 182 416 185 419';
      path(torso, side < 0 ? fingers : mirrorPath(fingers), { fill: 'none', ...stroke(SKIN.line, 1) });
      const cuff = 'M 160 422 Q 166 436 178 434 Q 174 426 172 418 Z';
      path(torso, side < 0 ? cuff : mirrorPath(cuff), cloth);
    }

    // ---------------------------------------------------------------- head (in front)
    const head = g(root);
    path(head, 'M 126 176 C 118 100 156 66 200 66 C 244 66 282 100 274 176 L 262 206 L 138 206 Z', hair);
    path(head, 'M 150 128 C 147 176 160 206 186 226 Q 200 236 214 226 C 240 206 253 176 250 128 Z', skin);
    path(head, 'M 150 128 L 250 128 L 250 152 Q 226 146 214 158 Q 200 148 186 158 Q 174 146 150 152 Z', { fill: SKIN.shade });

    const features = g(head);
    const p = FACE_PALETTE;
    const eyeL = makeEye(features, defs, { cx: 175, cy: 180, w: 32, h: 30, side: -1, lash: 3.4, p });
    const eyeR = makeEye(features, defs, { cx: 225, cy: 180, w: 32, h: 30, side: 1, lash: 3.4, p });
    path(features, 'M 199 198 L 201 200', { fill: 'none', ...stroke(SKIN.line, 1.4) });
    const mouth = makeMouth(features, defs, { cx: 200, cy: 212, w: 13, p });
    const blushL = makeBlush(features, { cx: 166, cy: 203, rx: 11, p });
    const blushR = makeBlush(features, { cx: 234, cy: 203, rx: 11, p });

    // side locks framing the face, hanging over the shoulders
    for (const side of [-1, 1] as const) {
      const lockG = g(head);
      const lock =
        'M 148 112 C 136 150 132 200 137 250 C 141 300 137 350 128 394 Q 135 392 140 386 L 145 400 C 153 362 161 312 161 262 C 161 210 158 160 162 120 Z';
      springs.push({ el: lockG, pivot: [side < 0 ? 152 : 248, 120], gain: 2.4, hang: 0.8, stiffness: 45, damping: 5, breeze: 0.8 });
      path(lockG, side < 0 ? lock : mirrorPath(lock), hair);
      const strand = 'M 150 150 C 145 210 147 280 142 360';
      path(lockG, side < 0 ? strand : mirrorPath(strand), { fill: 'none', ...stroke(HAIR.shade, 1.1), opacity: 0.7 });
    }

    // bangs
    const bangs = g(head);
    path(
      bangs,
      'M 132 152 C 128 100 160 76 200 76 C 240 76 272 100 268 152' +
        hairEdge(
          [[268, 150], [258, 173], [248, 149], [236, 167], [224, 145], [211, 161], [200, 146], [190, 159], [178, 145], [165, 169], [153, 148], [134, 150]],
          0.22,
        ) +
        ' Z',
      hair,
    );
    path(bangs, 'M 214 96 Q 222 120 228 138 M 186 96 Q 182 116 180 138 M 240 104 Q 246 124 248 140 M 160 104 Q 154 124 152 142', {
      fill: 'none',
      ...stroke(HAIR.shade, 1.1),
      opacity: 0.75,
    });
    path(bangs, 'M 150 104 Q 176 88 196 90 M 206 90 Q 228 88 250 104', { fill: 'none', stroke: HAIR.light, 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.75 });

    const brows = g(head, { opacity: 0.85 });
    const browL = makeBrow(brows, { cx: 175, cy: 156, w: 24, side: -1, width: 2.6, p });
    const browR = makeBrow(brows, { cx: 225, cy: 156, w: 24, side: 1, width: 2.6, p });
    makeFlower(head, { cx: 252, cy: 104, r: 14, rot: 12 });
    const ahoge = g(head);
    springs.push({ el: ahoge, pivot: [202, 72], gain: 4, hang: 0.4, stiffness: 70, damping: 4, breeze: 3 });
    path(ahoge, 'M 198 74 C 188 52 204 38 216 46 C 208 46 202 54 206 74 Z', hair);
    const sweat = makeSweat(head, { x: 258, y: 150, s: 9 });
    const sparkles = makeSparkles(head, [[118, 96, 9], [286, 132, 7], [128, 140, 5]]);

    const hit = path(
      root,
      'M 118 150 C 112 60 288 60 282 150 L 292 470 L 290 770 L 276 744 L 270 860 L 236 904 L 164 904 L 130 860 L 124 744 L 110 770 L 108 470 Z',
      { fill: 'transparent', stroke: 'none', 'pointer-events': 'none' },
    );

    return {
      root,
      torso,
      headGroups: [headBack, head],
      layers: [
        { el: backLayer, depth: -0.45 },
        { el: features, depth: 1 },
        { el: bangs, depth: 0.55 },
        { el: brows, depth: 0.8 },
      ],
      springs,
      hit,
      face(s: FaceState) {
        const eye = { open: s.eyeOpen, smile: s.eyeSmile, lookX: s.lookX, lookY: s.lookY };
        eyeL(eye);
        eyeR(eye);
        mouth(s.mouthOpen, s.mouthForm);
        browL(s.browY, s.browWorry, s.browCross);
        browR(s.browY, s.browWorry, s.browCross);
        blushL.setAttribute('opacity', s.cheek.toFixed(3));
        blushR.setAttribute('opacity', s.cheek.toFixed(3));
        sweat.setAttribute('opacity', s.sweat.toFixed(3));
        sparkles.setAttribute('opacity', s.sparkle.toFixed(3));
      },
    };
  },
};
