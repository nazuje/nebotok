import { CLIENT_MESSAGES, islandOpen, SERVER_MESSAGES, StormsFile, type GreatView, type Language, type Point, type Refused, type StormEndedMessage, type StormRewardMessage, type StringId, type WorldMap } from '@nebotok/core';
import storms from '../../../content/storms.json';
import type { StormState } from '../../server/src/world-state.ts';
import type { WorldRoom } from './connection.ts';
import { el, pictureButton } from './dom.ts';
import { GreatSky, type DrawnGreatSky } from './great-storm-scene.ts';
import {
  edgeArrow,
  GREAT,
  greatCompass,
  greatHeard,
  greatLine,
  greatMeter,
  greatPicture,
  greatSaid,
  greatShown,
  nearestShrine,
  nearestSpot,
  nudgeToward,
  questsHeld,
  shownBeacon,
  shownSpots,
  stormCallers,
  viewOf,
  type EdgeArrow,
  type GreatCompass,
  type GreatFacts,
  type GreatSaid,
  type GreatSeen,
  type ScreenBox,
  type Sharing,
  type ShownSpot,
} from './great-storm-model.ts';
import { islandById } from './islands.ts';
import { pictureIcon } from './pictures.ts';
import type { NewsLines, NewsPicture, NewsSaid } from './quest-toast.ts';
import type { RequestPacer } from './request-pacer.ts';
import type { SoundPlayer } from './sound.ts';
import { greatSound } from './sounds-world.ts';
import type { Speech } from './speech.ts';
import { STORY } from './story-content.ts';
import { shownWisps, stormRewardLines, stormThanks, stormTile, stormWay, wispToPop, type ShownWisp, type StormShown } from './storm-event-model.ts';
import { format, text } from './strings.ts';
import type { HeadMark } from './talk.ts';
import type { WorldScene } from './world-scene.ts';
import { TILE } from './zoom.ts';

const STORMS = StormsFile.parse(storms);
/** A second tap on the same wisp this soon is not asked again: the first ask is still on its way. */
const ASK_AGAIN_MS = 1_000;
/** The bell's ringers: their turn-in mark hides while the great storm they called is over your island. */
const CALLERS = stormCallers(STORY.quests.values());
/**
 * Where a lit spot counts as on screen, in CSS pixels from the page's edges: under the storm's
 * card, and clear of the compass and bubble buttons down the right and the screen's edges.
 */
const SAFE = { side: 16, right: 96, bottom: 24 } as const;

/** The great storm as this page shows it, for the test hook. */
export type TestGreatStorm = {
  shown: StormShown;
  view: GreatView;
  island: string | null;
  stage: string;
  calm: number;
  mark: number;
  target: number;
  secondsLeft: number;
  helpers: number;
  wisps: ShownWisp[];
  spots: ShownSpot[];
  /** The lit spot the arrow and the compass point at, in the eye. */
  nearest: Point | null;
  /** How full the meter's bar is, in percent of this stage's own part. */
  meter: number;
  /** How far the camera is moved off your courier to keep the lit spot on screen, in world pixels. */
  nudge: Point;
  /** Quest news waits while the storm arrives and is calmed over your island. */
  questsHeld: boolean;
  /** Your own island's shrine light this stage, null on the storm's island or with none. */
  beacon: boolean | null;
  beams: number;
  /** Where the compass points instead of the story's goal, or null. */
  compass: GreatCompass | null;
  /** The glide spot "Show the way" points at, and the shrine "Walk to the shrine" walks to, while the banner shows. */
  way: Point | null;
  shrine: Point | null;
  panel: boolean;
  sky: DrawnGreatSky;
  /** The storm band is the light, fluffy one of a courier who made friends with Oblakojed. */
  friendlyBand: boolean;
  ended: StormEndedMessage | null;
  rewards: number;
};

export type GreatStormOptions = {
  scene: WorldScene;
  language(): Language;
  /** The map and your own courier's tile on it, once both are known and you are not gliding. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** Your courier's tile as this page predicts it. */
  tile(): Point | null;
  /** Your own courier's id and every other courier on your island, so a lit spot someone else stands on is not the one to walk to. */
  sharing(): Sharing;
  /** Your story's flags, as the server last sent them. */
  flags(): readonly string[];
  requests: RequestPacer;
  sound: Pick<SoundPlayer, 'play'>;
  speech: Pick<Speech, 'onHint'>;
  toast(id: StringId): void;
  /** Reward news for the quest toast's queue, in words and a picture, and the sound it plays and the line read aloud then. */
  news(lines: NewsLines, picture: NewsPicture, sound: string, said: NewsSaid): void;
  /** Shows the player a tile on the map. */
  lookAt(tile: Point): void;
  /** Walks your courier to a tile, as a tap on it does. */
  walkTo(tile: Point): void;
};

export type GreatStorm = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Called every frame: draws the great storm from the room's state. */
  frame(): void;
  /** A tap on `tile` that pops a wisp beside your courier; true when it did, so the tap walks nowhere. */
  tapped(tile: Point): boolean;
  /** Whether a tap on `tile` is the storm's, a wisp or a lit spot being there over your island, so it opens no courier's card. */
  claims(tile: Point): boolean;
  /** Whether `npc`'s head `mark` hides now: the bell's turn-in mark, while the great storm is over your island. */
  hidesMark(npc: string, mark: HeadMark): boolean;
  /** Whether quest news waits now, while the storm arrives over your island and once it is calmed there. */
  holdsQuests(): boolean;
  /** Where the compass points while the great storm needs you somewhere, or null for the story's goal. */
  compass(): GreatCompass | null;
  /** Forgets everything, as when the world is left. */
  reset(): void;
  snapshot(): { greatStorm: TestGreatStorm };
};

/** The room's great storm, copied out of its state; null before the state has one and for an ordinary storm. */
function factsOf(room: WorldRoom | null): GreatFacts | null {
  const storm = room?.state?.storm;
  if (!storm || storm.kind !== 'great') return null;
  const wisps: StormState['wisps'] | undefined = storm.wisps;
  const spots: StormState['spots'] | undefined = storm.spots;
  const beacons: StormState['beacons'] | undefined = storm.beacons;
  const { kind, island, map, phase, calm, target, secondsLeft, helpers, mark, beams } = storm;
  const stage = storm.stage === 'wisps' || storm.stage === 'eye' ? storm.stage : '';
  return { kind, island, map, phase, calm, target, secondsLeft, helpers, wisps: shownWisps(wisps), stage, mark, spots: shownSpots(spots), beacon: shownBeacon(beacons), beams };
}

const seenOf = (shown: StormShown, storm: GreatFacts | null): GreatSeen => ({
  shown,
  stage: storm?.stage ?? '',
  wisps: storm?.wisps ?? [],
  spots: storm?.spots ?? [],
  beacon: storm?.beacon ?? null,
  beams: storm?.beams ?? 0,
});

/**
 * The meter, without numbers: the stage's picture, a bar the stage fills from empty, and what comes
 * when it is full. A wisp's bar leads to the eye, the eye's to a rainbow.
 */
function meter(storm: GreatFacts, language: Language): HTMLElement {
  const eye = storm.stage === 'eye';
  const full = greatMeter(storm);
  const fill = el('span', { className: 'great-meter-fill' });
  fill.style.width = `${full}%`;
  const bar = el('div', { className: 'great-meter-bar', attrs: { role: 'progressbar', 'aria-label': text('greatStorm.meter', language), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(full) } }, [fill]);
  return el('div', { className: 'storm-meter great-meter', attrs: { 'data-stage': eye ? 'eye' : 'wisps' } }, [pictureIcon(eye ? 'storm-eye' : 'storm-wisp', 24), bar, pictureIcon(eye ? 'rainbow' : 'storm-eye', 32)]);
}

/** The card on the storm's island: what to do now, the meter, the shrine light that came, and the gust rule. */
function hereCard(storm: GreatFacts, view: GreatView, language: Language): Node[] {
  const eye = storm.stage === 'eye';
  const line = text(greatLine(eye ? 'eye' : 'arrive', view), language);
  const lines: Node[] = [
    el('div', { className: 'storm-event-head' }, [pictureIcon(eye ? 'storm-eye' : greatPicture(view), 40), el('p', { className: 'storm-event-line', text: line, attrs: { role: 'status' } })]),
    meter(storm, language),
  ];
  if (storm.beams > 0) lines.push(el('p', { className: 'storm-event-line storm-event-gust great-storm-beams' }, [pictureIcon('light-beam', 24), el('span', { text: format('greatStorm.beams', language, { beams: storm.beams }) })]));
  if (!eye && storm.wisps.some((wisp) => wisp.gust)) lines.push(el('p', { className: 'storm-event-line storm-event-gust' }, [pictureIcon('storm-gust', 24), el('span', { text: text('stormEvent.gust', language) })]));
  return lines;
}

/** How it ended on your island: Oblakojed calm with a rainbow, or gone to sleep for now. */
function endingCard(kind: 'calmed' | 'drifted', view: GreatView, language: Language): Node[] {
  const line = text(greatLine(kind, view), language);
  return [el('div', { className: 'storm-event-head' }, [pictureIcon(kind === 'calmed' ? 'rainbow' : 'clock', 48), el('p', { className: 'storm-event-line', text: line, attrs: { role: 'status' } })])];
}

/**
 * The great storm (docs/design.md, "The great storm"; docs/protocol.md, "The great storm"). The
 * room's state shows it for everyone, each courier in their own view (`viewOf`). On its island the
 * sky darkens (`GreatSky`), Oblakojed drifts in, and the meter fills in two parts: wisps are popped
 * as in an ordinary storm up to the notch, then the eye opens and couriers stand in its lit spots,
 * the compass and an arrow pointing at the nearest. On other islands a banner says where it is and
 * sends couriers to their glowing shrine with one tap, then the way there once its light has gone.
 * Calmed or drifted, the ending plays by itself; each helper gets a reward card. With "Read to me"
 * on, every moment's line is read aloud (`greatSaid`).
 */
export function createGreatStorm(root: HTMLElement, options: GreatStormOptions): GreatStorm {
  const sky = new GreatSky(options.scene);
  let room: WorldRoom | null = null;
  let facts: GreatFacts | null = null;
  let shown: StormShown = 'none';
  let view: GreatView = 'swirl';
  let way: Point | null = null;
  let shrine: Point | null = null;
  let compass: GreatCompass | null = null;
  let nearest: ShownSpot | null = null;
  /** The banner was hidden; it stays hidden until this storm is over or you reach it. */
  let hidden = false;
  let asked: { readonly wisp: ShownWisp; readonly at: number } | null = null;
  let ended: StormEndedMessage | null = null;
  let rewards = 0;
  let key = '';
  let gustTold = false;
  let helped = false;
  /** When the storm last came over your island, and when it was calmed there, for holding quest news. */
  let hereSince: number | null = null;
  let calmedAt: number | null = null;
  let nudge: Point = { x: 0, y: 0 };
  /** How far down the page the storm's card reaches, as last seen showing. */
  let cardBottom = 0;

  const canGo = (island: string): boolean => {
    const flags = options.flags();
    const at = islandById(island);
    return flags.includes(STORMS.unlockFlag) && at !== undefined && islandOpen(at, flags);
  };

  function refused(message: Refused) {
    if (message.request !== CLIENT_MESSAGES.stormPop || !asked) return;
    if (message.reason === 'notNow' && asked.wisp.gust && facts?.stage === 'wisps') {
      options.toast('stormEvent.needTwo');
      options.speech.onHint(text('stormEvent.needTwo', options.language()));
    }
    asked = null;
  }

  function reward(message: StormRewardMessage) {
    if (message.kind !== 'great') return;
    rewards += 1;
    options.news(
      (language) => stormRewardLines(message, language),
      () => pictureIcon('rainbow', 48),
      'world.item',
      (language) => text(stormThanks(message.kind), language),
    );
  }

  /** Reads `said` aloud, one line after another; the storm elsewhere says the island's name first. */
  function speak(said: readonly GreatSaid[]) {
    const language = options.language();
    const name = said.includes('far') && facts ? islandById(facts.island)?.name[language] : undefined;
    const [first, ...then] = [...(name === undefined ? [] : [name]), ...said.map((each) => text(greatLine(each, view), language))];
    if (first !== undefined) options.speech.onHint(first, then);
  }

  function banner(storm: GreatFacts, language: Language): Node[] {
    const island = islandById(storm.island);
    const words = el('p', { className: 'storm-event-line', text: `${format('greatStorm.elsewhere', language, { island: island?.name[language] ?? storm.island })} ${text('greatStorm.far', language)}`, attrs: { role: 'status' } });
    const sent = storm.beacon !== false;
    const light = el('p', { className: 'storm-event-line storm-event-gust great-storm-light' }, [pictureIcon(sent ? 'light-beam' : 'shrine-light', 24), el('span', { text: text(sent ? 'greatStorm.lightSent' : 'greatStorm.shrine', language) })]);
    const buttons: Node[] = [];
    const to = shrine;
    const there = way;
    if (!sent && to) buttons.push(pictureButton('primary great-storm-shrine', pictureIcon('shrine-light', 32), text('greatStorm.walkShrine', language), () => options.walkTo(to)));
    else if (there) buttons.push(pictureButton('primary storm-event-way', pictureIcon('glide', 32), text('stormEvent.way', language), () => options.lookAt(there)));
    buttons.push(
      pictureButton('secondary storm-event-close', pictureIcon('cross', 24), text('stormEvent.hide', language), () => {
        hidden = true;
        draw();
      }),
    );
    const head = el('div', { className: 'storm-event-head' }, [pictureIcon(greatPicture(view), 40), ...(island ? [pictureIcon(island.picture, 40)] : []), words]);
    return [head, ...(storm.beacon === null ? [] : [light]), el('div', { className: 'storm-event-buttons' }, buttons)];
  }

  const panelShown = (): boolean => shown !== 'none' && !(shown === 'elsewhere' && hidden);

  function draw() {
    const language = options.language();
    const storm = facts;
    const visible = panelShown() && storm !== null;
    root.hidden = !visible;
    const gust = storm?.wisps.some((wisp) => wisp.gust) ?? false;
    const next = JSON.stringify(visible && storm ? [language, shown, view, storm.island, storm.stage, storm.calm, storm.target, storm.mark, storm.beacon, storm.beams, gust, way, shrine] : null);
    if (next === key) return;
    key = next;
    if (!visible || !storm) return root.replaceChildren();
    root.dataset.shown = shown;
    root.dataset.view = view;
    const card = shown === 'here' ? hereCard(storm, view, language) : shown === 'elsewhere' ? banner(storm, language) : endingCard(shown === 'calmed' ? 'calmed' : 'drifted', view, language);
    root.replaceChildren(el('div', { className: 'storm-event-card great-storm-card' }, card));
  }

  function look() {
    const before = seenOf(shown, facts);
    const standing = options.standing();
    facts = factsOf(room);
    view = viewOf(options.flags());
    shown = greatShown(facts, standing?.map.id ?? null, facts !== null && canGo(facts.island));
    if (shown !== 'elsewhere') hidden = false;
    const from = standing ? { map: standing.map, tile: options.tile() ?? standing.tile } : null;
    way = shown === 'elsewhere' && from && facts ? stormWay(from.map, facts.island, from.tile) : null;
    shrine = shown === 'elsewhere' && from ? nearestShrine(from.map, from.tile) : null;
    const sharing = options.sharing();
    compass = greatCompass(facts, shown, from, sharing);
    nearest = shown === 'here' && facts?.stage === 'eye' ? nearestSpot(facts.spots, from?.tile ?? null, sharing) : null;
    if (shown === 'here' && before.shown !== 'here') hereSince = performance.now();
    const after = seenOf(shown, facts);
    const heard = greatHeard(before, after);
    if (heard !== null && !(heard === 'far' && hidden)) options.sound.play(greatSound(heard));
    const said = greatSaid(before, after, gustTold, helped);
    if (said.includes('gust')) gustTold = true;
    if (shown !== 'here') gustTold = false;
    if (shown !== before.shown) helped = false;
    speak(said);
  }

  /** The part of the screen a lit spot counts as on, in the camera's pixels: under the card and clear of the buttons. */
  function safeBox(): ScreenBox {
    if (!root.hidden) cardBottom = root.getBoundingClientRect().bottom;
    return options.scene.pageToCamera({ left: SAFE.side, top: cardBottom, right: window.innerWidth - SAFE.right, bottom: window.innerHeight - SAFE.bottom });
  }

  /**
   * Keeps the lit spot to walk to on screen: the camera eases off your courier toward it while both
   * fit, with a tile to spare around the spot and two above it for its arrow, and an arrow on the
   * screen's edge points toward it while it is still off screen. Returns that edge arrow.
   */
  function keepInView(spot: Point | null, tile: Point | null): EdgeArrow | null {
    if (!spot || !tile) {
      nudge = { x: 0, y: 0 };
      options.scene.nudge(nudge);
      return null;
    }
    const box = safeBox();
    const { width, height } = options.scene.cameras.main;
    const roomy = { left: box.left + TILE, top: box.top + 2 * TILE, right: box.right - TILE, bottom: box.bottom - TILE };
    nudge = nudgeToward({ x: (spot.x - tile.x) * TILE, y: (spot.y - tile.y) * TILE }, { width, height }, roomy);
    options.scene.nudge(nudge);
    return edgeArrow(options.scene.tileOnCamera(spot), { left: box.left + TILE, top: box.top + TILE, right: box.right - TILE, bottom: box.bottom - TILE });
  }

  function drawSky() {
    const standing = options.standing();
    const storm = facts;
    const onMap = storm !== null && options.scene.mapId === storm.map;
    const here = onMap && shown === 'here';
    const tile = options.tile();
    const arrow = nearest && !(tile && tile.x === nearest.x && tile.y === nearest.y) ? { x: nearest.x, y: nearest.y } : null;
    const edge = keepInView(here && storm.stage === 'eye' ? arrow : null, tile);
    const ownShrine = shown === 'elsewhere' && standing && options.scene.mapId === standing.map.id ? shrine : null;
    sky.draw({
      shown: onMap || shown === 'elsewhere' ? shown : 'none',
      view,
      stage: storm?.stage ?? '',
      wisps: here ? storm.wisps : [],
      eye: here && standing ? (standing.map.marks[GREAT.eyeMark] ?? null) : null,
      spots: here ? storm.spots : [],
      arrow,
      edge,
      beams: storm?.beams ?? 0,
      shrine: ownShrine,
      beacon: storm?.beacon ?? null,
    });
    options.scene.friendlyStormBand(view === 'friend');
  }

  return {
    joined: (joined) => {
      room = joined;
      const stops = [
        joined.onMessage(SERVER_MESSAGES.stormEnded, (message: StormEndedMessage) => {
          if (message.kind !== 'great') return;
          ended = message;
          helped = message.end === 'calmed' && message.helped;
          // It comes before the state shows the calm, and in the same tick as the helpers' quest steps and rewards.
          if (message.end === 'calmed' && shown === 'here') calmedAt = performance.now();
        }),
        joined.onMessage(SERVER_MESSAGES.stormReward, reward),
        joined.onMessage(SERVER_MESSAGES.refused, refused),
      ];
      return () => {
        for (const stop of stops) stop();
        if (room === joined) room = null;
      };
    },
    frame: () => {
      look();
      drawSky();
      draw();
    },
    tapped: (tile) => {
      const at = room;
      if (!at || shown !== 'here' || facts?.stage !== 'wisps') return false;
      const id = wispToPop(facts.wisps, tile, options.tile());
      const wisp = facts.wisps.find((each) => each.id === id);
      if (!wisp) return false;
      const now = performance.now();
      if (asked?.wisp.id === wisp.id && now - asked.at < ASK_AGAIN_MS) return true;
      asked = { wisp, at: now };
      options.requests.send(() => at.send(CLIENT_MESSAGES.stormPop, { wisp: wisp.id }));
      return true;
    },
    claims: (tile) => shown === 'here' && facts !== null && (stormTile(facts.wisps, tile) || stormTile(facts.spots, tile)),
    hidesMark: (npc, mark) => shown === 'here' && mark === 'turnIn' && CALLERS.has(npc),
    holdsQuests: () => questsHeld({ here: hereSince, calmed: calmedAt }, performance.now()),
    compass: () => compass,
    reset: () => {
      room = null;
      facts = null;
      shown = 'none';
      way = null;
      shrine = null;
      compass = null;
      nearest = null;
      hidden = false;
      asked = null;
      ended = null;
      key = '';
      gustTold = false;
      helped = false;
      hereSince = null;
      calmedAt = null;
      root.hidden = true;
      root.replaceChildren();
      drawSky();
    },
    snapshot: () => ({
      greatStorm: {
        shown,
        view,
        island: facts && shown !== 'none' ? facts.island : null,
        stage: facts?.stage ?? '',
        calm: facts?.calm ?? 0,
        mark: facts?.mark ?? 0,
        target: facts?.target ?? 0,
        secondsLeft: facts?.secondsLeft ?? 0,
        helpers: facts?.helpers ?? 0,
        wisps: shown === 'here' && facts ? [...facts.wisps] : [],
        spots: shown === 'here' && facts ? [...facts.spots] : [],
        nearest: nearest ? { x: nearest.x, y: nearest.y } : null,
        meter: facts && shown === 'here' ? greatMeter(facts) : 0,
        nudge: { ...nudge },
        questsHeld: questsHeld({ here: hereSince, calmed: calmedAt }, performance.now()),
        beacon: facts?.beacon ?? null,
        beams: facts?.beams ?? 0,
        compass,
        way,
        shrine,
        panel: !root.hidden,
        sky: sky.drawn(),
        friendlyBand: options.scene.stormBandFriendly,
        ended,
        rewards,
      },
    }),
  };
}
