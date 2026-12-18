import { CLIENT_MESSAGES, islandOpen, SERVER_MESSAGES, StormsFile, type GreatView, type Language, type Point, type Refused, type StormEndedMessage, type StormRewardMessage, type StringId, type WorldMap } from '@nebotok/core';
import storms from '../../../content/storms.json';
import type { StormState } from '../../server/src/world-state.ts';
import type { WorldRoom } from './connection.ts';
import { el, pictureButton } from './dom.ts';
import { GreatSky, type DrawnGreatSky } from './great-storm-scene.ts';
import {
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
  shownBeacon,
  shownSpots,
  viewOf,
  type GreatCompass,
  type GreatFacts,
  type GreatSaid,
  type GreatSeen,
  type ShownSpot,
} from './great-storm-model.ts';
import { islandById } from './islands.ts';
import { pictureIcon } from './pictures.ts';
import type { NewsLines, NewsPicture, NewsSaid } from './quest-toast.ts';
import type { RequestPacer } from './request-pacer.ts';
import type { SoundPlayer } from './sound.ts';
import { greatSound } from './sounds-world.ts';
import type { Speech } from './speech.ts';
import { shownWisps, stormRewardLines, stormThanks, stormWay, wispToPop, type ShownWisp, type StormShown } from './storm-event-model.ts';
import { format, text } from './strings.ts';
import type { WorldScene } from './world-scene.ts';

const STORMS = StormsFile.parse(storms);
/** A second tap on the same wisp this soon is not asked again: the first ask is still on its way. */
const ASK_AGAIN_MS = 1_000;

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

/** One part of the meter's bar, `width` percent of it, filled `fill` percent. */
function part(className: string, width: number, fill: number): HTMLElement {
  const filled = el('span', { className: 'great-meter-fill' });
  filled.style.width = `${fill}%`;
  const shell = el('span', { className }, [filled]);
  shell.style.width = `${width}%`;
  return shell;
}

/** The meter: a wisp, one bar in two parts with the eye at the notch between them, and a rainbow. */
function meter(storm: GreatFacts, language: Language): HTMLElement {
  const parts = greatMeter(storm);
  const notch = el('span', { className: 'great-meter-notch' }, [pictureIcon('storm-eye', 24)]);
  notch.style.left = `${parts.notch}%`;
  const bar = el('div', { className: 'great-meter-bar', attrs: { role: 'progressbar', 'aria-label': text('greatStorm.meter', language), 'aria-valuemin': '0', 'aria-valuemax': String(storm.target), 'aria-valuenow': String(storm.calm) } }, [
    part('great-meter-part great-meter-wisps', parts.notch, parts.wisps),
    part('great-meter-part great-meter-eye', 100 - parts.notch, parts.eye),
    notch,
  ]);
  return el('div', { className: 'storm-meter great-meter' }, [pictureIcon('storm-wisp', 24), bar, pictureIcon('rainbow', 32)]);
}

/** The card on the storm's island: what to do now, the meter, the shrine light that came, and the gust rule. */
function hereCard(storm: GreatFacts, view: GreatView, language: Language): Node[] {
  const eye = storm.stage === 'eye';
  const line = text(greatLine(eye ? 'eye' : 'arrive', view), language);
  const lines: Node[] = [
    el('div', { className: 'storm-event-head' }, [pictureIcon(eye ? 'storm-eye' : greatPicture(view), 40), el('p', { className: 'storm-event-line', text: line, attrs: { role: 'status' } })]),
    meter(storm, language),
    el('p', { className: 'storm-event-line great-storm-calm', text: format('stormEvent.calm', language, { calm: storm.calm, target: storm.target }) }),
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
    compass = greatCompass(facts, shown, from);
    nearest = shown === 'here' && facts?.stage === 'eye' ? nearestSpot(facts.spots, from?.tile ?? null) : null;
    const after = seenOf(shown, facts);
    const heard = greatHeard(before, after);
    if (heard !== null && !(heard === 'far' && hidden)) options.sound.play(greatSound(heard));
    const said = greatSaid(before, after, gustTold, helped);
    if (said.includes('gust')) gustTold = true;
    if (shown !== 'here') gustTold = false;
    if (shown !== before.shown) helped = false;
    speak(said);
  }

  function drawSky() {
    const standing = options.standing();
    const storm = facts;
    const onMap = storm !== null && options.scene.mapId === storm.map;
    const here = onMap && shown === 'here';
    const tile = options.tile();
    const arrow = nearest && !(tile && tile.x === nearest.x && tile.y === nearest.y) ? { x: nearest.x, y: nearest.y } : null;
    const ownShrine = shown === 'elsewhere' && standing && options.scene.mapId === standing.map.id ? shrine : null;
    sky.draw({
      shown: onMap || shown === 'elsewhere' ? shown : 'none',
      view,
      stage: storm?.stage ?? '',
      wisps: here ? storm.wisps : [],
      eye: here && standing ? (standing.map.marks[GREAT.eyeMark] ?? null) : null,
      spots: here ? storm.spots : [],
      arrow,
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
