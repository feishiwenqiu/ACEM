// "Claude 娘 · Q版": the same character as claude-chan.ts in chibi proportions (about two heads tall), drawn by hand
// for ACEM as SVG. Same colours, flower, cape, bow, belt, banded skirt, boots and book.
import { CLOTH, FACE_PALETTE, HAIR, hairGradient, INK, ORANGE, SKIN } from './claude-chan';
import { makeBlush, makeBook, makeBow, makeBrow, makeEye, makeFlower, makeMouth, makeSparkles, makeSweat } from './parts';
import type { Art, ArtRig, FaceState, Spring } from './rig';
import { el, g, hairEdge, mirrorPath, path, pt } from './svg';

const stroke = (color: string, width = 2) => ({ stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });

export const claudeChibi: Art = {
  viewBox: [400, 540],
  fit: 0.66,
  neck: [200, 306],
  feet: [200, 516],
  head: [200, 222],
  headTop: 30,
  waist: 392,
  motion: { shift: 7, tilt: 6, sway: 1.6, hop: 20 },
  build(svg, defs): ArtRig {
    const hairFill = hairGradient(defs);
    const hair = { fill: hairFill, ...stroke(HAIR.line, 2.2) };
    const skin = { fill: SKIN.fill, ...stroke(SKIN.line, 1.8) };
    const cloth = { fill: CLOTH.fill, ...stroke(CLOTH.line, 1.9) };
    const springs: Spring[] = [];

    el('ellipse', { cx: 200, cy: 518, rx: 70, ry: 9, fill: 'rgba(70,45,40,0.16)' }, svg);
    const root = g(svg);

    // ---------------------------------------------------------------- back hair: long, down to her boots
    const headBack = g(root);
    const backLayer = g(headBack);
    const backSwing = g(backLayer);
    springs.push({ el: backSwing, pivot: [200, 180], gain: 1.6, hang: 0.55, stiffness: 32, damping: 5, breeze: 0.5, limit: 8 });
    path(
      backSwing,
      'M 200 52 C 130 52 92 100 92 170 C 90 260 96 360 104 452' +
        hairEdge([[104, 452], [118, 440], [130, 462], [146, 444], [160, 464], [176, 446], [190, 462], [200, 448], [210, 462], [224, 446], [240, 464], [254, 444], [270, 462], [282, 440], [296, 452]], 0.18) +
        ' C 304 360 310 260 308 170 C 308 100 270 52 200 52 Z',
      hair,
    );
    path(backSwing, 'M 140 300 C 134 360 132 410 134 446 Q 200 458 266 446 C 268 410 266 360 260 300 Z', { fill: HAIR.deep, opacity: 0.5 });

    // ---------------------------------------------------------------- legs and boots
    for (const side of [-1, 1] as const) {
      const leg = 'M 180 462 L 180 492 L 195 492 L 195 462 Z';
      path(root, side < 0 ? leg : mirrorPath(leg), skin);
      const boot = 'M 177 486 C 176 498 172 506 172 510 C 172 515 178 517 186 517 L 196 517 C 199 517 200 513 199 508 L 197 486 Q 187 482 177 486 Z';
      path(root, side < 0 ? boot : mirrorPath(boot), { fill: '#fffaf3', ...stroke(CLOTH.line, 1.8) });
      const sole = 'M 172 512 Q 186 520 200 513 L 200 517 Q 186 523 172 517 Z';
      path(root, side < 0 ? sole : mirrorPath(sole), { fill: '#3a3234' });
      const lace = 'M 182 492 L 192 498 M 192 492 L 182 498';
      path(root, side < 0 ? lace : mirrorPath(lace), { fill: 'none', ...stroke(ORANGE.fill, 1.6) });
    }

    // ---------------------------------------------------------------- skirt
    path(root, 'M 162 388 C 152 412 140 440 130 468 Q 200 484 270 468 C 260 440 248 412 238 388 Z', cloth);
    for (const i of [-2, -1, 1, 2]) {
      path(root, `M ${pt(200 + i * 11, 396)} L ${pt(200 + i * 22, 450)}`, { fill: 'none', ...stroke(CLOTH.line, 1.1), opacity: 0.45 });
    }
    path(root, 'M 193 392 L 207 392 L 218 452 Q 200 456 182 452 Z', { fill: ORANGE.fill, ...stroke(ORANGE.line, 1.4) });
    path(root, 'M 134 454 Q 200 468 266 454 L 268 462 Q 200 476 132 462 Z', { fill: ORANGE.fill, ...stroke(ORANGE.line, 1.4) });
    path(root, 'M 132 462 Q 200 476 268 462 L 270 468 Q 200 486 130 468 Z', { fill: INK.fill, ...stroke(INK.line, 1.4) });

    // ---------------------------------------------------------------- torso (breathes)
    const torso = g(root);
    path(torso, 'M 160 330 C 154 350 156 372 164 394 L 236 394 C 244 372 246 350 240 330 Z', cloth);
    path(torso, 'M 163 382 Q 200 390 237 382 L 238 396 Q 200 404 162 396 Z', { fill: INK.fill, ...stroke(INK.line, 1.4) });
    for (const x of [172, 228]) {
      const tg = g(torso);
      springs.push({ el: tg, pivot: [x, 398], gain: 4, hang: 0.9, stiffness: 40, damping: 4, breeze: 2.5 });
      path(tg, `M ${pt(x, 398)} L ${pt(x, 412)}`, { fill: 'none', ...stroke(ORANGE.line, 1.6) });
      el('circle', { cx: x, cy: 414, r: 3.6, fill: ORANGE.fill, ...stroke(ORANGE.line, 1.2) }, tg);
      path(tg, `M ${pt(x - 4.5, 416)} Q ${pt(x - 6, 428)} ${pt(x - 5, 432)} L ${pt(x + 5, 432)} Q ${pt(x + 6, 428)} ${pt(x + 4.5, 416)} Z`, { fill: ORANGE.fill, ...stroke(ORANGE.line, 1.2) });
    }
    const sleeve = 'M 150 336 C 140 352 140 370 150 384 C 156 392 166 396 176 396 L 180 380 C 170 378 164 370 164 360 C 164 352 166 344 170 338 Z';
    path(torso, sleeve, cloth);
    path(torso, mirrorPath(sleeve), cloth);
    const cape =
      'M 200 300 C 172 300 150 310 140 330 C 132 346 130 362 132 374 Q 144 384 158 378 Q 170 390 186 382 Q 193 388 200 384 ' +
      'Q 207 388 214 382 Q 230 390 242 378 Q 256 384 268 374 C 270 362 268 346 260 330 C 250 310 228 300 200 300 Z';
    path(torso, cape, cloth);
    path(torso, 'M 132 374 Q 144 384 158 378 Q 170 390 186 382 Q 193 388 200 384 Q 207 388 214 382 Q 230 390 242 378 Q 256 384 268 374', {
      fill: 'none',
      ...stroke(ORANGE.fill, 2.8),
    });
    path(torso, 'M 140 330 C 152 314 176 306 200 306 C 224 306 248 314 260 330 C 246 322 224 318 200 318 C 176 318 154 322 140 330 Z', { fill: CLOTH.shade, opacity: 0.7 });
    path(torso, 'M 178 304 Q 181 316 189 313 Q 194 322 200 315 Q 206 322 211 313 Q 219 316 222 304 Q 200 296 178 304 Z', cloth);
    makeBow(torso, { cx: 200, cy: 318, s: 10 });
    makeBook(torso, { x: 172, y: 346, w: 56, h: 56 });
    for (const side of [-1, 1] as const) {
      const hand = 'M 167 380 C 160 384 160 398 168 402 C 175 406 184 402 184 394 L 182 382 C 178 377 171 376 167 380 Z';
      path(torso, side < 0 ? hand : mirrorPath(hand), skin);
    }

    // ---------------------------------------------------------------- head (in front)
    const head = g(root);
    path(head, 'M 96 200 C 88 110 136 58 200 58 C 264 58 312 110 304 200 L 290 236 L 110 236 Z', hair);
    path(head, 'M 120 170 C 114 248 146 296 200 310 C 254 296 286 248 280 170 Z', skin);
    path(head, 'M 120 170 L 280 170 L 280 204 Q 240 196 222 214 Q 200 200 178 214 Q 160 196 120 204 Z', { fill: SKIN.shade });

    const features = g(head);
    const p = FACE_PALETTE;
    const eyeL = makeEye(features, defs, { cx: 160, cy: 240, w: 50, h: 52, side: -1, lash: 4.6, p });
    const eyeR = makeEye(features, defs, { cx: 240, cy: 240, w: 50, h: 52, side: 1, lash: 4.6, p });
    path(features, 'M 199 264 L 201 266', { fill: 'none', ...stroke(SKIN.line, 1.6) });
    const mouth = makeMouth(features, defs, { cx: 200, cy: 280, w: 17, p });
    const blushL = makeBlush(features, { cx: 140, cy: 272, rx: 16, p });
    const blushR = makeBlush(features, { cx: 260, cy: 272, rx: 16, p });

    for (const side of [-1, 1] as const) {
      const lockG = g(head);
      springs.push({ el: lockG, pivot: [side < 0 ? 116 : 284, 150], gain: 3, hang: 0.8, stiffness: 45, damping: 5, breeze: 1.2 });
      const lock = 'M 112 140 C 100 190 98 250 104 310 C 107 340 104 366 96 388 Q 104 386 110 380 L 116 392 C 126 360 132 320 130 280 C 128 230 128 180 134 146 Z';
      path(lockG, side < 0 ? lock : mirrorPath(lock), hair);
      const strand = 'M 116 180 C 112 240 114 300 108 360';
      path(lockG, side < 0 ? strand : mirrorPath(strand), { fill: 'none', ...stroke(HAIR.shade, 1.4), opacity: 0.7 });
    }

    const bangs = g(head);
    path(
      bangs,
      'M 104 196 C 98 120 146 72 200 72 C 254 72 302 120 296 196' +
        hairEdge(
          [[296, 196], [282, 224], [270, 192], [254, 216], [238, 186], [220, 208], [204, 184], [190, 204], [174, 184], [158, 214], [142, 190], [124, 222], [104, 196]],
          0.26,
        ) +
        ' Z',
      hair,
    );
    path(bangs, 'M 226 96 Q 236 130 240 168 M 174 96 Q 166 130 164 166 M 266 112 Q 272 140 272 176 M 134 112 Q 128 140 128 176', {
      fill: 'none',
      ...stroke(HAIR.shade, 1.4),
      opacity: 0.7,
    });
    path(bangs, 'M 132 118 Q 164 96 192 96 M 208 96 Q 236 96 268 118', { fill: 'none', stroke: HAIR.light, 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.75 });

    const brows = g(head, { opacity: 0.85 });
    const browL = makeBrow(brows, { cx: 160, cy: 200, w: 30, side: -1, width: 3, p });
    const browR = makeBrow(brows, { cx: 240, cy: 200, w: 30, side: 1, width: 3, p });
    makeFlower(head, { cx: 280, cy: 112, r: 21, rot: 12 });
    const ahoge = g(head);
    springs.push({ el: ahoge, pivot: [202, 60], gain: 5, hang: 0.4, stiffness: 70, damping: 4, breeze: 4 });
    path(ahoge, 'M 196 62 C 182 34 204 16 222 26 C 210 26 202 36 208 62 Z', hair);
    const sweat = makeSweat(head, { x: 290, y: 190, s: 12 });
    const sparkles = makeSparkles(head, [[78, 110, 13], [322, 150, 10], [90, 170, 7]]);

    const hit = path(root, 'M 92 170 C 84 0 316 0 308 170 L 306 450 L 272 470 L 236 520 L 164 520 L 128 470 L 94 450 Z', {
      fill: 'transparent',
      stroke: 'none',
      'pointer-events': 'none',
    });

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
