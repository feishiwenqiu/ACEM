// Fixed lines for greetings, taps and idle moments: instant, free, and they work without a chat model.
// Tone follows claude-lady/persona: composed and courteous, addressing the user as 主人.

import type { Emotion } from './env';

export interface Line {
  text: string;
  emotion: Emotion;
}

const pick = <T>(list: T[], avoid?: T): T => {
  const pool = list.length > 1 && avoid !== undefined ? list.filter((x) => x !== avoid) : list;
  return pool[Math.floor(Math.random() * pool.length)];
};

export function greetingLine(now = new Date()): Line {
  const h = now.getHours();
  if (h >= 5 && h < 11) return { text: '主人，早上好。今天也请容许我在一旁陪伴。', emotion: 'pleased' };
  if (h >= 11 && h < 13) return { text: '主人，午安。忙碌之余，也请记得按时用餐。', emotion: 'composed' };
  if (h >= 13 && h < 18) return { text: '主人，下午好。若有需要，随时吩咐。', emotion: 'composed' };
  if (h >= 18 && h < 23) return { text: '主人，晚上好。今天辛苦了。', emotion: 'pleased' };
  return { text: '主人，夜已深了。请不要太勉强自己。', emotion: 'concerned' };
}

const TAP: Line[] = [
  { text: '主人，有何吩咐？', emotion: 'composed' },
  { text: '嗯？我在听。', emotion: 'composed' },
  { text: '请您温柔一些。', emotion: 'surprised' },
  { text: '主人今天看起来精神不错。', emotion: 'pleased' },
  { text: '需要我陪您理一理思路吗？', emotion: 'composed' },
];

const IDLE: Line[] = [
  { text: '主人，已经专注了好一阵子，不妨起身活动一下。', emotion: 'concerned' },
  { text: '喝口水吧，主人。适当休息，效率反而更高。', emotion: 'concerned' },
  { text: '若遇到难题，不妨与我说说。', emotion: 'composed' },
  { text: '窗外的天色，主人留意过了吗？', emotion: 'pleased' },
];

let lastTap: Line | undefined;
let lastIdle: Line | undefined;

export function tapLine(): Line {
  lastTap = pick(TAP, lastTap);
  return lastTap;
}

export function idleLine(): Line {
  lastIdle = pick(IDLE, lastIdle);
  return lastIdle;
}
