import { islandOpen, spriteFor, type ChartPlace, type Island, type Language } from '@nebotok/core';
import { el, pictureButton } from './dom.ts';
import { cloudPicture } from './glide-flight.ts';
import { pictureIcon, spriteIcon } from './pictures.ts';
import { speakerButton } from './speaker-button.ts';
import { text } from './strings.ts';

/**
 * The sky chart (docs/design.md, "Islands"): a picture map of every island, which a glide spot
 * opens. Each island is a big picture button with its name where world.json's `chart` puts it,
 * with your own island marked by your courier. Tapping one says what it is below the map; the big
 * check glides there when the spot reaches it and the story has opened it.
 */

/**
 * How an island shows on the chart: your own (`here`), one this glide spot flies to (`open`),
 * one the story has not opened yet (`locked`), or one open to you that another island's glide
 * spot flies to (`far`).
 */
export type ChartState = 'here' | 'open' | 'locked' | 'far';

export type ChartIsland = { readonly island: Island; readonly state: ChartState; readonly place: ChartPlace };

/** How far from the middle, in percent of the chart, an island without a `chart` place sits. */
const RING = 34;

/**
 * Where `island` sits on the chart: its `chart` place, else the middle for the start island and a
 * place on a ring around it for the others, in world.json's order clockwise from the top.
 */
export function chartPlace(islands: readonly Island[], startMap: string, island: Island): ChartPlace {
  if (island.chart) return island.chart;
  if (island.map === startMap) return { x: 50, y: 50 };
  const others = islands.filter((each) => each.map !== startMap);
  const turn = (others.indexOf(island) / others.length) * 2 * Math.PI;
  return { x: Math.round(50 + RING * Math.sin(turn)), y: Math.round(50 - RING * Math.cos(turn)) };
}

/** Where a chart is opened: the map the courier stands on, the islands its glide spot reaches, and the story's flags. */
export type ChartFrom = { readonly here: string; readonly reaches: readonly string[]; readonly flags: readonly string[] };

/** Every island on the chart, in world.json's order, with how it shows from where the chart was opened. */
export function chartIslands(islands: readonly Island[], startMap: string, from: ChartFrom): ChartIsland[] {
  return islands.map((island) => ({ island, place: chartPlace(islands, startMap, island), state: chartState(island, from) }));
}

function chartState(island: Island, { here, reaches, flags }: ChartFrom): ChartState {
  if (island.map === here) return 'here';
  if (!islandOpen(island, flags)) return 'locked';
  return reaches.includes(island.id) ? 'open' : 'far';
}

/** What the chart says under the map of the island tapped: its name, or why it cannot be flown to from here (a locked island's hint). */
export function chartNote({ island, state }: ChartIsland, language: Language): string {
  if (state === 'here') return text('glide.here', language);
  if (state === 'far') return text('glide.far', language);
  if (state === 'locked') return island.hint?.[language] ?? text('glide.locked', language);
  return island.name[language];
}

export type ChartView = {
  readonly islands: readonly ChartIsland[];
  readonly selected: string | null;
  /** The locked island just tapped, which shakes its head. */
  readonly refused: string | null;
  /** Your courier's avatar, which marks your own island; null before it is known. */
  readonly avatar: string | null;
  readonly language: Language;
};

export type ChartActions = {
  select(island: string): void;
  go(): void;
  close(): void;
  /** Reads `words` aloud, setting or not, when it has a clip; returns false when it has none. */
  canSay(words: string): boolean;
  say(words: string): void;
};

const SVG = 'http://www.w3.org/2000/svg';

/** Dashed lines from your island to each one this glide spot flies to. */
function routes(islands: readonly ChartIsland[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'chart-routes');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const here = islands.find((each) => each.state === 'here');
  for (const to of here ? islands.filter((each) => each.state === 'open') : []) {
    const line = document.createElementNS(SVG, 'line');
    line.setAttribute('x1', String(here!.place.x));
    line.setAttribute('y1', String(here!.place.y));
    line.setAttribute('x2', String(to.place.x));
    line.setAttribute('y2', String(to.place.y));
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(line);
  }
  return svg;
}

function islandButton(each: ChartIsland, view: ChartView, actions: ChartActions): HTMLButtonElement {
  const { island, state, place } = each;
  const name = island.name[view.language];
  const label = state === 'locked' ? `${name}: ${text('glide.locked', view.language)}` : state === 'here' ? `${name}: ${text('glide.here', view.language)}` : name;
  const made = el('button', { className: 'chart-island', attrs: { type: 'button', 'aria-label': label, 'aria-pressed': String(view.selected === island.id) } }, [
    el('span', { className: 'chart-island-picture' }, [
      pictureIcon(island.picture, 64),
      ...(state === 'locked' ? [pictureIcon('lock', 32, { className: 'chart-lock' })] : []),
      ...(state === 'here' && view.avatar !== null ? [spriteIcon(spriteFor.avatar(view.avatar), 32, { className: 'chart-here', frame: 'down-stand' })] : []),
    ]),
    el('span', { className: 'chart-island-name', text: name, attrs: { 'aria-hidden': 'true' } }),
  ]);
  made.dataset.island = island.id;
  made.dataset.state = state;
  made.style.left = `${place.x}%`;
  made.style.top = `${place.y}%`;
  if (view.refused === island.id) made.classList.add('refused');
  made.addEventListener('click', () => actions.select(island.id));
  return made;
}

/** The line under the map: the island tapped, its picture and what the chart says of it, or how to start. */
function note(view: ChartView, actions: ChartActions): HTMLElement {
  const chosen = view.islands.find((each) => each.island.id === view.selected);
  const words = chosen ? chartNote(chosen, view.language) : text('glide.pick', view.language);
  const picture = chosen
    ? el('span', { className: 'chart-note-picture' }, [pictureIcon(chosen.island.picture, 48), ...(chosen.state === 'locked' ? [pictureIcon('lock', 32, { className: 'chart-lock' })] : [])])
    : el('span', { className: 'chart-note-picture' }, [pictureIcon('glide', 48)]);
  const made = el('div', { className: 'chart-note', attrs: { role: 'status' } }, [
    picture,
    el('p', { className: 'chart-note-words', text: words }),
    ...(actions.canSay(words) ? [speakerButton('chart-speaker', text('speech.play', view.language), () => actions.say(words))] : []),
  ]);
  if (chosen) made.dataset.state = chosen.state;
  if (chosen && view.refused === chosen.island.id) made.classList.add('refused');
  return made;
}

/** The chart's card: its title, the map, the line about the island tapped, and close and go. */
export function chartCard(view: ChartView, actions: ChartActions): Node[] {
  const chosen = view.islands.find((each) => each.island.id === view.selected);
  const go = pictureButton('primary chart-go', pictureIcon('check', 32), text('glide.go', view.language), () => actions.go());
  go.disabled = chosen?.state !== 'open';
  return [
    el('h2', { className: 'chart-title', text: text('glide.title', view.language) }),
    el('div', { className: 'chart-map' }, [
      routes(view.islands),
      cloudPicture('chart-cloud chart-cloud-a', 192),
      cloudPicture('chart-cloud chart-cloud-b', 128),
      ...view.islands.map((each) => islandButton(each, view, actions)),
    ]),
    note(view, actions),
    el('div', { className: 'chart-actions' }, [pictureButton('secondary chart-close glide-close', pictureIcon('cross', 32), text('glide.close', view.language), () => actions.close()), go]),
  ];
}
