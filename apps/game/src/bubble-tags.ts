import { bubbleOf, type Language } from '@nebotok/core';
import { TOGETHER, bubbleWords } from './bubbles-model.ts';
import { el } from './dom.ts';
import { TAG_GAP, stackTags, type TagBox } from './names.ts';
import { pictureIcon } from './pictures.ts';
import type { NameLabel } from './world-scene.ts';

/** A bubble over a courier as placed last frame, for the test hook. */
export type ShownBubble = { readonly player: string; readonly bubble: string; readonly words: string | null; readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type BubbleTags = {
  /** Places each courier's bubble just above its name tag (or its head, for your own), clear of every tag and other bubble. */
  place(labels: readonly NameLabel[], tags: readonly TagBox[]): void;
  /** The bubbles placed last frame. */
  shown(): readonly ShownBubble[];
};

export type BubbleTagsOptions = {
  language(): Language;
  /** A phrase's bubble was tapped: read it aloud. */
  hear(bubble: string): void;
};

type Tag = { readonly key: string; readonly bubble: string; readonly words: string | null; readonly element: HTMLElement };

/**
 * The emote and phrase bubbles over couriers, as HTML beside the name tags (names.ts). An emote
 * shows its picture; a phrase its picture and words in the player's own language, and a tap on it
 * reads them aloud. A new bubble replaces the one before, popping in again even when it is the same.
 */
export function createBubbleTags(root: HTMLElement, options: BubbleTagsOptions): BubbleTags {
  const tags = new Map<string, Tag>();
  let shown: ShownBubble[] = [];

  const make = (id: string, language: Language): HTMLElement | null => {
    const bubble = bubbleOf(TOGETHER, id);
    if (!bubble) return null;
    if (bubble.kind === 'emote') return el('span', { className: 'bubble bubble-emote', attrs: { role: 'img', 'aria-label': bubble.emote.name[language] } }, [pictureIcon(bubble.emote.picture, 32)]);
    const words = bubble.phrase.text[language];
    const made = el('button', { className: 'bubble bubble-phrase', attrs: { type: 'button', 'aria-label': words } }, [pictureIcon(bubble.phrase.picture, 32), el('span', { className: 'bubble-words', text: words })]);
    made.addEventListener('click', () => options.hear(id));
    return made;
  };

  return {
    place: (labels, boxes) => {
      const language = options.language();
      const seen = new Set<string>();
      for (const label of labels) {
        if (label.bubble === '') continue;
        const key = `${label.bubble}:${label.bubbleCount}:${language}`;
        if (tags.get(label.id)?.key === key) {
          seen.add(label.id);
          continue;
        }
        const element = make(label.bubble, language);
        tags.get(label.id)?.element.remove();
        tags.delete(label.id);
        if (!element) continue;
        seen.add(label.id);
        root.append(element);
        tags.set(label.id, { key, bubble: label.bubble, words: bubbleWords(label.bubble, language), element });
      }
      for (const [id, tag] of tags) {
        if (seen.has(id)) continue;
        tag.element.remove();
        tags.delete(id);
      }
      // A bubble sits on its courier's name tag where it has one; your own courier has none.
      const above = new Map(boxes.map((box) => [box.id, box.y - TAG_GAP]));
      const wanted = labels.flatMap((label) => {
        const tag = tags.get(label.id);
        return tag ? [{ id: label.id, name: label.name, x: label.x, y: above.get(label.id) ?? label.y, width: tag.element.offsetWidth, height: tag.element.offsetHeight }] : [];
      });
      const placed = stackTags(wanted, boxes);
      shown = placed.flatMap((box) => {
        const tag = tags.get(box.id);
        if (!tag) return [];
        tag.element.style.transform = `translate(${Math.round(box.x)}px, ${Math.round(box.y)}px)`;
        return [{ player: box.id, bubble: tag.bubble, words: tag.words, x: box.x, y: box.y, width: box.width, height: box.height }];
      });
    },
    shown: () => shown,
  };
}
