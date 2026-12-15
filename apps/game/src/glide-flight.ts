import { GLIDE_MS, spriteFor, type Island, type Language } from '@nebotok/core';
import { el } from './dom.ts';
import { pictureIcon, spriteIcon } from './pictures.ts';
import { spriteCanvas } from './skill-games/mini-game.ts';
import { text } from './strings.ts';

/**
 * The glide itself (docs/design.md, "Islands"): the courier hangs under the glider over clouds
 * scrolling past, the island it flies to growing ahead, for GLIDE_MS; then a short touchdown and
 * the island's picture and name over the world for a moment. All of it is HTML moved by CSS, so
 * players who ask for reduced motion see a still that fades in and out instead.
 */

/** The cloud the story cue draws, reused as the sky's clouds. */
const CLOUD = 'effects/storm-glimpse-cloud';

/** A cloud picture, `widthPx` wide and half as tall, like its sprite. */
export function cloudPicture(className: string, widthPx: number): HTMLCanvasElement {
  const canvas = spriteCanvas(CLOUD, 'puff', `picture ${className}`);
  canvas.style.width = `${widthPx}px`;
  canvas.style.height = `${widthPx / 2}px`;
  return canvas;
}

/** The clouds that scroll past: each one's height on the screen, its size and when it starts, as a share of its pass. */
const CLOUDS: readonly { readonly top: number; readonly width: number; readonly lag: number }[] = [
  { top: 8, width: 256, lag: 0 },
  { top: 26, width: 192, lag: 0.55 },
  { top: 48, width: 320, lag: 0.25 },
  { top: 66, width: 192, lag: 0.8 },
  { top: 80, width: 256, lag: 0.4 },
];

export type FlightView = {
  /** The island flown to, when this page asked for the glide; null when it only saw it under way. */
  readonly to: Island | null;
  readonly avatar: string | null;
  readonly language: Language;
};

/** The flight's picture: the sky with its clouds, the island ahead, the courier under the glider, and a line saying where to. */
export function flightScene({ to, avatar, language }: FlightView): Node[] {
  const clouds = CLOUDS.map(({ top, width, lag }) => {
    const cloud = cloudPicture('flight-cloud', width);
    cloud.style.top = `${top}%`;
    cloud.style.setProperty('--lag', String(lag));
    return cloud;
  });
  const glider = el('div', { className: 'flight-glider' }, [
    pictureIcon('glide', 96, { className: 'flight-wing' }),
    ...(avatar === null ? [] : [spriteIcon(spriteFor.avatar(avatar), 64, { className: 'flight-courier', frame: 'right-stand' })]),
  ]);
  const goal = el('div', { className: 'flight-goal' }, to ? [pictureIcon(to.picture, 64)] : []);
  const line = el('p', { className: 'flight-line', attrs: { role: 'status' } }, [
    ...(to ? [pictureIcon(to.picture, 32)] : []),
    el('span', { text: to ? `${text('glide.gliding', language)} ${to.name[language]}` : text('glide.gliding', language) }),
  ]);
  const sky = el('div', { className: 'flight-sky' }, [...clouds, goal, glider]);
  sky.style.setProperty('--glide-ms', `${GLIDE_MS}ms`);
  return [sky, line];
}

/** The card over the world just after landing: the island's picture and name. */
export function landingCard(island: Island, language: Language): Node[] {
  return [pictureIcon(island.picture, 64, { className: 'landing-picture' }), el('p', { className: 'landing-name', text: island.name[language] })];
}
