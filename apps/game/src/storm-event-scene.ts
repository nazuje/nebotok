import { spriteFor } from '@nebotok/core';
import type { GameObjects } from 'phaser';
import { animationKey, spriteTexture } from './sprites.ts';
import type { ShownWisp, StormShown } from './storm-event-model.ts';
import { PLAYER_DEPTH, type WorldScene } from './world-scene.ts';
import { TILE } from './zoom.ts';

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = () => REDUCED_MOTION.matches;

const DIM_COLOUR = 0x1b1b3a;
const DIM_ALPHA = 0.34;
/** Over the map's tile layers and under couriers, characters and wisps, so they stand out of the dark. */
export const DIM_DEPTH = 50;
/** The dim reaches past the screen's edges, so a camera shake never shows an undimmed strip. */
const DIM_MARGIN = 24;
const FADE_MS = 600;
/** A wisp drifting one tile glides there over this long. */
const DRIFT_MS = 450;
const PUFF_MS = 280;
const PUFF_SCALE = 2;
/** Streaks of wind blowing across the screen while the storm is over your island. */
const WIND_STREAKS = 7;
const WIND_COLOUR = 0xffffff;
const WIND_ALPHA = 0.4;
const WIND_PX = { length: 22, thick: 1 } as const;
const WIND_MS = 1_500;
/** The rainbow over a calmed island and the cloud of one that drifted, over the map, under the storm band and story cues. */
export const SKY_DEPTH = 8_500;
const RAINBOW_SCALE = 5;
const CLOUD_SCALE = 3;
const CLOUD_AWAY_MS = 2_600;
/** Where the rainbow or the cloud floats, as a share of the screen's height from the top. */
const ENDING_AT = 0.38;

type Ending = { readonly kind: 'calmed' | 'drifted'; readonly sprite: GameObjects.Sprite };

/** What the storm draws now, for the test hook. */
export type DrawnStormSky = { readonly dark: boolean; readonly wind: boolean; readonly wisps: number; readonly ending: 'rainbow' | 'cloud' | null };

const wispArt = (gust: boolean) => spriteFor.picture(gust ? 'storm-gust' : 'storm-wisp');
const wispDepth = (y: number) => PLAYER_DEPTH + y * TILE + TILE / 2 + 0.2;

/**
 * The storm over your island in the world (docs/design.md, "Storm events"): a dark sky with wind
 * blowing across it and the wisps drifting on the paths, each popping with a puff. A calmed storm
 * leaves a rainbow, one that drifted away a cloud sailing off. Reduced motion keeps every picture
 * and drops the movement.
 */
export class StormSky {
  private readonly scene: WorldScene;
  private dim: GameObjects.Rectangle | null = null;
  private dark = false;
  private wind: GameObjects.Rectangle[] = [];
  private windSize = '';
  private readonly wisps = new Map<number, { sprite: GameObjects.Sprite; gust: boolean; x: number; y: number }>();
  private ending: Ending | null = null;
  private readonly dimAlpha: number;

  /** `dimAlpha`: how dark the sky gets, darker for the great storm. */
  constructor(scene: WorldScene, dimAlpha = DIM_ALPHA) {
    this.scene = scene;
    this.dimAlpha = dimAlpha;
  }

  /** Called every frame with what the page shows of the storm on the map drawn now, and its wisps there. */
  draw(shown: StormShown, wisps: readonly ShownWisp[]): void {
    this.drawDark(shown === 'here');
    this.drawWind(shown === 'here' && !reducedMotion());
    if (shown === 'here') this.drawWisps(wisps);
    else this.clearWisps(shown);
    this.drawEnding(shown === 'calmed' || shown === 'drifted' ? shown : null);
  }

  drawn(): DrawnStormSky {
    return { dark: this.dark, wind: this.wind.length > 0, wisps: this.wisps.size, ending: this.ending ? (this.ending.kind === 'calmed' ? 'rainbow' : 'cloud') : null };
  }

  private drawDark(dark: boolean): void {
    const { scene } = this;
    const camera = scene.cameras.main;
    if (dark && !this.dim) this.dim = scene.add.rectangle(-DIM_MARGIN, -DIM_MARGIN, 1, 1, DIM_COLOUR, 1).setOrigin(0).setScrollFactor(0).setDepth(DIM_DEPTH).setAlpha(0);
    const dim = this.dim;
    if (!dim) return;
    dim.setSize(camera.width + DIM_MARGIN * 2, camera.height + DIM_MARGIN * 2);
    if (dark === this.dark) return;
    this.dark = dark;
    scene.tweens.killTweensOf(dim);
    scene.tweens.add({ targets: dim, alpha: dark ? this.dimAlpha : 0, duration: reducedMotion() ? 0 : FADE_MS, ease: 'Sine.easeInOut' });
  }

  /** The streaks, made again whenever the screen's size changes so they cross all of it. */
  private drawWind(blowing: boolean): void {
    const { scene } = this;
    const { width, height } = scene.cameras.main;
    const size = blowing ? `${width}x${height}` : '';
    if (size === this.windSize) return;
    this.windSize = size;
    for (const streak of this.wind) {
      scene.tweens.killTweensOf(streak);
      streak.destroy();
    }
    this.wind = [];
    if (!blowing) return;
    for (let at = 0; at < WIND_STREAKS; at += 1) {
      // Even rows with a fixed stagger, so the wind looks the same on every screen and in every screenshot.
      const y = Math.round(((at + 0.5) / WIND_STREAKS) * height);
      const streak = scene.add.rectangle(width + WIND_PX.length, y, WIND_PX.length, WIND_PX.thick, WIND_COLOUR, WIND_ALPHA).setOrigin(0, 0.5).setScrollFactor(0).setDepth(SKY_DEPTH);
      scene.tweens.add({ targets: streak, x: -WIND_PX.length * 2, duration: WIND_MS, delay: ((at * 3) % WIND_STREAKS) * (WIND_MS / WIND_STREAKS), repeat: -1 });
      this.wind.push(streak);
    }
  }

  private drawWisps(wisps: readonly ShownWisp[]): void {
    const { scene } = this;
    const seen = new Set<number>();
    for (const wisp of wisps) {
      seen.add(wisp.id);
      const x = wisp.x * TILE + TILE / 2;
      const y = wisp.y * TILE + TILE / 2;
      const known = this.wisps.get(wisp.id);
      if (!known) {
        const art = wispArt(wisp.gust);
        const sprite = scene.add.sprite(x, y, spriteTexture(scene, art), 'a').setDepth(wispDepth(wisp.y));
        if (!reducedMotion()) {
          sprite.play(animationKey(art, 'drift'));
          scene.tweens.add({ targets: sprite, alpha: { from: 0, to: 1 }, duration: FADE_MS });
        }
        this.wisps.set(wisp.id, { sprite, gust: wisp.gust, x: wisp.x, y: wisp.y });
        continue;
      }
      if (known.gust !== wisp.gust) {
        const art = wispArt(wisp.gust);
        known.sprite.setTexture(spriteTexture(scene, art), 'a');
        if (!reducedMotion()) known.sprite.play(animationKey(art, 'drift'));
        known.gust = wisp.gust;
      }
      if (known.x === wisp.x && known.y === wisp.y) continue;
      known.x = wisp.x;
      known.y = wisp.y;
      known.sprite.setDepth(wispDepth(wisp.y));
      scene.tweens.killTweensOf(known.sprite);
      if (reducedMotion()) known.sprite.setPosition(x, y);
      else scene.tweens.add({ targets: known.sprite, x, y, alpha: 1, duration: DRIFT_MS, ease: 'Sine.easeInOut' });
    }
    for (const [id, known] of this.wisps) {
      if (seen.has(id)) continue;
      this.wisps.delete(id);
      this.puff(known.sprite);
    }
  }

  /** A popped wisp swells and fades; reduced motion only fades it. */
  private puff(sprite: GameObjects.Sprite): void {
    const { scene } = this;
    scene.tweens.killTweensOf(sprite);
    const grow = reducedMotion() ? {} : { scale: PUFF_SCALE };
    scene.tweens.add({ targets: sprite, alpha: 0, ...grow, duration: PUFF_MS, ease: 'Quad.easeOut', onComplete: () => sprite.destroy() });
  }

  /** The storm is over: a calmed one's wisps pop, a drifted one's blow away with it, and any other just go. */
  private clearWisps(shown: StormShown): void {
    for (const { sprite } of this.wisps.values()) {
      if (shown === 'calmed') this.puff(sprite);
      else if (shown === 'drifted' && !reducedMotion()) {
        this.scene.tweens.killTweensOf(sprite);
        this.scene.tweens.add({ targets: sprite, x: sprite.x + TILE * 3, alpha: 0, duration: FADE_MS * 2, ease: 'Sine.easeIn', onComplete: () => sprite.destroy() });
      } else sprite.destroy();
    }
    this.wisps.clear();
  }

  private drawEnding(kind: 'calmed' | 'drifted' | null): void {
    if (kind === (this.ending?.kind ?? null)) return;
    const { scene } = this;
    if (this.ending) {
      const { sprite } = this.ending;
      scene.tweens.killTweensOf(sprite);
      scene.tweens.add({ targets: sprite, alpha: 0, duration: reducedMotion() ? 0 : FADE_MS, onComplete: () => sprite.destroy() });
      this.ending = null;
    }
    if (kind === null) return;
    const { width, height } = scene.cameras.main;
    const art = spriteFor.picture(kind === 'calmed' ? 'rainbow' : 'storm-cloud');
    const sprite = scene.add
      .sprite(width / 2, Math.round(height * ENDING_AT), spriteTexture(scene, art), 'still')
      .setScrollFactor(0)
      .setDepth(SKY_DEPTH)
      .setScale(kind === 'calmed' ? RAINBOW_SCALE : CLOUD_SCALE)
      .setAlpha(0);
    this.ending = { kind, sprite };
    if (reducedMotion()) {
      sprite.setAlpha(1);
      return;
    }
    scene.tweens.add({ targets: sprite, alpha: 1, duration: FADE_MS });
    if (kind === 'drifted') scene.tweens.add({ targets: sprite, x: width + TILE * CLOUD_SCALE, duration: CLOUD_AWAY_MS, delay: FADE_MS, ease: 'Sine.easeIn' });
  }
}
