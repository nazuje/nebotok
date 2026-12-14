import { CLIENT_MESSAGES, islandOpen, type Language, type Point, type WorldMap } from '@nebotok/core';
import type { WorldRoom } from './connection.ts';
import { el, pictureButton } from './dom.ts';
import { islandById } from './islands.ts';
import { pictureIcon } from './pictures.ts';
import type { RequestPacer } from './request-pacer.ts';
import { text } from './strings.ts';

export type GlideOverlay = 'glide';

/** The glide card up, for the test hook: the islands a glide spot reaches, or the glide under way. */
export type TestGlide = { kind: 'pick' | 'gliding'; from: string | null; islands: { id: string; open: boolean }[] };

export type GlidesOptions = {
  language(): Language;
  /** The map and your own courier's tile on it, once both are known and you are not gliding. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** Your story's flags, as the server last sent them, for which islands are open to you. */
  flags(): readonly string[];
  /** Whether your courier is gliding, as the server last said. */
  gliding(): boolean;
  requests: RequestPacer;
  /** The glide card went up or away, so the page shows another screen and input may change. */
  changed(): void;
};

export type Glides = {
  /** Listens to a joined room. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Opens the card of the glide spot `glide` the courier stands beside: the islands it reaches. */
  open(glide: string): void;
  /** Called every frame. */
  frame(): void;
  overlay(): GlideOverlay | null;
  /** Forgets the card, as when the world is left. */
  reset(): void;
  snapshot(): { glide: TestGlide | null };
};

function glidingCard(language: Language): Node[] {
  return [el('div', { className: 'duel-faces glide-flying' }, [pictureIcon('glide', 64)]), el('p', { className: 'duel-line', text: text('glide.gliding', language), attrs: { role: 'status' } })];
}

type Shown = { readonly kind: 'pick'; readonly from: string } | { readonly kind: 'gliding' };

/**
 * Gliding between islands (docs/design.md, "Islands"; docs/protocol.md, "Islands and gliding"). Using a glide
 * spot opens a card with a big picture button for each island it reaches; one the story has not
 * opened yet is greyed out with a lock. A tap sends `glide.start`, and while the server says the
 * courier is gliding the card shows the glide until it lands, on the other island's map. A refusal
 * is the toast every refusal gets.
 */
export function createGlides(root: HTMLElement, options: GlidesOptions): Glides {
  let room: WorldRoom | null = null;
  let picking: string | null = null;
  let shownKind: Shown['kind'] | null = null;
  let key = '';

  const shown = (): Shown | null => (options.gliding() ? { kind: 'gliding' } : picking !== null ? { kind: 'pick', from: picking } : null);
  const reaches = (from: string): readonly string[] => options.standing()?.map.glides[from]?.reaches ?? [];
  const islands = (from: string) =>
    reaches(from).flatMap((id) => {
      const island = islandById(id);
      return island ? [{ island, open: islandOpen(island, options.flags()) }] : [];
    });

  function pick(next: string | null) {
    picking = next;
    settle();
    // At once rather than on the next frame, so a quick second tap never lands on a card already closed.
    draw();
  }

  /** Tells the page when the card goes up or away, whether by a tap or by the server's word. */
  function settle() {
    const kind = shown()?.kind ?? null;
    if ((kind === null) === (shownKind === null)) {
      shownKind = kind;
      return;
    }
    shownKind = kind;
    options.changed();
  }

  function startGlide(to: string) {
    const at = room;
    if (at) options.requests.send(() => at.send(CLIENT_MESSAGES.glideStart, { to }));
    pick(null);
  }

  function pickCard(from: string, language: Language): Node[] {
    const buttons = islands(from).map(({ island, open }) => {
      const name = island.name[language];
      const made = pictureButton(`${open ? 'primary' : 'secondary'} glide-island`, pictureIcon(island.picture, 48), open ? name : `${name}: ${text('glide.locked', language)}`, () => startGlide(island.id));
      made.dataset.island = island.id;
      made.disabled = !open;
      if (!open) made.append(pictureIcon('lock', 32));
      return made;
    });
    return [
      el('div', { className: 'duel-faces' }, [pictureIcon('glide', 64)]),
      el('h2', { className: 'duel-title', text: text('glide.title', language) }),
      el('div', { className: 'glide-islands' }, buttons),
      pictureButton('secondary duel-close glide-close', pictureIcon('cross', 32), text('glide.close', language), () => pick(null)),
    ];
  }

  function draw() {
    const language = options.language();
    const card = shown();
    root.hidden = card === null;
    const next = JSON.stringify([language, card, card?.kind === 'pick' ? islands(card.from).map(({ island, open }) => [island.id, open]) : null]);
    if (next === key) return;
    key = next;
    if (!card) return root.replaceChildren();
    root.dataset.kind = card.kind;
    root.setAttribute('aria-label', text(card.kind === 'pick' ? 'glide.title' : 'glide.gliding', language));
    root.replaceChildren(el('div', { className: 'duel-card glide-card' }, card.kind === 'pick' ? pickCard(card.from, language) : glidingCard(language)));
    root.querySelector<HTMLElement>('.primary:not(:disabled)')?.focus();
  }

  window.addEventListener('keydown', (event) => {
    if (picking === null || event.code !== 'Escape' || event.repeat) return;
    event.preventDefault();
    pick(null);
  });

  return {
    joined: (joined) => {
      room = joined;
      return () => {
        if (room === joined) room = null;
        pick(null);
      };
    },
    open: (glide) => {
      if (!room || options.gliding() || reaches(glide).length === 0) return;
      pick(glide);
    },
    frame: () => {
      // A card for a glide spot the courier no longer stands by, as after a battle or a drop, goes.
      if (picking !== null && !options.gliding() && reaches(picking).length === 0) picking = null;
      settle();
      draw();
    },
    overlay: () => (shown() ? 'glide' : null),
    reset: () => pick(null),
    snapshot: () => {
      const card = shown();
      return { glide: card && { kind: card.kind, from: card.kind === 'pick' ? card.from : null, islands: card.kind === 'pick' ? islands(card.from).map(({ island, open }) => ({ id: island.id, open })) : [] } };
    },
  };
}
