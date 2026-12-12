import type { Language, PictureId, StringId, TradeBlock, TradeSlotView } from '@nebotok/core';
import { levelBadge } from './arena/arena-buttons.ts';
import { itemName, speciesName } from './battle-content.ts';
import { itemIcon } from './bag-screen.ts';
import { creaturePortrait } from './creature-art.ts';
import { firstFriendLine } from './creature-card.ts';
import { el } from './dom.ts';
import { pictureIcon } from './pictures.ts';
import { format, text } from './strings.ts';
import { BLOCKED_LINES } from './trade-model.ts';

/** The trade screen's pieces that only draw (src/trades.ts holds what they do). */

/** What a slot holds, said in words for screen readers. */
export function slotLabel(slot: TradeSlotView, language: Language): string {
  if ('item' in slot) return `${itemName(slot.item, language)} ${format('bag.count', language, { count: slot.count })}`;
  const { species, level, nickname } = slot.creature;
  return `${nickname ?? speciesName(species, language)}, ${levelBadge(level, language)}`;
}

/** A slot's picture, level or count and name, with a creature's first friend. */
export function slotParts(slot: TradeSlotView, language: Language): HTMLElement[] {
  if ('item' in slot) {
    return [
      el('span', { className: 'trade-art' }, [itemIcon(slot.item), el('span', { className: 'trade-count', text: format('bag.count', language, { count: slot.count }) })]),
      el('span', { className: 'trade-name', text: itemName(slot.item, language) }),
    ];
  }
  const { species, level, nickname, firstFriend } = slot.creature;
  return [
    el('span', { className: 'trade-art' }, [creaturePortrait(species), el('span', { className: 'level-badge', text: String(level) })]),
    el('span', { className: 'trade-name', text: nickname ?? speciesName(species, language) }),
    ...firstFriendLine(firstFriend, language, 'trade-friend', 16),
  ];
}

/** A tray's slot that holds nothing yet: a dashed box with a plus. */
export const emptySlot = (): HTMLElement => el('span', { className: 'trade-empty', attrs: { 'aria-hidden': 'true' } }, [pictureIcon('plus', 24)]);

/** The picture a block shows beside its words. */
const BLOCKED_PICTURES: Readonly<Record<TradeBlock['reason'], PictureId>> = { empty: 'plus', noStanding: 'heart', full: 'lock', bagFull: 'bag-full' };

/** Blocks read aloud with "Read to me", which have voice clips. */
export const SPOKEN_BLOCKS: ReadonlySet<TradeBlock['reason']> = new Set(['noStanding', 'full', 'bagFull']);

/** Why the trays cannot be swapped yet, as a picture and words, with a speaker for the spoken ones. */
export function blockedNotice(block: TradeBlock, language: Language, speaker: (line: string) => HTMLElement[]): HTMLElement {
  const line = text(BLOCKED_LINES[block.reason], language);
  return el('p', { className: 'trade-blocked', attrs: { 'data-reason': block.reason, 'data-mine': String(block.mine), role: 'status' } }, [
    pictureIcon(BLOCKED_PICTURES[block.reason], 32, { className: 'trade-blocked-picture' }),
    el('span', { text: line }),
    ...(SPOKEN_BLOCKS.has(block.reason) ? speaker(line) : []),
  ]);
}

/** A heading with a picture before its words. */
export const pictureHeading = (tag: 'h2' | 'h3', className: string, picture: PictureId, words: StringId, language: Language): HTMLElement =>
  el(tag, { className }, [pictureIcon(picture, 32), el('span', { text: text(words, language) })]);

/** One side of the "swap?" screen and of the swap itself: every slot big, or a gift when nothing goes this way. */
export function swapSide(className: string, heading: StringId, slots: readonly TradeSlotView[], language: Language): HTMLElement {
  const list =
    slots.length === 0
      ? [el('li', { className: 'trade-swap-slot trade-gift' }, [pictureIcon('gift', 48), el('span', { className: 'trade-name', text: text('trade.gift', language) })])]
      : slots.map((slot) => el('li', { className: 'trade-swap-slot', attrs: { 'aria-label': slotLabel(slot, language) } }, slotParts(slot, language)));
  return el('section', { className: `trade-swap-side ${className}` }, [el('h3', { className: 'trade-swap-heading', text: text(heading, language) }), el('ul', { className: 'trade-swap-list' }, list)]);
}
