import { CLIENT_MESSAGES, DUEL_ANSWER_MS, SERVER_MESSAGES, canDuel, inDuelReach, inTradeReach, type DuelAnsweredMessage, type DuelAskedMessage, type DuelCreature, type Language, type PictureId, type Placed, type Point, type Refused, type StringId, type TeamCreature } from '@nebotok/core';
import { levelBadge } from './arena/arena-buttons.ts';
import { avatarPortrait } from './avatars.ts';
import { speciesName } from './battle-content.ts';
import type { WorldRoom } from './connection.ts';
import { creaturePortrait } from './creature-art.ts';
import { el, pictureButton } from './dom.ts';
import { NOTE_LINES, duelCardExplains, duelOffer, type DuelNote } from './duel-offer.ts';
import { pictureIcon } from './pictures.ts';
import type { RequestPacer } from './request-pacer.ts';
import { speakerButton } from './speaker-button.ts';
import type { SoundPlayer } from './sound.ts';
import type { Speech } from './speech.ts';
import { text } from './strings.ts';
import type { ShownPlayer } from './world-view.ts';

export type DuelOverlay = 'duel';

/** The duel card up, for the test hook: the player card (`menu`), your ask waiting, an ask to answer, a duel to watch, or a note on why a duel cannot be asked. */
export type TestDuel = { kind: Shown['kind']; with: string; even: boolean | null; creatures: DuelCreature[]; leftMs: number };

export type DuelsOptions = {
  language(): Language;
  /** Everyone in the world as this page draws them. */
  couriers(): readonly ShownPlayer[];
  /** Your courier's island map and tile as this page predicts it. */
  standing(): Placed | null;
  /** Your own team as the server last sent it: the duel asks are dimmed while it cannot duel. */
  team(): readonly TeamCreature[];
  requests: RequestPacer;
  speech: Pick<Speech, 'onHint' | 'say' | 'has'>;
  toast(id: StringId): void;
  /** The duel card went up or away, so the page shows another screen and input may change. */
  changed(): void;
  /** Plays the call of another courier asking you to duel. */
  sound: Pick<SoundPlayer, 'play'>;
  /** The player card's Trade button: asks the courier with key `to` to trade (src/trades.ts). */
  trade(to: string): void;
};

export type Duels = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Whether the server has arena fights on, from `welcome`: the player card offers duels only then. */
  setArena(on: boolean): void;
  /** A tap on `tile`: opens the player card, or the watch card for a courier in a duel, and returns true when another courier near enough stands there. */
  tapped(tile: Point): boolean;
  /** Called every frame. */
  frame(now: number): void;
  overlay(): DuelOverlay | null;
  /** Forgets any card, as when the world is left. */
  reset(): void;
  snapshot(now: number): { duel: TestDuel | null };
};

type Shown =
  | { readonly kind: 'menu'; readonly with: string }
  | { readonly kind: 'watch'; readonly with: string }
  | { readonly kind: 'asking'; readonly with: string; readonly even: boolean }
  | { readonly kind: 'asked'; readonly with: string; readonly even: boolean; readonly creatures: readonly DuelCreature[]; readonly until: number }
  | { readonly kind: DuelNote; readonly with: string };

const LABELS: Readonly<Record<Shown['kind'], StringId>> = { menu: 'trade.button', watch: 'duel.watchTitle', asking: 'duel.challenge', asked: 'duel.asked', ...NOTE_LINES };

/** Whether the duel is an even match or at real levels, as a picture and words. */
const evenPicture = (even: boolean, language: Language) =>
  el('p', { className: 'duel-even' }, [pictureIcon(even ? 'even-match' : 'level-badge', 32), el('span', { text: text(even ? 'duel.evenMatch' : 'duel.realLevels', language) })]);

/**
 * The player card and friendly duels between couriers (docs/arena.md, "Duels"; docs/protocol.md
 * "Arena fights"). A tap on another courier within TRADE_REACH tiles opens the player card: their
 * courier and name, Trade (src/trades.ts) and, while the server has arena fights on and they stand
 * within DUEL_REACH, a duel at an even match or at real levels. The one asked gets a card with the asker's courier, their first three creatures and a
 * big tick and cross, gone after DUEL_ANSWER_MS as the server declines by itself; "Read to me"
 * reads its line. A yes starts the duel with `arena.join`, which the arena screen takes from there.
 * A tap on a courier showing the duel mark, from any distance, offers to watch it: `duel.watch`
 * answers with `arena.join` for a watcher seat. While your own team has fewer than three standing
 * creatures the duel asks are dimmed, and a tap shows a note saying a duel needs three; an ask the
 * server turns down `notNow` shows a note that the other courier might not be able to duel now.
 */
export function createDuels(root: HTMLElement, options: DuelsOptions): Duels {
  let room: WorldRoom | null = null;
  let arena = false;
  let shown: Shown | null = null;
  let key = '';
  const bar = el('span', { className: 'duel-time-fill' });

  const set = (next: Shown | null) => {
    shown = next;
    options.changed();
  };
  const send = (type: string, payload: object) => {
    const to = room;
    if (to) options.requests.send(() => to.send(type, payload));
  };
  const courier = (id: string) => options.couriers().find((player) => player.id === id) ?? null;
  /** Whether the courier with key `id` is in a trade, battle, talk or duel, so the server would answer an ask "Not now". */
  const busy = (id: string) => {
    const player = courier(id);
    return player !== null && (player.trading || player.inBattle || player.talking || player.duelling);
  };
  const portrait = (id: string) => {
    const player = courier(id);
    return player ? [avatarPortrait(player.avatar)] : [];
  };

  function ask(to: string, even: boolean) {
    send(CLIENT_MESSAGES.duelAsk, { to, even });
    set({ kind: 'asking', with: to, even });
  }

  function answer(yes: boolean) {
    send(CLIENT_MESSAGES.duelAnswer, { yes });
    set(null);
  }

  function cancel() {
    send(CLIENT_MESSAGES.duelCancel, {});
    set(null);
  }

  /** Shows a note in place of the card, read aloud while "Read to me" is on. */
  function note(kind: DuelNote, about: string) {
    set({ kind, with: about });
    options.speech.onHint(text(NOTE_LINES[kind], options.language()));
  }

  function watch(who: string) {
    send(CLIENT_MESSAGES.duelWatch, { who });
    set(null);
  }

  function watchCard(who: string, language: Language): Node[] {
    return [
      el('div', { className: 'duel-faces' }, [...portrait(who), pictureIcon('challenge', 48)]),
      el('h2', { className: 'duel-title', text: text('duel.watchTitle', language) }),
      pictureButton('primary duel-watch', pictureIcon('watch', 48), text('duel.watch', language), () => watch(who)),
      pictureButton('secondary duel-close', pictureIcon('cross', 32), text('duel.close', language), () => set(null)),
    ];
  }

  function trade(to: string) {
    set(null);
    options.trade(to);
  }

  /**
   * The player card: who they are, Trade, and a duel while arena fights are on and they stand near
   * enough. Asks are greyed out while they are busy; the duel asks are dimmed while your own team
   * cannot duel, and still tappable, to say why.
   */
  function menu(to: string, language: Language): Node[] {
    const player = courier(to);
    const from = options.standing();
    const offer = duelOffer(arena, from !== null && player !== null && inDuelReach(from, { map: from.map, ...player.tile }), options.team());
    const duel = offer !== 'none';
    const free = !busy(to);
    const asks = (made: HTMLButtonElement) => {
      made.disabled = !free;
      return made;
    };
    const duelAsk = (className: string, picture: PictureId, label: StringId, even: boolean) => {
      if (offer === 'ready') return asks(pictureButton(className, pictureIcon(picture, 48), text(label, language), () => ask(to, even)));
      const made = asks(pictureButton(`${className} dimmed`, pictureIcon(picture, 48), text(label, language), () => note('needThree', to)));
      made.setAttribute('aria-disabled', 'true');
      return made;
    };
    return [
      el('div', { className: 'duel-faces' }, portrait(to)),
      ...(player ? [el('h2', { className: 'duel-title player-name', text: player.name })] : []),
      asks(pictureButton('primary player-trade', pictureIcon('trade', 48), text('trade.button', language), () => trade(to))),
      ...(duel
        ? [
            el('p', { className: 'duel-even player-duel' }, [pictureIcon('challenge', 32), el('span', { text: text('duel.challenge', language) })]),
            duelAsk('secondary duel-even-match', 'even-match', 'duel.evenMatch', true),
            duelAsk('secondary duel-real-levels', 'level-badge', 'duel.realLevels', false),
          ]
        : []),
      pictureButton('secondary duel-close', pictureIcon('cross', 32), text('duel.close', language), () => set(null)),
    ];
  }

  function asking(to: string, even: boolean, language: Language): Node[] {
    return [
      el('div', { className: 'duel-faces' }, [...portrait(to), pictureIcon('clock', 48)]),
      el('p', { className: 'duel-line', text: text('duel.waiting', language) }),
      evenPicture(even, language),
      pictureButton('secondary duel-cancel', pictureIcon('cross', 32), text('duel.cancel', language), cancel),
    ];
  }

  function asked({ with: from, even, creatures }: Extract<Shown, { kind: 'asked' }>, language: Language): Node[] {
    const line = text('duel.asked', language);
    const team = creatures.map((creature) =>
      el('li', { className: 'duel-creature', attrs: { 'aria-label': `${speciesName(creature.species, language)}, ${levelBadge(creature.level, language)}` } }, [
        creaturePortrait(creature.species),
        el('span', { className: 'level-badge', text: String(creature.level), attrs: { 'aria-hidden': 'true' } }),
      ]),
    );
    const name = courier(from)?.name;
    return [
      el('div', { className: 'duel-faces' }, [...portrait(from), pictureIcon('challenge', 48)]),
      ...(name ? [el('p', { className: 'duel-name', text: name })] : []),
      el('p', { className: 'duel-line' }, [
        el('span', { text: line }),
        ...(options.speech.has(null, line) ? [speakerButton('duel-speaker', text('speech.play', language), () => options.speech.say(null, line))] : []),
      ]),
      el('ul', { className: 'duel-team' }, team),
      evenPicture(even, language),
      el('span', { className: 'duel-time', attrs: { 'aria-hidden': 'true' } }, [bar]),
      el('div', { className: 'duel-answers' }, [
        pictureButton('secondary duel-decline', pictureIcon('cross', 48), text('duel.decline', language), () => answer(false)),
        pictureButton('primary duel-accept', pictureIcon('check', 48), text('duel.accept', language), () => answer(true)),
      ]),
    ];
  }

  /** A note on why no duel can be asked: three creatures for your own team, beside their courier when it is about them. No clock, as waiting may not help. */
  function noteCard(kind: DuelNote, about: string, language: Language): Node[] {
    const line = text(NOTE_LINES[kind], language);
    const faces = kind === 'needThree' ? [pictureIcon('team-three', 96)] : [...portrait(about), pictureIcon('team-three', 64)];
    return [
      el('div', { className: 'duel-faces' }, faces),
      el('p', { className: 'duel-line' }, [
        el('span', { text: line }),
        ...(options.speech.has(null, line) ? [speakerButton('duel-speaker', text('speech.play', language), () => options.speech.say(null, line))] : []),
      ]),
      pictureButton('secondary duel-close', pictureIcon('cross', 32), text('duel.close', language), () => set(null)),
    ];
  }

  function draw(now: number) {
    const language = options.language();
    root.hidden = shown === null;
    if (shown?.kind === 'asked') bar.style.width = `${((Math.max(0, shown.until - now) / DUEL_ANSWER_MS) * 100).toFixed(1)}%`;
    const next = JSON.stringify([language, shown, arena, shown ? (courier(shown.with)?.avatar ?? null) : null, shown?.kind === 'menu' && busy(shown.with), shown?.kind === 'menu' && canDuel(options.team())]);
    if (next === key) return;
    key = next;
    if (!shown) return root.replaceChildren();
    root.dataset.kind = shown.kind;
    root.setAttribute('aria-label', (shown.kind === 'menu' ? courier(shown.with)?.name : undefined) ?? text(LABELS[shown.kind], language));
    root.replaceChildren(el('div', { className: 'duel-card' }, cardOf(shown, language)));
    root.querySelector<HTMLElement>('.primary:not(:disabled)')?.focus();
  }

  function cardOf(card: Shown, language: Language): Node[] {
    switch (card.kind) {
      case 'menu':
        return menu(card.with, language);
      case 'watch':
        return watchCard(card.with, language);
      case 'asking':
        return asking(card.with, card.even, language);
      case 'needThree':
      case 'theyCannot':
        return noteCard(card.kind, card.with, language);
      default:
        return asked(card, language);
    }
  }

  function onAsked(message: DuelAskedMessage) {
    set({ kind: 'asked', with: message.from, even: message.even, creatures: message.creatures, until: performance.now() + DUEL_ANSWER_MS });
    options.speech.onHint(text('duel.asked', options.language()));
    options.sound.play('world.duel.asked');
  }

  function onAnswered(message: DuelAnsweredMessage) {
    const was = shown;
    if (was?.kind !== 'asking' && was?.kind !== 'asked') return;
    set(null);
    if (!message.yes && was.kind === 'asking') options.toast('duel.no');
  }

  /** An answer sent while the connection was down is lost, and the server ends the asks of a player who drops: any card goes. */
  function reconnected() {
    if (shown) set(null);
  }

  function onRefused(message: Refused) {
    if (message.request !== CLIENT_MESSAGES.duelAsk || shown?.kind !== 'asking') return;
    // A "not now" gets a note here instead of a toast; any other refusal's toast says why, and the card waiting on the ask goes.
    if (duelCardExplains(message)) note('theyCannot', shown.with);
    else set(null);
  }

  return {
    joined: (joined) => {
      room = joined;
      const stops = [joined.onMessage(SERVER_MESSAGES.duelAsked, onAsked), joined.onMessage(SERVER_MESSAGES.duelAnswered, onAnswered), joined.onMessage(SERVER_MESSAGES.refused, onRefused)];
      joined.onReconnect(reconnected);
      return () => {
        for (const stop of stops) stop();
        joined.onReconnect.remove(reconnected);
        if (room === joined) room = null;
        if (shown) set(null);
      };
    },
    setArena: (on) => {
      arena = on;
    },
    tapped: (tile) => {
      const from = options.standing();
      if (!from || shown) return false;
      const other = options.couriers().find((player) => !player.self && player.connected && (!player.inBattle || player.duelling) && Math.round(player.at.x) === tile.x && Math.round(player.at.y) === tile.y);
      if (!other || (other.duelling ? !arena : !inTradeReach(from, { map: from.map, ...other.tile }))) return false;
      set({ kind: other.duelling ? 'watch' : 'menu', with: other.id });
      return true;
    },
    frame: (now) => {
      if (shown?.kind === 'asked' && now >= shown.until) set(null);
      draw(now);
    },
    overlay: () => (shown ? 'duel' : null),
    reset: () => {
      if (shown) set(null);
    },
    snapshot: (now) => ({
      duel: shown && {
        kind: shown.kind,
        with: shown.with,
        even: shown.kind === 'asking' || shown.kind === 'asked' ? shown.even : null,
        creatures: shown.kind === 'asked' ? [...shown.creatures] : [],
        leftMs: shown.kind === 'asked' ? Math.max(0, Math.round(shown.until - now)) : 0,
      },
    }),
  };
}
