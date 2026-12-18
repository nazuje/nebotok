import { CLIENT_MESSAGES, islandOpen, SERVER_MESSAGES, StormsFile, type Language, type Point, type Refused, type StormEndedMessage, type StormRewardMessage, type StringId, type WorldMap } from '@nebotok/core';
import storms from '../../../content/storms.json';
import type { StormState } from '../../server/src/world-state.ts';
import type { WorldRoom } from './connection.ts';
import { el, pictureButton } from './dom.ts';
import { islandById } from './islands.ts';
import { pictureIcon } from './pictures.ts';
import type { NewsLines, NewsPicture, NewsSaid } from './quest-toast.ts';
import type { RequestPacer } from './request-pacer.ts';
import type { SoundPlayer } from './sound.ts';
import { stormSound } from './sounds-world.ts';
import type { Speech } from './speech.ts';
import { StormSky, type DrawnStormSky } from './storm-event-scene.ts';
import { shownWisps, STORM_LINES, stormHeard, stormRewardLines, stormSaid, stormShown, stormTile, stormWay, wispToPop, type ShownWisp, type StormFacts, type StormSaid, type StormShown } from './storm-event-model.ts';
import { format, text } from './strings.ts';
import type { WorldScene } from './world-scene.ts';

const STORMS = StormsFile.parse(storms);
/** A second tap on the same wisp this soon is not asked again: the first ask is still on its way. */
const ASK_AGAIN_MS = 1_000;

/** The storm as this page shows it, for the test hook. */
export type TestStormEvent = {
  shown: StormShown;
  island: string | null;
  calm: number;
  target: number;
  secondsLeft: number;
  helpers: number;
  wisps: ShownWisp[];
  /** The glide spot "Show the way" points at, while the banner for a storm elsewhere shows. */
  way: Point | null;
  /** The panel over the world shows: the calm meter, the banner or how it ended. */
  panel: boolean;
  sky: DrawnStormSky;
  /** The last `storm.ended` this page heard. */
  ended: StormEndedMessage | null;
  /** How many storm rewards this page has shown. */
  rewards: number;
};

export type StormEventsOptions = {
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
};

export type StormEvents = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Called every frame: draws the storm from the room's state. */
  frame(): void;
  /** A tap on `tile` that pops a wisp beside your courier; true when it did, so the tap walks nowhere. */
  tapped(tile: Point): boolean;
  /** Whether a tap on `tile` is the storm's, a wisp being there over your island, so it opens no courier's card. */
  claims(tile: Point): boolean;
  /** Forgets everything, as when the world is left. */
  reset(): void;
  snapshot(): { stormEvent: TestStormEvent };
};

/** The room's ordinary storm, copied out of its state; null before the state has one, and for a great storm, which great-storm.ts shows. */
function factsOf(room: WorldRoom | null): StormFacts | null {
  const storm = room?.state?.storm;
  if (!storm || storm.kind === 'great') return null;
  const sent: StormState['wisps'] | undefined = storm.wisps;
  const { kind, island, map, phase, calm, target, secondsLeft, helpers } = storm;
  return { kind, island, map, phase, calm, target, secondsLeft, helpers, wisps: shownWisps(sent) };
}

/** The calm meter on the storm's island: how far the shared calm has come, told by the bar alone, and a word on gusts while one is there. */
function meter(storm: StormFacts, language: Language): Node[] {
  const share = storm.target > 0 ? Math.min(100, Math.round((storm.calm / storm.target) * 100)) : 0;
  const fill = el('span', { className: 'storm-meter-fill' });
  fill.style.width = `${share}%`;
  const bar = el('div', { className: 'storm-meter-bar', attrs: { role: 'progressbar', 'aria-label': text('stormEvent.meter', language), 'aria-valuemin': '0', 'aria-valuemax': String(storm.target), 'aria-valuenow': String(storm.calm) } }, [fill]);
  const lines: Node[] = [
    el('div', { className: 'storm-meter' }, [pictureIcon('storm-cloud', 32), bar, pictureIcon('rainbow', 32)]),
    el('p', { className: 'storm-event-line', text: text('stormEvent.here', language), attrs: { role: 'status' } }),
  ];
  if (storm.wisps.some((wisp) => wisp.gust)) lines.push(el('p', { className: 'storm-event-line storm-event-gust' }, [pictureIcon('storm-gust', 24), el('span', { text: text('stormEvent.gust', language) })]));
  return lines;
}

/** How the storm on your island ended: a rainbow, or a cloud that moved on. */
function ending(kind: 'calmed' | 'drifted', language: Language): Node[] {
  return [el('div', { className: 'storm-event-head' }, [pictureIcon(kind === 'calmed' ? 'rainbow' : 'storm-cloud', 48), el('p', { className: 'storm-event-line', text: text(kind === 'calmed' ? 'stormEvent.calmed' : 'stormEvent.drifted', language), attrs: { role: 'status' } })])];
}

/**
 * Storm events (docs/design.md, "Storm events"; docs/protocol.md, "Storms"). The room's state shows
 * the one storm for everyone. On its island the sky darkens (`StormSky`), the panel shows the calm
 * meter everyone fills, and a tap on a wisp beside your courier sends `storm.pop`; a tap further
 * off walks there, and walking into a plain wisp pops it. On other islands a banner says where the
 * storm is, with "Show the way" to the glide spot there. A helper of a calmed storm gets its
 * reward as news with a rainbow. With "Read to me" on, the arrival, the gust rule (and "needs two"
 * when a gust is tapped alone), the banner, the ending and the reward's thanks are read aloud.
 */
export function createStormEvents(root: HTMLElement, options: StormEventsOptions): StormEvents {
  const sky = new StormSky(options.scene);
  let room: WorldRoom | null = null;
  let facts: StormFacts | null = null;
  let shown: StormShown = 'none';
  let way: Point | null = null;
  /** The banner for the storm elsewhere was hidden; it stays hidden until that storm is over or you reach it. */
  let hidden = false;
  let asked: { readonly wisp: ShownWisp; readonly at: number } | null = null;
  let ended: StormEndedMessage | null = null;
  let rewards = 0;
  let key = '';
  /** The gust rule was read aloud since your courier came to the storm's island. */
  let gustTold = false;
  /** `storm.ended` said you helped push the storm back, so its reward card's thanks is read instead of the calmed line. */
  let helped = false;

  const canGo = (island: string): boolean => {
    const flags = options.flags();
    const at = islandById(island);
    return flags.includes(STORMS.unlockFlag) && at !== undefined && islandOpen(at, flags);
  };

  function refused(message: Refused) {
    if (message.request !== CLIENT_MESSAGES.stormPop) return;
    if (message.reason === 'notNow' && asked?.wisp.gust) {
      options.toast('stormEvent.needTwo');
      options.speech.onHint(text('stormEvent.needTwo', options.language()));
    }
    asked = null;
  }

  function reward(message: StormRewardMessage) {
    if (message.kind === 'great') return;
    rewards += 1;
    options.news(
      (language) => stormRewardLines(message, language),
      () => pictureIcon('rainbow', 48),
      'world.item',
      (language) => text('stormEvent.thanks', language),
    );
  }

  /** Reads `said` aloud, one line after another; a storm elsewhere says the island's name first. */
  function speak(said: readonly StormSaid[], storm: StormFacts | null) {
    const language = options.language();
    const name = said.includes('far') && storm ? islandById(storm.island)?.name[language] : undefined;
    const [first, ...then] = [...(name === undefined ? [] : [name]), ...said.map((each) => text(STORM_LINES[each], language))];
    if (first !== undefined) options.speech.onHint(first, then);
  }

  function banner(storm: StormFacts, language: Language): Node[] {
    const island = islandById(storm.island);
    const words = el('p', { className: 'storm-event-line', text: format('stormEvent.elsewhere', language, { island: island?.name[language] ?? storm.island }), attrs: { role: 'status' } });
    const buttons: Node[] = [];
    const to = way;
    if (to) buttons.push(pictureButton('primary storm-event-way', pictureIcon('glide', 32), text('stormEvent.way', language), () => options.lookAt(to)));
    buttons.push(
      pictureButton('secondary storm-event-close', pictureIcon('cross', 24), text('stormEvent.hide', language), () => {
        hidden = true;
        draw();
      }),
    );
    return [el('div', { className: 'storm-event-head' }, [pictureIcon('storm-cloud', 40), ...(island ? [pictureIcon(island.picture, 40)] : []), words]), el('div', { className: 'storm-event-buttons' }, buttons)];
  }

  const panelShown = (): boolean => shown !== 'none' && !(shown === 'elsewhere' && hidden);

  function draw() {
    const language = options.language();
    const storm = facts;
    const visible = panelShown() && storm !== null;
    root.hidden = !visible;
    const next = JSON.stringify(visible && storm ? [language, shown, storm.island, storm.calm, storm.target, storm.wisps.some((wisp) => wisp.gust), way] : null);
    if (next === key) return;
    key = next;
    if (!visible || !storm) return root.replaceChildren();
    root.dataset.shown = shown;
    const card = shown === 'here' ? meter(storm, language) : shown === 'elsewhere' ? banner(storm, language) : ending(shown === 'calmed' ? 'calmed' : 'drifted', language);
    root.replaceChildren(el('div', { className: 'storm-event-card' }, card));
  }

  function look() {
    const before = { shown, wisps: facts?.wisps ?? [] };
    const standing = options.standing();
    facts = factsOf(room);
    shown = stormShown(facts, standing?.map.id ?? null, facts !== null && canGo(facts.island));
    if (shown !== 'elsewhere') hidden = false;
    way = shown === 'elsewhere' && standing && facts ? stormWay(standing.map, facts.island, standing.tile) : null;
    const after = { shown, wisps: facts?.wisps ?? [] };
    const heard = stormHeard(before, after);
    if (heard !== null && !(heard === 'far' && hidden)) options.sound.play(stormSound(heard));
    const said = stormSaid(before, after, gustTold, helped);
    if (said.includes('gust')) gustTold = true;
    if (shown !== 'here') gustTold = false;
    if (shown !== before.shown) helped = false;
    speak(said, facts);
  }

  return {
    joined: (joined) => {
      room = joined;
      const stops = [
        joined.onMessage(SERVER_MESSAGES.stormEnded, (message: StormEndedMessage) => {
          if (message.kind === 'great') return;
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
      const onMap = facts !== null && options.scene.mapId === facts.map;
      sky.draw(onMap ? shown : 'none', onMap && facts ? facts.wisps : []);
      draw();
    },
    tapped: (tile) => {
      const at = room;
      if (!at || shown !== 'here' || !facts) return false;
      const id = wispToPop(facts.wisps, tile, options.tile());
      const wisp = facts.wisps.find((each) => each.id === id);
      if (!wisp) return false;
      const now = performance.now();
      if (asked?.wisp.id === wisp.id && now - asked.at < ASK_AGAIN_MS) return true;
      asked = { wisp, at: now };
      options.requests.send(() => at.send(CLIENT_MESSAGES.stormPop, { wisp: wisp.id }));
      return true;
    },
    claims: (tile) => shown === 'here' && facts !== null && stormTile(facts.wisps, tile),
    reset: () => {
      room = null;
      facts = null;
      shown = 'none';
      way = null;
      hidden = false;
      asked = null;
      ended = null;
      key = '';
      gustTold = false;
      helped = false;
      root.hidden = true;
      root.replaceChildren();
      sky.draw('none', []);
    },
    snapshot: () => ({
      stormEvent: {
        shown,
        island: facts && shown !== 'none' ? facts.island : null,
        calm: facts?.calm ?? 0,
        target: facts?.target ?? 0,
        secondsLeft: facts?.secondsLeft ?? 0,
        helpers: facts?.helpers ?? 0,
        wisps: shown === 'here' && facts ? [...facts.wisps] : [],
        way,
        panel: !root.hidden,
        sky: sky.drawn(),
        ended,
        rewards,
      },
    }),
  };
}
