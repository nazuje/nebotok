import { CLIENT_MESSAGES, type Language, type StringId } from '@nebotok/core';
import { createBubbleTags, type BubbleTags } from './bubble-tags.ts';
import { SEND_GAP_MS, TOGETHER, bubbleSounds, bubbleWords } from './bubbles-model.ts';
import type { WorldRoom } from './connection.ts';
import { button, el, icon, pictureButton } from './dom.ts';
import { closeButton, pictureIcon } from './pictures.ts';
import type { SoundPlayer } from './sound.ts';
import type { Speech } from './speech.ts';
import { text } from './strings.ts';
import type { ShownPlayer } from './world-view.ts';

/** A speech bubble with three dots, the picture on the bubble button. */
const BUTTON_ICON = 'M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1 -3 3h-8l-5 4v-4h-1a3 3 0 0 1 -3 -3v-9a3 3 0 0 1 3 -3zM7.5 9a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0 -3zM12 9a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0 -3zM16.5 9a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0 -3z';
/** How many sent and seen bubbles the test hook keeps. */
const KEPT = 20;

/** Phrases and emotes as the test hook shows them. */
export type TestTogether = {
  /** Whether the bubble button shows, and whether its grid is open. */
  button: boolean;
  open: boolean;
  /** The bubbles this page sent, oldest first, with when in page ms. */
  sent: { id: string; at: number }[];
  /** How many taps on the grid were held back because they came too soon after the last bubble. */
  held: number;
  /** The bubbles over couriers now, by who shows them, with a phrase's words in the player's language. */
  shown: { who: string; self: boolean; id: string; words: string | null }[];
  /** The bubbles this page has seen appear over couriers, oldest first, with when in page ms. */
  seen: { who: string; self: boolean; id: string; at: number }[];
};

export type BubblesOptions = {
  language(): Language;
  /** Everyone in the world as this page draws them. */
  couriers(): readonly ShownPlayer[];
  /** Whether the bubble button may show: the world is up with nothing over it, and connected. */
  free(): boolean;
  speech: Pick<Speech, 'say' | 'has' | 'speaking'>;
  readToMe(): boolean;
  sound: Pick<SoundPlayer, 'play' | 'state'>;
  /** A short message at the bottom of the screen. */
  toast(id: StringId): void;
  /** The grid opened or closed, so input may change. */
  changed(): void;
};

export type Bubbles = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Called every frame. */
  frame(now: number): void;
  /** Whether the grid is open over the world. */
  isOpen(): boolean;
  /** The bubbles over couriers, for the name tags to place. */
  readonly tags: Pick<BubbleTags, 'place'>;
  /** Closes the grid and forgets what was seen, as when the world is left. */
  reset(): void;
  snapshot(): { together: TestTogether };
};

/**
 * Phrases and emotes (docs/design.md, "Together"): the bubble button at the bottom right of the
 * world opens a grid of emote pictures and phrases with their words. One tap sends `say` and
 * closes it; a tap too soon after the last bubble is held back with a short message, since the
 * server would drop it. Bubbles come back to every page in the room state; each appears over its
 * courier (bubble-tags.ts) with a chirp, and your own phrase is read to you while sounds are on,
 * others' with "Read to me" (bubbles-model.ts, `bubbleSounds`). A tap on a phrase's bubble reads it.
 */
export function createBubbles(buttonRoot: HTMLButtonElement, gridRoot: HTMLElement, tagsRoot: HTMLElement, options: BubblesOptions): Bubbles {
  let room: WorldRoom | null = null;
  let open = false;
  /** The language the grid and the button's label were last made in. */
  let drawn = '';
  let labelled = '';
  let nextAt = 0;
  let held = 0;
  let sent: TestTogether['sent'] = [];
  let seen: TestTogether['seen'] = [];
  /** The bubble each courier showed last frame, as `id:count`, or '' for none. */
  const last = new Map<string, string>();

  buttonRoot.append(icon(BUTTON_ICON));
  buttonRoot.addEventListener('click', () => setOpen(!open));
  gridRoot.addEventListener('click', (event) => {
    if (event.target === gridRoot) setOpen(false);
  });
  gridRoot.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });

  const hear = (id: string) => {
    const words = bubbleWords(id, options.language());
    if (words !== null) options.speech.say(null, words);
  };
  const tags = createBubbleTags(tagsRoot, { language: () => options.language(), hear });

  function setOpen(next: boolean) {
    if (next === open) return;
    open = next;
    gridRoot.hidden = !open;
    buttonRoot.setAttribute('aria-expanded', String(open));
    if (open) {
      draw(options.language());
      gridRoot.querySelector<HTMLElement>('.say-emote')?.focus({ preventScroll: true });
    }
    options.changed();
  }

  function send(id: string) {
    const now = performance.now();
    if (!room) return;
    if (now < nextAt) {
      held += 1;
      options.toast('together.wait');
      return;
    }
    room.send(CLIENT_MESSAGES.say, { id });
    nextAt = now + SEND_GAP_MS;
    sent = [...sent, { id, at: Math.round(now) }].slice(-KEPT);
    setOpen(false);
  }

  function draw(language: Language) {
    if (language === drawn) return;
    drawn = language;
    gridRoot.setAttribute('aria-label', text('together.button', language));
    const emotes = TOGETHER.emotes.map((emote) => {
      const made = button('say-emote', '', () => send(emote.id));
      made.dataset.say = emote.id;
      made.setAttribute('aria-label', emote.name[language]);
      made.append(pictureIcon(emote.picture, 48));
      return el('li', {}, [made]);
    });
    const phrases = TOGETHER.phrases.map((phrase) => {
      const made = pictureButton('say-phrase', pictureIcon(phrase.picture, 32), phrase.text[language], () => send(phrase.id));
      made.dataset.say = phrase.id;
      return el('li', {}, [made]);
    });
    gridRoot.replaceChildren(
      el('div', { className: 'say-card' }, [
        el('div', { className: 'say-head' }, [el('h2', { className: 'say-title', text: text('together.button', language) }), closeButton('say-close', text('together.close', language), () => setOpen(false))]),
        el('h3', { className: 'say-heading', text: text('together.emotes', language) }),
        el('ul', { className: 'say-emotes' }, emotes),
        el('h3', { className: 'say-heading', text: text('together.phrases', language) }),
        el('ul', { className: 'say-phrases' }, phrases),
      ]),
    );
  }

  /** A bubble just appeared over `player`: the chirp, and its words read aloud when they should be. */
  function appeared(player: ShownPlayer, now: number) {
    const words = bubbleWords(player.bubble, options.language());
    const heard = bubbleSounds({
      self: player.self,
      words,
      hasClip: words !== null && options.speech.has(null, words),
      soundsOn: options.sound.state().on,
      readToMe: options.readToMe(),
      speaking: options.speech.speaking() !== null,
    });
    if (heard.chirp) options.sound.play('world.bubble');
    if (heard.read !== null) options.speech.say(null, heard.read);
    seen = [...seen, { who: player.name, self: player.self, id: player.bubble, at: Math.round(now) }].slice(-KEPT);
  }

  function listen(now: number) {
    const couriers = options.couriers();
    const here = new Set<string>();
    for (const player of couriers) {
      here.add(player.id);
      const key = player.bubble === '' ? '' : `${player.bubble}:${player.bubbleCount}`;
      if (key !== '' && key !== last.get(player.id)) appeared(player, now);
      last.set(player.id, key);
    }
    for (const id of last.keys()) if (!here.has(id)) last.delete(id);
  }

  return {
    joined: (joined) => {
      room = joined;
      return () => {
        if (room === joined) room = null;
        setOpen(false);
      };
    },
    frame: (now) => {
      const language = options.language();
      const free = room !== null && options.free();
      buttonRoot.hidden = !free;
      if (labelled !== language) {
        labelled = language;
        buttonRoot.setAttribute('aria-label', text('together.button', language));
      }
      if (!free) setOpen(false);
      if (open) draw(language);
      listen(now);
    },
    isOpen: () => open,
    tags,
    reset: () => {
      setOpen(false);
      last.clear();
    },
    snapshot: () => {
      const couriers = options.couriers();
      return {
        together: {
          button: !buttonRoot.hidden,
          open,
          sent,
          held,
          shown: tags.shown().map((shown) => {
            const player = couriers.find((each) => each.id === shown.player);
            return { who: player?.name ?? '', self: player?.self ?? false, id: shown.bubble, words: shown.words };
          }),
          seen,
        },
      };
    },
  };
}
