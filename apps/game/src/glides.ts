import { CLIENT_MESSAGES, islandOfMap, type Language, type Point, type WorldMap } from '@nebotok/core';
import type { WorldRoom } from './connection.ts';
import { el } from './dom.ts';
import { flightScene, landingCard } from './glide-flight.ts';
import { ISLANDS, START_MAP, islandById } from './islands.ts';
import type { RequestPacer } from './request-pacer.ts';
import { chartCard, chartIslands, chartNote, type ChartIsland, type ChartState } from './sky-chart.ts';
import type { SoundPlayer } from './sound.ts';
import type { Speech } from './speech.ts';
import { text } from './strings.ts';

export type GlideOverlay = 'glide';

/**
 * Gliding, for the test hook: the sky chart open from a glide spot (each island as it shows, the
 * one tapped and a locked one that refused), the flight under way (where to, whether it has
 * touched down, whether it is the reduced-motion still, and where the player steers), or the
 * island's card just after landing.
 */
export type TestGlide =
  | { kind: 'chart'; from: string; islands: { id: string; state: ChartState }[]; selected: string | null; refused: string | null }
  | { kind: 'flight'; to: string | null; touchdown: boolean; reducedMotion: boolean; steer: number }
  | { kind: 'landing'; island: string };

export type GlidesOptions = {
  language(): Language;
  /** The map and your own courier's tile on it, once both are known and you are not gliding. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** Your story's flags, as the server last sent them, for which islands are open to you. */
  flags(): readonly string[];
  /** Whether your courier is gliding, as the server last said. */
  gliding(): boolean;
  /** Whether the world is drawn with your courier on the island it is on, with the camera on it. */
  landed(): boolean;
  /** Your courier's avatar, for the flight and the chart's "you are here"; null before it is known. */
  avatar(): string | null;
  requests: RequestPacer;
  speech: Speech;
  sound: Pick<SoundPlayer, 'play'>;
  /** The chart or the flight went up or away, so the page shows another screen and input may change. */
  changed(): void;
};

export type Glides = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Opens the sky chart from the glide spot `glide` the courier stands beside. */
  open(glide: string): void;
  /** Called every frame. */
  frame(): void;
  overlay(): GlideOverlay | null;
  /** Forgets the chart and any flight, as when the world is left. */
  reset(): void;
  snapshot(): { glide: TestGlide | null };
};

/** A glide asked for and not yet under way after this long was refused (the refusal's toast says why), so the flight goes. */
const TAKEOFF_MS = 1_500;
/** After landing, the flight waits this long at most for the island's map to be drawn before it goes anyway. */
const TOUCHDOWN_MAX_MS = 5_000;
/** The flight fades into the world over this long. */
const FADE_MS = 400;
/** The island's card shows over the world this long after landing, fade included. */
const LANDING_MS = 3_500;
/** The island's card fades out over its last this long. */
const LEAVE_MS = 500;
/** How much of the gap to where the player steers the glider closes each frame. */
const STEER_EASE = 0.12;

type Flight = {
  readonly to: string | null;
  readonly startedAt: number;
  readonly reduced: boolean;
  /** The server has said the courier is gliding. */
  airborne: boolean;
  /** When the server said it landed, or null while in the air. */
  touchdownAt: number | null;
  /** Frames the world has been drawn on the island landed on; the flight goes once the camera has had one to settle. */
  drawnFrames: number;
};

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (value: number) => Math.max(-1, Math.min(1, value));

/**
 * Gliding between islands (docs/design.md, "Islands"; docs/protocol.md, "Islands and gliding").
 * Using a glide spot opens the sky chart (`sky-chart.ts`); its check sends `glide.start` and the
 * flight (`glide-flight.ts`) covers the world at once, so the island swap and the camera's jump
 * to the landing happen out of sight. It plays until the server lands the courier and the page has
 * drawn the new island, then fades into the world as the island's card shows. A refused glide
 * never takes off, and the refusal's toast says why.
 */
export function createGlides(root: HTMLElement, landingRoot: HTMLElement, options: GlidesOptions): Glides {
  let room: WorldRoom | null = null;
  let picking: string | null = null;
  let selected: string | null = null;
  let refused: { island: string; count: number } | null = null;
  let flight: Flight | null = null;
  let fadingUntil = 0;
  let landing: { island: string; until: number } | null = null;
  let steer = { at: 0, target: 0 };
  let up = false;
  let key = '';
  let landingKey = '';

  const reaches = (from: string): readonly string[] => options.standing()?.map.glides[from]?.reaches ?? [];
  const chart = (from: string): ChartIsland[] => chartIslands(ISLANDS, START_MAP, { here: options.standing()?.map.id ?? '', reaches: reaches(from), flags: options.flags() });
  const overlay = (): GlideOverlay | null => (picking !== null || flight !== null ? 'glide' : null);

  /** Tells the page when the chart or the flight goes up or away. */
  function settle() {
    const now = overlay() !== null;
    if (now === up) return;
    up = now;
    options.changed();
  }

  function close() {
    picking = null;
    selected = null;
    refused = null;
    settle();
    draw(performance.now());
  }

  function select(island: string) {
    if (picking === null) return;
    const chosen = chart(picking).find((each) => each.island.id === island);
    if (!chosen) return;
    selected = island;
    refused = chosen.state === 'locked' ? { island, count: (refused?.count ?? 0) + 1 } : null;
    options.speech.onHint(chartNote(chosen, options.language()));
    draw(performance.now());
  }

  function go() {
    const at = room;
    if (picking === null || selected === null || !at) return;
    const to = selected;
    if (chart(picking).find((each) => each.island.id === to)?.state !== 'open') return;
    options.requests.send(() => at.send(CLIENT_MESSAGES.glideStart, { to }));
    options.sound.play('glide.start');
    options.sound.play('glide.wind');
    picking = null;
    selected = null;
    refused = null;
    takeOff(to, performance.now());
  }

  function takeOff(to: string | null, now: number) {
    flight = { to, startedAt: now, reduced: reducedMotion(), airborne: false, touchdownAt: null, drawnFrames: 0 };
    steer = { at: 0, target: 0 };
    fadingUntil = 0;
    settle();
    draw(now);
  }

  /** The flight goes and fades into the world, where the island landed on shows its card. */
  function arrive(now: number) {
    flight = null;
    fadingUntil = now + FADE_MS;
    const map = options.standing()?.map.id;
    const island = map === undefined ? undefined : islandOfMap(ISLANDS, map);
    landing = island ? { island: island.id, until: now + LANDING_MS } : null;
    if (island) options.speech.onHint(island.name[options.language()]);
    settle();
  }

  /** Follows the server's word on the flight: under way, landed, then the island drawn. */
  function fly(now: number) {
    const gliding = options.gliding();
    if (flight === null) {
      // Under way without this page asking, as after a reload mid-glide.
      if (gliding) takeOff(null, now);
      return;
    }
    if (gliding) flight.airborne = true;
    else if (!flight.airborne) {
      if (now - flight.startedAt > TAKEOFF_MS) {
        flight = null;
        settle();
      }
      return;
    } else if (flight.touchdownAt === null) {
      flight.touchdownAt = now;
      options.sound.play('glide.land');
    }
    if (flight.touchdownAt === null) return;
    if (options.landed()) flight.drawnFrames += 1;
    if (flight.drawnFrames >= 2 || now - flight.touchdownAt > TOUCHDOWN_MAX_MS) arrive(now);
  }

  function drawChart(from: string, language: Language) {
    const islands = chart(from);
    const avatar = options.avatar();
    const next = JSON.stringify(['chart', language, from, islands.map(({ island, state }) => [island.id, state]), selected, refused, avatar]);
    if (next === key) return;
    key = next;
    root.dataset.kind = 'chart';
    root.classList.remove('touchdown', 'fading', 'still');
    root.setAttribute('aria-label', text('glide.title', language));
    const card = chartCard(
      { islands, selected, refused: refused?.island ?? null, avatar, language },
      { select, go, close, canSay: (words) => options.speech.has(null, words), say: (words) => options.speech.say(null, words) },
    );
    root.replaceChildren(el('div', { className: 'chart-card' }, card));
    const focus = root.querySelector<HTMLElement>('.chart-go:not(:disabled)') ?? root.querySelector<HTMLElement>(`.chart-island[data-island="${selected ?? ''}"]`) ?? root.querySelector<HTMLElement>('.chart-island[data-state="open"]');
    focus?.focus({ preventScroll: true });
  }

  function drawFlight(shown: Flight, language: Language) {
    const next = JSON.stringify(['flight', language, shown.to, shown.startedAt, options.avatar()]);
    if (next !== key) {
      key = next;
      root.dataset.kind = 'flight';
      root.classList.remove('fading');
      root.classList.toggle('still', shown.reduced);
      root.setAttribute('aria-label', text('glide.gliding', language));
      root.replaceChildren(...flightScene({ to: shown.to === null ? null : (islandById(shown.to) ?? null), avatar: options.avatar(), language }));
    }
    root.classList.toggle('touchdown', shown.touchdownAt !== null);
    steer.at += (steer.target - steer.at) * STEER_EASE;
    root.style.setProperty('--steer', steer.at.toFixed(3));
  }

  function drawLanding(now: number, language: Language) {
    const shown = landing !== null && now < landing.until ? islandById(landing.island) : undefined;
    landingRoot.hidden = shown === undefined;
    landingRoot.classList.toggle('leaving', landing !== null && now > landing.until - LEAVE_MS);
    const next = shown ? JSON.stringify([shown.id, language, landing?.until]) : '';
    if (next === landingKey) return;
    landingKey = next;
    if (!shown) return landingRoot.replaceChildren();
    landingRoot.replaceChildren(...landingCard(shown, language));
  }

  function draw(now: number) {
    const language = options.language();
    const fading = flight === null && picking === null && now < fadingUntil;
    root.hidden = picking === null && flight === null && !fading;
    if (picking !== null) drawChart(picking, language);
    else if (flight !== null) drawFlight(flight, language);
    else if (fading) root.classList.add('fading');
    else if (key !== '') {
      key = '';
      root.replaceChildren();
    }
    drawLanding(now, language);
  }

  /** Steers the glider up or down towards where the player touches, just for fun. */
  function steerTo(event: PointerEvent) {
    if (flight === null || flight.reduced || flight.touchdownAt !== null) return;
    const box = root.getBoundingClientRect();
    steer.target = clamp(((event.clientY - box.top) / Math.max(1, box.height)) * 2 - 1);
  }
  root.addEventListener('pointerdown', steerTo);
  root.addEventListener('pointermove', (event) => {
    if (event.buttons !== 0 || event.pointerType === 'touch') steerTo(event);
  });

  window.addEventListener('keydown', (event) => {
    if (event.repeat && event.code === 'Escape') return;
    if (picking !== null && event.code === 'Escape') {
      event.preventDefault();
      close();
    } else if (flight !== null && !flight.reduced && (event.code === 'ArrowUp' || event.code === 'ArrowDown')) {
      event.preventDefault();
      steer.target = clamp(steer.target + (event.code === 'ArrowUp' ? -0.5 : 0.5));
    }
  });

  return {
    joined: (joined) => {
      room = joined;
      return () => {
        if (room === joined) room = null;
        close();
      };
    },
    open: (glide) => {
      if (!room || options.gliding() || flight !== null || reaches(glide).length === 0) return;
      picking = glide;
      selected = null;
      refused = null;
      settle();
      // At once rather than on the next frame, so a quick second tap never lands on a chart not drawn yet.
      draw(performance.now());
      options.speech.onHint(text('glide.pick', options.language()));
    },
    frame: () => {
      // The page's clock rather than the frame's, which a slow page's game loop holds back, so the flight and the test hook agree.
      const now = performance.now();
      // A chart for a glide spot the courier no longer stands by, as after a battle or a drop, goes.
      if (picking !== null && (options.gliding() || reaches(picking).length === 0)) {
        picking = null;
        selected = null;
        refused = null;
      }
      fly(now);
      settle();
      draw(now);
    },
    overlay,
    reset: () => {
      flight = null;
      landing = null;
      fadingUntil = 0;
      close();
    },
    snapshot: () => {
      const now = performance.now();
      if (picking !== null) {
        return { glide: { kind: 'chart', from: picking, islands: chart(picking).map(({ island, state }) => ({ id: island.id, state })), selected, refused: refused?.island ?? null } };
      }
      if (flight !== null) return { glide: { kind: 'flight', to: flight.to, touchdown: flight.touchdownAt !== null, reducedMotion: flight.reduced, steer: Math.round(steer.target * 100) / 100 } };
      return { glide: landing !== null && now < landing.until ? { kind: 'landing', island: landing.island } : null };
    },
  };
}
