import {
  CLIENT_MESSAGES,
  SERVER_MESSAGES,
  TRADE_ANSWER_MS,
  TRADE_SLOTS,
  maxHpOf,
  type CreatureInstance,
  type ItemCount,
  type Language,
  type ProgressMessage,
  type Refused,
  type StorageMessage,
  type StringId,
  type TradeAskedMessage,
  type TradeAnsweredMessage,
  type TradeBlock,
  type TradeDoneMessage,
  type TradeEndedMessage,
  type TradeSlot,
  type TradeSlotView,
  type TradeStateMessage,
  type TradeStep,
  type TradeTray,
} from '@nebotok/core';
import { levelBadge } from './arena/arena-buttons.ts';
import { avatarPortrait } from './avatars.ts';
import { CONTENT, itemName, speciesName } from './battle-content.ts';
import { itemIcon } from './bag-screen.ts';
import type { WorldRoom } from './connection.ts';
import { creaturePortrait } from './creature-art.ts';
import { button, el, pictureButton } from './dom.ts';
import { pictureIcon, shrineIcon } from './pictures.ts';
import type { RequestPacer } from './request-pacer.ts';
import { speakerButton } from './speaker-button.ts';
import type { SoundPlayer } from './sound.ts';
import type { Speech } from './speech.ts';
import { STORY } from './story-content.ts';
import { format, text } from './strings.ts';
import { firstFriendLine, restHint } from './creature-card.ts';
import { SPOKEN_BLOCKS, blockedNotice, emptySlot, pictureHeading, slotLabel, slotParts, swapSide } from './trade-cards.ts';
import { BLOCKED_LINES, ENDED_LINES, TRADE_SOUNDS, friendShown, slotKey, storedOnArrival, tradeableItems, withCount, withCreature, withItem, withoutSlot } from './trade-model.ts';
import type { ShownPlayer } from './world-view.ts';

export type TradeOverlay = 'trade';
export type TradeTab = 'team' | 'storage' | 'bag';

/** How long the swap shows before the screen closes by itself, and longer when a creature got went to storage. */
export const SWAP_SHOW_MS = 2400;
export const SWAP_STORED_SHOW_MS = 4400;

/** How long the "back to choosing" notice shows after the "swap?" screen went back to picking. */
export const BACK_SHOW_MS = 5000;
/** How long after a reconnection the page waits for fresh progress to learn whether a swap it said yes to went through. */
export const AFTER_DROP_WAIT_MS = 5000;

const belongings = (progress: ProgressMessage | null) => JSON.stringify([progress?.team ?? [], progress?.inventory ?? []]);

/** The trade up, for the test hook: your ask waiting, an ask to answer, the open trade, or the swap that just happened. */
export type TestTrade = {
  kind: Shown['kind'];
  with: string;
  leftMs: number;
  step: TradeStep | null;
  tab: TradeTab | null;
  mine: (TradeTray & { offer: readonly TradeSlot[] }) | null;
  theirs: TradeTray | null;
  blocked: TradeBlock | null;
  /** The "swap?" screen went back to picking a moment ago, and the picking screen says so. */
  backToPick: boolean;
  gave: readonly TradeSlotView[];
  got: readonly TradeSlotView[];
  /** How many creatures got went to storage, the team being full. */
  stored: number;
};

export type TradesOptions = {
  language(): Language;
  /** Everyone in the world as this page draws them. */
  couriers(): readonly ShownPlayer[];
  /** Your creatures and bag, as the server last sent them. */
  progress(): ProgressMessage | null;
  /** The creatures at the shrine you stand by, when the server sent them. */
  storage(): StorageMessage | null;
  /** A move offer that came mid-trade is up (it sits under this screen): the trade hides until it is answered. */
  covered(): boolean;
  requests: RequestPacer;
  speech: Pick<Speech, 'onHint' | 'say' | 'has'>;
  toast(id: StringId): void;
  /** The trade screen went up or away, so the page shows another screen and input may change. */
  changed(): void;
  sound: Pick<SoundPlayer, 'play'>;
};

export type Trades = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Asks the courier with key `to` to trade, from the player card. */
  ask(to: string): void;
  /** Called every frame. */
  frame(now: number): void;
  overlay(): TradeOverlay | null;
  /** Forgets any card, as when the world is left. */
  reset(): void;
  snapshot(now: number): { trade: TestTrade | null };
};

type Shown =
  | { readonly kind: 'asking'; readonly with: string }
  | { readonly kind: 'asked'; readonly with: string; readonly until: number }
  | { readonly kind: 'open'; readonly with: string; readonly state: TradeStateMessage }
  | { readonly kind: 'done'; readonly with: string; readonly gave: readonly TradeSlotView[]; readonly got: readonly TradeSlotView[]; readonly stored: number; readonly until: number };

const LABELS: Readonly<Record<Shown['kind'], StringId>> = { asking: 'trade.button', asked: 'trade.asked', open: 'trade.title', done: 'trade.done' };

/**
 * Trading between couriers (docs/design.md "Together", docs/protocol.md "Trading"). The player card
 * (src/duels.ts) asks; the one asked gets a card with the asker's courier and a big tick and cross,
 * gone after TRADE_ANSWER_MS. A yes opens the trade screen: your tray and theirs, three slots each,
 * a picker of your team, the shrine's storage (only while you stand at one) and the bag's tradeable
 * items, and a ready check on each tray. Both ready brings the "swap?" screen, both yeses the swap.
 * The server decides it all: this page sends each tray change and draws every `trade.state`.
 */
export function createTrades(root: HTMLElement, options: TradesOptions): Trades {
  let room: WorldRoom | null = null;
  let shown: Shown | null = null;
  let tab: TradeTab = 'team';
  // Your tray as last sent, so quick taps build on each other before the server's state comes back.
  let draft: readonly TradeSlot[] = [];
  let key = '';
  let spokenBlock = '';
  // Until when, in page ms, the picking screen says the "swap?" screen went back to picking.
  let backUntil = 0;
  // The progress you had when you said yes on the "swap?" screen; after a drop, what you had then and until when to wait for fresh progress.
  let atYes: ProgressMessage | null = null;
  let afterDrop: { readonly progress: ProgressMessage | null; readonly had: string; readonly until: number } | null = null;
  const bar = el('span', { className: 'duel-time-fill' });

  const set = (next: Shown | null) => {
    const was = shown?.kind;
    shown = next;
    if (was !== next?.kind) options.changed();
  };
  const send = (type: string, payload: object) => {
    const to = room;
    if (to) options.requests.send(() => to.send(type, payload));
  };
  const courier = (id: string) => options.couriers().find((player) => player.id === id) ?? null;
  /** Your own courier's name, so a creature you traded away and got back shows no first friend. */
  const viewer = () => options.couriers().find((player) => player.self)?.name ?? null;
  const portrait = (id: string) => {
    const player = courier(id);
    return player ? [avatarPortrait(player.avatar)] : [];
  };
  const speaker = (language: Language) => (line: string) => (options.speech.has(null, line) ? [speakerButton('trade-speaker', text('speech.play', language), () => options.speech.say(null, line))] : []);
  const open = () => (shown?.kind === 'open' ? shown.state : null);

  function offer(next: readonly TradeSlot[]) {
    const state = open();
    if (!state || state.step !== 'pick') return;
    if (next.length > draft.length) options.sound.play(TRADE_SOUNDS.slot);
    draft = next;
    send(CLIENT_MESSAGES.tradeOffer, { slots: next });
  }

  function answer(yes: boolean) {
    send(CLIENT_MESSAGES.tradeAnswer, { yes });
    set(null);
  }

  function cancel() {
    send(CLIENT_MESSAGES.tradeCancel, {});
    set(null);
  }

  function asking(to: string, language: Language): Node[] {
    return [
      el('div', { className: 'duel-faces' }, [...portrait(to), pictureIcon('trade', 48), pictureIcon('clock', 48)]),
      el('p', { className: 'duel-line', text: text('trade.waiting', language) }),
      pictureButton('secondary trade-cancel', pictureIcon('cross', 32), text('trade.cancel', language), cancel),
    ];
  }

  function asked(from: string, language: Language): Node[] {
    const line = text('trade.asked', language);
    const name = courier(from)?.name;
    return [
      el('div', { className: 'duel-faces' }, [...portrait(from), pictureIcon('trade', 48)]),
      ...(name ? [el('p', { className: 'duel-name', text: name })] : []),
      el('p', { className: 'duel-line' }, [el('span', { text: line }), ...speaker(language)(line)]),
      el('span', { className: 'duel-time', attrs: { 'aria-hidden': 'true' } }, [bar]),
      el('div', { className: 'duel-answers' }, [
        pictureButton('secondary trade-decline', pictureIcon('cross', 48), text('trade.decline', language), () => answer(false)),
        pictureButton('primary trade-accept', pictureIcon('check', 48), text('trade.accept', language), () => answer(true)),
      ]),
    ];
  }

  /** One tray: yours, whose slots you tap to take back, or theirs, only to look at. */
  function tray(state: TradeStateMessage, mine: boolean, language: Language): HTMLElement {
    const side = mine ? state.mine : state.theirs;
    const slots = Array.from({ length: TRADE_SLOTS }, (_, at): HTMLElement => {
      const slot = side.slots[at];
      const sent = state.mine.offer[at];
      if (!slot) return el('li', { className: 'trade-slot empty' }, [emptySlot()]);
      if (!mine || !sent) return el('li', { className: 'trade-slot', attrs: { 'aria-label': slotLabel(slot, language) } }, slotParts(slot, language, viewer()));
      const back = button('trade-slot-button', '', () => offer(withoutSlot(draft, slotKey(sent))));
      back.setAttribute('aria-label', `${slotLabel(slot, language)}: ${text('trade.takeBack', language)}`);
      back.append(...slotParts(slot, language, viewer()));
      return el('li', { className: 'trade-slot' }, [back]);
    });
    const readyMark = side.ready
      ? [el('p', { className: 'trade-ready-mark' }, [pictureIcon('check', 32), el('span', { text: text(mine ? 'trade.ready' : 'trade.theyReady', language) })])]
      : [];
    const head = mine ? pictureHeading('h3', 'trade-tray-title', 'gift', 'trade.give', language) : el('h3', { className: 'trade-tray-title' }, [...portrait(state.with), el('span', { text: text('trade.get', language) })]);
    return el('section', { className: `trade-tray ${mine ? 'mine' : 'theirs'}`, attrs: { 'data-ready': String(side.ready) } }, [head, el('ul', { className: 'trade-slots' }, slots), ...readyMark]);
  }

  /** `place`: `team:0`, `storage:2` or `item:<id>`, what the choice puts in the tray. */
  function choiceButton(place: string, parts: HTMLElement[], label: string, inTray: boolean, onTap: () => void): HTMLButtonElement {
    const made = button('trade-choice', '', onTap);
    made.dataset.place = place;
    made.setAttribute('aria-pressed', String(inTray));
    made.setAttribute('aria-label', label);
    made.disabled = !inTray && draft.length >= TRADE_SLOTS;
    made.append(...parts, ...(inTray ? [pictureIcon('check', 24, { className: 'trade-choice-check' })] : []));
    return made;
  }

  /** A creature to put in the tray. A fainted one is dimmed with the team screen's arrow to the shrine, so it is plain why a team of only those is refused. */
  function creatureChoice(creature: CreatureInstance, from: 'team' | 'storage', index: number, language: Language): HTMLElement {
    const inTray = draft.some((slot) => 'creature' in slot && slot.creature.from === from && slot.creature.index === index);
    const name = creature.nickname ?? speciesName(creature.species, language);
    const fainted = creature.hp <= 0;
    const parts = [
      el('span', { className: 'trade-art' }, [creaturePortrait(creature.species), el('span', { className: 'level-badge', text: String(creature.level) })]),
      el('span', { className: 'trade-name', text: name }),
      ...(fainted ? [restHint(16)] : []),
      ...firstFriendLine(friendShown(creature.firstFriend, viewer()), language, 'trade-friend', 16),
    ];
    const health = fainted ? `, ${format('battle.health', language, { hp: 0, max: maxHpOf(creature, CONTENT) })}` : '';
    const made = choiceButton(`${from}:${index}`, parts, `${name}, ${levelBadge(creature.level, language)}${health}`, inTray, () => offer(withCreature(draft, from, index)));
    made.dataset.fainted = String(fainted);
    return el('li', {}, [made]);
  }

  function itemChoice({ item, count }: ItemCount, language: Language): HTMLElement {
    const offered = draft.find((slot): slot is Extract<TradeSlot, { item: string }> => 'item' in slot && slot.item === item);
    const name = itemName(item, language);
    const parts = [el('span', { className: 'trade-art' }, [itemIcon(item), el('span', { className: 'trade-count', text: format('bag.count', language, { count }) })]), el('span', { className: 'trade-name', text: name })];
    const pick = choiceButton(`item:${item}`, parts, name, offered !== undefined, () => offer(withItem(draft, item)));
    if (!offered) return el('li', {}, [pick]);
    const step = (by: number, label: StringId, picture: 'plus' | 'minus', className: string) => {
      const made = pictureButton(`secondary trade-step ${className}`, pictureIcon(picture, 24), text(label, language), () => offer(withCount(draft, item, offered.count + by, count)));
      made.disabled = offered.count + by < 1 || offered.count + by > count;
      return made;
    };
    const amount = el('span', { className: 'trade-amount', text: format('bag.count', language, { count: offered.count }), attrs: { 'aria-live': 'polite' } });
    return el('li', {}, [pick, el('div', { className: 'trade-stepper' }, [step(-1, 'trade.fewer', 'minus', 'trade-fewer'), amount, step(1, 'trade.more', 'plus', 'trade-more')])]);
  }

  function choices(showing: TradeTab, language: Language): HTMLElement[] {
    const progress = options.progress();
    if (showing === 'bag') return tradeableItems(progress?.inventory ?? [], STORY).map((entry) => itemChoice(entry, language));
    const creatures = showing === 'storage' ? (options.storage()?.storage ?? []) : (progress?.team ?? []);
    return creatures.map((creature, index) => creatureChoice(creature, showing, index, language));
  }

  function tabButton(which: TradeTab, showing: TradeTab, label: StringId, picture: 'star-burst' | 'flag' | 'bag-full', language: Language): HTMLElement {
    const choose = pictureButton(`trade-tab tab-${which}`, pictureIcon(picture, 24), text(label, language), () => {
      tab = which;
      key = '';
    });
    choose.setAttribute('role', 'tab');
    choose.setAttribute('aria-selected', String(which === showing));
    return choose;
  }

  function picker(language: Language): HTMLElement {
    const atShrine = options.storage() !== null;
    const showing: TradeTab = tab === 'storage' && !atShrine ? 'team' : tab;
    const tabs = [tabButton('team', showing, 'trade.team', 'star-burst', language), ...(atShrine ? [tabButton('storage', showing, 'trade.storage', 'flag', language)] : []), tabButton('bag', showing, 'trade.bag', 'bag-full', language)];
    return el('section', { className: 'trade-picker' }, [
      el('div', { className: 'trade-tabs', attrs: { role: 'tablist', 'data-count': String(tabs.length) } }, tabs),
      el('ul', { className: 'trade-choices', attrs: { 'data-tab': showing } }, choices(showing, language)),
    ]);
  }

  /** The "swap?" screen went back to picking: a picture and a short line, read aloud with "Read to me". */
  function backNotice(language: Language): HTMLElement {
    const line = text('trade.backToPick', language);
    return el('p', { className: 'trade-back-notice', attrs: { role: 'status' } }, [pictureIcon('again', 32), el('span', { text: line }), ...speaker(language)(line)]);
  }

  function pickScreen(state: TradeStateMessage, language: Language, back: boolean): Node[] {
    const ready = pictureButton(`${state.mine.ready ? 'secondary' : 'primary'} trade-ready`, pictureIcon('ready', 32), text('trade.ready', language), () => send(CLIENT_MESSAGES.tradeReady, { ready: !state.mine.ready }));
    ready.setAttribute('aria-pressed', String(state.mine.ready));
    ready.disabled = !state.mine.ready && state.blocked !== null;
    const name = courier(state.with)?.name;
    return [
      el('header', { className: 'trade-head' }, [
        pictureHeading('h2', 'trade-title', 'trade', 'trade.title', language),
        ...(name ? [el('p', { className: 'trade-with', text: name })] : []),
        pictureButton('secondary trade-close', pictureIcon('cross', 24), text('trade.close', language), cancel),
      ]),
      el('div', { className: 'trade-trays' }, [tray(state, true, language), el('span', { className: 'trade-arrows', attrs: { 'aria-hidden': 'true' } }, [pictureIcon('swap', 32)]), tray(state, false, language)]),
      ...(back ? [backNotice(language)] : []),
      ...(state.blocked ? [blockedNotice(state.blocked, language, speaker(language))] : []),
      picker(language),
      el('footer', { className: 'trade-foot' }, [ready]),
    ];
  }

  function confirmScreen(state: TradeStateMessage, language: Language): Node[] {
    const answers = state.mine.confirmed
      ? [el('p', { className: 'duel-line trade-waiting' }, [pictureIcon('clock', 32), el('span', { text: text('trade.waitingThem', language) })])]
      : [
          el('div', { className: 'duel-answers trade-answers' }, [
            pictureButton('secondary trade-back', pictureIcon('cross', 48), text('trade.decline', language), () => send(CLIENT_MESSAGES.tradeReady, { ready: false })),
            pictureButton('primary trade-swap', pictureIcon('check', 48), text('trade.swap', language), () => {
              atYes = options.progress();
              send(CLIENT_MESSAGES.tradeConfirm, {});
            }),
          ]),
        ];
    return [
      pictureHeading('h2', 'trade-title', 'swap', 'trade.swapTitle', language),
      el('div', { className: 'trade-swap-sides' }, [swapSide('give', 'trade.give', state.mine.slots, language, viewer()), pictureIcon('swap', 48, { className: 'trade-swap-arrows' }), swapSide('get', 'trade.get', state.theirs.slots, language, viewer())]),
      ...answers,
    ];
  }

  function doneScreen(done: Extract<Shown, { kind: 'done' }>, language: Language): Node[] {
    return [
      pictureHeading('h2', 'trade-title', 'star-burst', 'trade.done', language),
      el('div', { className: 'trade-swap-sides swapping' }, [swapSide('give', 'trade.give', done.gave, language, viewer()), pictureIcon('swap', 48, { className: 'trade-swap-arrows' }), swapSide('get', 'trade.get', done.got, language, viewer(), done.stored)]),
      ...(done.stored > 0 ? [el('p', { className: 'trade-stored', attrs: { role: 'status' } }, [shrineIcon(32), el('span', { text: text('trade.toStorage', language) })])] : []),
      pictureButton('primary trade-done-close', pictureIcon('check', 32), text('trade.close', language), () => set(null)),
    ];
  }

  function cardOf(card: Shown, language: Language, back: boolean): Node[] {
    switch (card.kind) {
      case 'asking':
        return asking(card.with, language);
      case 'asked':
        return asked(card.with, language);
      case 'open':
        return card.state.step === 'pick' ? pickScreen(card.state, language, back) : confirmScreen(card.state, language);
      default:
        return doneScreen(card, language);
    }
  }

  function speakBlock(language: Language) {
    const block = open()?.blocked ?? null;
    const now = block && SPOKEN_BLOCKS.has(block.reason) ? `${block.reason}:${String(block.mine)}` : '';
    if (now && now !== spokenBlock && block) options.speech.onHint(text(BLOCKED_LINES[block.reason], language));
    spokenBlock = now;
  }

  function draw(now: number) {
    const language = options.language();
    root.hidden = shown === null || (shown.kind === 'open' && options.covered());
    if (shown?.kind === 'asked') bar.style.width = `${((Math.max(0, shown.until - now) / TRADE_ANSWER_MS) * 100).toFixed(1)}%`;
    const kind = shown?.kind === 'open' ? `open-${shown.state.step}` : (shown?.kind ?? '');
    const back = now < backUntil;
    const next = JSON.stringify([language, shown, tab, draft, back, viewer(), shown ? (courier(shown.with)?.avatar ?? null) : null, options.progress()?.inventory ?? null, options.storage()]);
    if (next === key) return;
    const turned = root.dataset.kind !== kind;
    key = next;
    if (!shown) {
      delete root.dataset.kind;
      return root.replaceChildren();
    }
    const scrolled = ['.trade-sheet', '.trade-choices'].map((selector) => (turned ? 0 : (root.querySelector<HTMLElement>(selector)?.scrollTop ?? 0)));
    root.dataset.kind = kind;
    root.setAttribute('aria-label', text(LABELS[shown.kind], language));
    root.replaceChildren(el('div', { className: shown.kind === 'open' || shown.kind === 'done' ? 'trade-sheet' : 'duel-card trade-card' }, cardOf(shown, language, back)));
    ['.trade-sheet', '.trade-choices'].forEach((selector, at) => {
      const scroller = root.querySelector<HTMLElement>(selector);
      if (scroller) scroller.scrollTop = scrolled[at] ?? 0;
    });
    if (turned) root.querySelector<HTMLElement>('.primary:not(:disabled), .trade-choice')?.focus();
    speakBlock(language);
  }

  function onAsked(message: TradeAskedMessage) {
    set({ kind: 'asked', with: message.from, until: performance.now() + TRADE_ANSWER_MS });
    options.speech.onHint(text('trade.asked', options.language()));
    options.sound.play(TRADE_SOUNDS.asked);
  }

  function onAnswered(message: TradeAnsweredMessage) {
    const was = shown;
    if (message.yes || (was?.kind !== 'asking' && was?.kind !== 'asked')) return;
    set(null);
    if (was.kind === 'asking') options.toast('trade.no');
  }

  function onState(state: TradeStateMessage) {
    const was = open();
    if (!was || was.with !== state.with) {
      tab = 'team';
      spokenBlock = '';
      backUntil = 0;
    }
    // A "No, thanks" on the "swap?" screen, from either side, or a change that has both agree again.
    if (was?.with === state.with && was.step === 'confirm' && state.step === 'pick') {
      backUntil = performance.now() + BACK_SHOW_MS;
      options.sound.play(TRADE_SOUNDS.declined);
      options.speech.onHint(text('trade.backToPick', options.language()));
    }
    const readied = (state.mine.ready && !was?.mine.ready) || (state.theirs.ready && !was?.theirs.ready);
    if (readied) options.sound.play(TRADE_SOUNDS.ready);
    draft = state.mine.offer;
    set({ kind: 'open', with: state.with, state });
  }

  function onDone(message: TradeDoneMessage) {
    const was = shown;
    // `progress` comes after `trade.done`, so the team is still as it was before the swap.
    const stored = storedOnArrival(options.progress()?.team.length ?? 0, open()?.mine.offer ?? [], message.got);
    options.sound.play(TRADE_SOUNDS.done, 'keep');
    set({ kind: 'done', with: was?.with ?? '', gave: message.gave, got: message.got, stored, until: performance.now() + (stored > 0 ? SWAP_STORED_SHOW_MS : SWAP_SHOW_MS) });
  }

  function onEnded(message: TradeEndedMessage) {
    if (shown?.kind !== 'open') return;
    set(null);
    options.toast(ENDED_LINES[message.reason]);
  }

  /**
   * The server ends the trade and asks of a player whose connection drops, and what it said then
   * was lost: an ask card or trade screen still up can no longer be answered, so it goes. After your
   * yes on the "swap?" screen the swap may have happened just before the drop, so the toast waits
   * for the progress the server sends on the reconnection to say which.
   */
  function onReconnected() {
    const was = shown?.kind;
    if (was !== 'asking' && was !== 'asked' && was !== 'open') return;
    const state = open();
    if (state?.step === 'confirm' && state.mine.confirmed) {
      afterDrop = { progress: atYes, had: belongings(atYes), until: performance.now() + AFTER_DROP_WAIT_MS };
    } else if (was === 'open') {
      options.toast(ENDED_LINES.cancelled);
    }
    set(null);
  }

  /** Says whether the swap went through once fresh progress came after a drop, or that it is off if none comes. */
  function settleAfterDrop(now: number) {
    if (!afterDrop) return;
    const progress = options.progress();
    if (progress === afterDrop.progress && now < afterDrop.until) return;
    options.toast(progress !== afterDrop.progress && belongings(progress) !== afterDrop.had ? 'trade.done' : ENDED_LINES.cancelled);
    afterDrop = null;
  }

  function onRefused(message: Refused) {
    // The refusal's own toast says why; the card waiting on the ask goes, and a tray the server would not take goes back to its own.
    if (message.request === CLIENT_MESSAGES.tradeAsk && shown?.kind === 'asking') set(null);
    const state = open();
    if (message.request === CLIENT_MESSAGES.tradeOffer && state) draft = state.mine.offer;
  }

  return {
    joined: (joined) => {
      room = joined;
      const stops = [
        joined.onMessage(SERVER_MESSAGES.tradeAsked, onAsked),
        joined.onMessage(SERVER_MESSAGES.tradeAnswered, onAnswered),
        joined.onMessage(SERVER_MESSAGES.tradeState, onState),
        joined.onMessage(SERVER_MESSAGES.tradeDone, onDone),
        joined.onMessage(SERVER_MESSAGES.tradeEnded, onEnded),
        joined.onMessage(SERVER_MESSAGES.refused, onRefused),
      ];
      joined.onReconnect(onReconnected);
      return () => {
        for (const stop of stops) stop();
        joined.onReconnect.remove(onReconnected);
        if (room === joined) room = null;
        if (shown) set(null);
      };
    },
    ask: (to) => {
      send(CLIENT_MESSAGES.tradeAsk, { to });
      set({ kind: 'asking', with: to });
    },
    frame: (now) => {
      if ((shown?.kind === 'asked' || shown?.kind === 'done') && now >= shown.until) set(null);
      settleAfterDrop(now);
      draw(now);
    },
    overlay: () => (shown ? 'trade' : null),
    reset: () => {
      if (shown) set(null);
    },
    snapshot: (now) => ({
      trade: shown && {
        kind: shown.kind,
        with: shown.with,
        leftMs: shown.kind === 'asked' || shown.kind === 'done' ? Math.max(0, Math.round(shown.until - now)) : 0,
        step: shown.kind === 'open' ? shown.state.step : null,
        tab: shown.kind === 'open' ? tab : null,
        mine: shown.kind === 'open' ? shown.state.mine : null,
        theirs: shown.kind === 'open' ? shown.state.theirs : null,
        blocked: shown.kind === 'open' ? shown.state.blocked : null,
        backToPick: shown.kind === 'open' && now < backUntil,
        gave: shown.kind === 'done' ? shown.gave : [],
        got: shown.kind === 'done' ? shown.got : [],
        stored: shown.kind === 'done' ? shown.stored : 0,
      },
    }),
  };
}
