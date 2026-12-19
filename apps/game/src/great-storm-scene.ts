import { spriteFor, type GreatStage, type GreatView, type Point } from '@nebotok/core';
import type { GameObjects } from 'phaser';
import { GREAT, type EdgeArrow, type ShownSpot } from './great-storm-model.ts';
import { animationKey, spriteTexture } from './sprites.ts';
import { DIM_DEPTH, SKY_DEPTH, StormSky } from './storm-event-scene.ts';
import type { ShownWisp, StormShown } from './storm-event-model.ts';
import { PLAYER_DEPTH, type WorldScene } from './world-scene.ts';
import { TILE } from './zoom.ts';

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = () => REDUCED_MOTION.matches;

/** Darker than an ordinary storm's sky. */
const GREAT_DIM_ALPHA = 0.48;
/** Oblakojed over the island and its endings: over the wind and the rainbow, under the storm band. */
const CLOUD_DEPTH = SKY_DEPTH + 100;
/** The eye over the lit spots: over couriers and characters, under the wind. */
const EYE_DEPTH = SKY_DEPTH - 100;
/** The lit spots and the shrine's glow: over the dark, under couriers. */
const LIGHT_DEPTH = DIM_DEPTH + 1;
/** The arrow over the lit spot to walk to, over couriers. */
const ARROW_DEPTH = PLAYER_DEPTH + 4_000;
/** The arrow at the screen's edge toward a lit spot off screen: twice the size of the one over a spot, bobbing toward it. */
const EDGE_SCALE = 2;
/**
 * Oblakojed floats screen-fixed with its bottom this many tiles above the middle of the screen,
 * where your courier stands, so it never hides your courier. Its whole-number scale keeps it within
 * this share of the screen's height (clear of the card at the top) and two thirds of its width.
 */
const CLOUD_ABOVE_TILES = 1.5;
const CLOUD_HEIGHT_SHARE = 0.2;
const CLOUD_WIDTH_SHARE = 2 / 3;
const CLOUD_SCALE_MAX = 3;
const CLOUD_PX = 64;
const CLOUD_PX_TALL = 32;
/** The cloud with its eye floats over the eye mark, as wide as fits inside the ring of lit spots. */
const EYE_SCALE = ((GREAT.ringRadius - 0.5) * TILE) / (CLOUD_PX / 2);
const ARRIVE_MS = 4_000;
const FADE_MS = 600;
const BOB_PX = 3;
const BOB_MS = 900;
const PULSE_MS = 700;
const HELD_SCALE = 1.3;
const BEAM_MS = 800;
const BEAM_WIDTH = 2;
const SHRINE_BEAM_TILES = 10;
/** The calm cloud shrinks and floats off east after a breath. */
const CALM_DELAY_MS = 1_500;
const CALM_AWAY_MS = 9_000;
const CALM_SHRINK = 0.6;
const SLEEPY_DELAY_MS = 1_200;
const SLEEPY_AWAY_MS = 5_000;

/** What the great storm draws from, each frame. */
export type GreatDraw = {
  readonly shown: StormShown;
  readonly view: GreatView;
  readonly stage: GreatStage | '';
  readonly wisps: readonly ShownWisp[];
  /** The eye mark on the map drawn, while it is the storm's. */
  readonly eye: Point | null;
  readonly spots: readonly ShownSpot[];
  /** The lit spot the arrow bobs over. */
  readonly arrow: Point | null;
  /** The arrow at the screen's edge pointing toward that spot while it is off screen. */
  readonly edge: EdgeArrow | null;
  readonly beams: number;
  /** Your own island's shrine while the storm is on another island; null otherwise. */
  readonly shrine: Point | null;
  /** Whether that shrine has sent its light this stage. */
  readonly beacon: boolean | null;
};

/** What the great storm draws now, for the test hook. */
export type DrawnGreatSky = {
  readonly dark: boolean;
  readonly wisps: number;
  /** Oblakojed (or the swirl) over the island, over the eye, or neither. */
  readonly cloud: 'sky' | 'eye' | null;
  readonly spots: number;
  readonly held: number;
  readonly arrow: Point | null;
  /** The arrow at the screen's edge, in the camera's pixels, while the lit spot is off screen. */
  readonly edge: EdgeArrow | null;
  /** Beams drawn reaching the storm since it came. */
  readonly beams: number;
  readonly shrineGlow: boolean;
  /** Beams drawn leaving your shrine since the storm came. */
  readonly shrineBeams: number;
  readonly ending: 'calmed' | 'drifted' | null;
  readonly rainbow: boolean;
};

/** The storm form's sprite for `view`, and its calm and sleepy one. */
const stormArt = (view: GreatView) => spriteFor.cue(view === 'swirl' ? 'great-swirl' : 'oblakojed-storm');
const calmArt = (view: GreatView) => spriteFor.cue(view === 'swirl' ? 'great-swirl-calm' : 'oblakojed-calm');
const tileCentre = (tile: Point) => ({ x: tile.x * TILE + TILE / 2, y: tile.y * TILE + TILE / 2 });

/**
 * The great storm in the world (docs/design.md, "The great storm"): a darker sky with the wisps
 * (an ordinary storm's `StormSky`), Oblakojed drifting in over the island (a swirl for a courier
 * who has not met it, hungry for a friend), its eye over the eye mark with the lit spots glowing on
 * the ring and an arrow bobbing over the one to walk to, a beam into it for each shrine light, and
 * on other islands the shrine glowing until a beam leaves it. Calmed, a white cloud shrinks and
 * floats off east by the rainbow; drifted, a sleepy one yawns and floats away. Reduced motion keeps
 * every picture and makes the arrival, beams and endings stills that fade.
 */
export class GreatSky {
  private readonly scene: WorldScene;
  private readonly sky: StormSky;
  private cloud: { sprite: GameObjects.Sprite; view: GreatView } | null = null;
  private eyeCloud: GameObjects.Sprite | null = null;
  private readonly spots = new Map<number, { sprite: GameObjects.Sprite; held: boolean }>();
  private arrow: { sprite: GameObjects.Sprite; tile: Point } | null = null;
  private edge: { sprite: GameObjects.Sprite; at: EdgeArrow } | null = null;
  private glow: GameObjects.Sprite | null = null;
  private ending: { kind: 'calmed' | 'drifted'; sprite: GameObjects.Sprite } | null = null;
  private seenBeams: number | null = null;
  private seenBeacon: boolean | null = null;
  private beams = 0;
  private shrineBeams = 0;
  private view: GreatView = 'swirl';

  constructor(scene: WorldScene) {
    this.scene = scene;
    this.sky = new StormSky(scene, GREAT_DIM_ALPHA);
  }

  draw(now: GreatDraw): void {
    this.view = now.view;
    const here = now.shown === 'here';
    // The drifted cloud is Oblakojed's own, so the ordinary storm's grey one stays away.
    this.sky.draw(now.shown === 'drifted' ? 'none' : now.shown, here ? now.wisps : []);
    this.drawCloud(here && now.stage === 'wisps' ? now.view : null);
    this.drawEye(here && now.stage === 'eye' ? now.eye : null);
    this.drawSpots(here && now.stage === 'eye' ? now.spots : []);
    this.drawArrow(here ? now.arrow : null);
    this.drawEdge(here ? now.edge : null);
    this.drawBeams(here ? now.beams : null);
    this.drawShrine(now.shown === 'elsewhere' ? now.shrine : null, now.beacon);
    this.drawEnding(now.shown === 'calmed' || now.shown === 'drifted' ? now.shown : null, now.view);
    if (now.shown === 'none') {
      this.seenBeams = null;
      this.beams = 0;
      this.shrineBeams = 0;
    }
  }

  drawn(): DrawnGreatSky {
    const sky = this.sky.drawn();
    return {
      dark: sky.dark,
      wisps: sky.wisps,
      cloud: this.cloud ? 'sky' : this.eyeCloud ? 'eye' : null,
      spots: this.spots.size,
      held: [...this.spots.values()].filter((spot) => spot.held).length,
      arrow: this.arrow ? { ...this.arrow.tile } : null,
      edge: this.edge ? { ...this.edge.at } : null,
      beams: this.beams,
      shrineGlow: this.glow !== null,
      shrineBeams: this.shrineBeams,
      ending: this.ending?.kind ?? null,
      rainbow: sky.ending === 'rainbow',
    };
  }

  private fadeOut(sprite: GameObjects.Sprite): void {
    this.scene.tweens.killTweensOf(sprite);
    this.scene.tweens.add({ targets: sprite, alpha: 0, duration: FADE_MS, onComplete: () => sprite.destroy() });
  }

  /** Where Oblakojed floats on the screen now, and at what scale. */
  private cloudPlace(): { x: number; y: number; scale: number } {
    const { width, height } = this.scene.cameras.main;
    const fits = Math.min((height * CLOUD_HEIGHT_SHARE) / CLOUD_PX_TALL, (width * CLOUD_WIDTH_SHARE) / CLOUD_PX);
    const scale = Math.min(CLOUD_SCALE_MAX, Math.max(1, Math.floor(fits)));
    return { x: Math.round(width / 2), y: Math.round(height / 2 - CLOUD_ABOVE_TILES * TILE - (CLOUD_PX_TALL * scale) / 2), scale };
  }

  /** Oblakojed over the island in stage 1: it drifts in from the east, then bobs where it is, following the screen's size. */
  private drawCloud(view: GreatView | null): void {
    const { scene } = this;
    if (this.cloud && this.cloud.view !== view) {
      this.fadeOut(this.cloud.sprite);
      this.cloud = null;
    }
    if (view === null) return;
    const { width } = scene.cameras.main;
    const { scale, ...at } = this.cloudPlace();
    if (this.cloud) {
      const { sprite } = this.cloud;
      sprite.setScale(scale);
      if (!scene.tweens.isTweening(sprite)) sprite.setPosition(at.x, at.y);
      return;
    }
    const art = stormArt(view);
    const sprite = scene.add.sprite(at.x, at.y, spriteTexture(scene, art), 'drift-a').setScrollFactor(0).setDepth(CLOUD_DEPTH).setScale(scale).setAlpha(0);
    this.cloud = { sprite, view };
    if (reducedMotion()) {
      scene.tweens.add({ targets: sprite, alpha: 1, duration: FADE_MS });
      return;
    }
    sprite.play(animationKey(art, view === 'friend' ? 'hungry' : 'drift'));
    sprite.setX(width + CLOUD_PX * scale);
    scene.tweens.add({ targets: sprite, x: at.x, alpha: 1, duration: ARRIVE_MS, ease: 'Sine.easeOut' });
  }

  /** The cloud with its eye open, over the eye mark and inside the ring. */
  private drawEye(eye: Point | null): void {
    const { scene } = this;
    if (eye === null) {
      if (this.eyeCloud) this.fadeOut(this.eyeCloud);
      this.eyeCloud = null;
      return;
    }
    if (this.eyeCloud) return;
    const { view } = this;
    const at = tileCentre(eye);
    const { y } = at;
    const sprite = scene.add.sprite(at.x, y, spriteTexture(scene, stormArt(view)), 'eye').setDepth(EYE_DEPTH).setScale(EYE_SCALE).setAlpha(0);
    this.eyeCloud = sprite;
    scene.tweens.add({ targets: sprite, alpha: 1, duration: FADE_MS });
    if (!reducedMotion()) scene.tweens.add({ targets: sprite, y: y - BOB_PX, duration: BOB_MS * 2, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  /** The lit spots on the ring, pulsing; a held one swells. */
  private drawSpots(spots: readonly ShownSpot[]): void {
    const { scene } = this;
    const seen = new Set<number>();
    const art = spriteFor.picture('light-spot');
    for (const spot of spots) {
      seen.add(spot.id);
      let known = this.spots.get(spot.id);
      if (!known) {
        const at = tileCentre(spot);
        const sprite = scene.add.sprite(at.x, at.y, spriteTexture(scene, art), 'still').setDepth(LIGHT_DEPTH).setAlpha(0);
        scene.tweens.add({ targets: sprite, alpha: 1, duration: FADE_MS / 2 });
        known = { sprite, held: false };
        this.spots.set(spot.id, known);
      }
      if (known.held === spot.held) continue;
      known.held = spot.held;
      known.sprite.setScale(spot.held ? HELD_SCALE : 1);
    }
    for (const [id, known] of this.spots) {
      if (seen.has(id)) continue;
      this.spots.delete(id);
      this.fadeOut(known.sprite);
    }
    for (const { sprite } of this.spots.values()) {
      if (reducedMotion() || scene.tweens.isTweening(sprite)) continue;
      scene.tweens.add({ targets: sprite, alpha: 0.65, duration: PULSE_MS, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  /** An arrow pointing down at a tile, bobbing above it; still under reduced motion. */
  private drawArrow(tile: Point | null): void {
    const { scene } = this;
    if (tile === null) {
      this.arrow?.sprite.destroy();
      this.arrow = null;
      return;
    }
    const art = spriteFor.picture('arrow');
    this.arrow ??= { sprite: scene.add.sprite(0, 0, spriteTexture(scene, art), 'still').setAngle(90).setDepth(ARROW_DEPTH), tile };
    this.arrow.tile = { x: tile.x, y: tile.y };
    const at = tileCentre(tile);
    const bob = reducedMotion() ? 0 : Math.round(Math.sin((scene.time.now / BOB_MS) * Math.PI) * BOB_PX);
    this.arrow.sprite.setPosition(at.x, at.y - TILE + bob);
  }

  /** An arrow fixed at the screen's edge, turned toward the lit spot off screen and bobbing toward it; still under reduced motion. */
  private drawEdge(edge: EdgeArrow | null): void {
    const { scene } = this;
    if (edge === null) {
      this.edge?.sprite.destroy();
      this.edge = null;
      return;
    }
    const art = spriteFor.picture('arrow');
    this.edge ??= { sprite: scene.add.sprite(0, 0, spriteTexture(scene, art), 'still').setScrollFactor(0).setScale(EDGE_SCALE).setDepth(ARROW_DEPTH), at: edge };
    this.edge.at = edge;
    const bob = reducedMotion() ? 0 : Math.sin((scene.time.now / BOB_MS) * Math.PI) * BOB_PX;
    const turn = (edge.angle * Math.PI) / 180;
    this.edge.sprite.setAngle(edge.angle).setPosition(Math.round(edge.x + Math.cos(turn) * bob), Math.round(edge.y + Math.sin(turn) * bob));
  }

  /** A beam of shrine light falling into the cloud each time `beams` rises; none for those already there when you came. */
  private drawBeams(beams: number | null): void {
    if (beams === null) return;
    const before = this.seenBeams;
    this.seenBeams = beams;
    if (before === null || beams <= before) return;
    const target = this.cloud?.sprite ?? this.eyeCloud;
    if (!target) return;
    const { scene } = this;
    const fixed = target.scrollFactorY === 0;
    const top = fixed ? 0 : scene.cameras.main.worldView.y;
    const length = Math.max(TILE, target.y - top);
    const art = spriteFor.picture('light-beam');
    const beam = scene.add
      .sprite(target.x, target.y, spriteTexture(scene, art), 'still')
      .setOrigin(0.5, 1)
      .setScale(BEAM_WIDTH, length / TILE)
      .setScrollFactor(fixed ? 0 : 1)
      .setDepth(target.depth + 1)
      .setAlpha(0);
    this.beams += beams - before;
    scene.tweens.add({ targets: beam, alpha: 1, duration: BEAM_MS, yoyo: true, hold: BEAM_MS, onComplete: () => beam.destroy() });
  }

  /** Your island's shrine glows until its light has gone; then a beam rises from it. */
  private drawShrine(shrine: Point | null, beacon: boolean | null): void {
    const { scene } = this;
    const sent = shrine !== null && this.seenBeacon === false && beacon === true;
    this.seenBeacon = shrine === null ? null : beacon;
    const glowing = shrine !== null && beacon === false;
    if (!glowing && this.glow) {
      this.fadeOut(this.glow);
      this.glow = null;
    }
    if (glowing && !this.glow) {
      const at = tileCentre(shrine);
      const glow = scene.add.sprite(at.x, at.y, spriteTexture(scene, spriteFor.picture('light-spot')), 'still').setDepth(LIGHT_DEPTH).setScale(1.5).setAlpha(0.9);
      if (!reducedMotion()) scene.tweens.add({ targets: glow, alpha: 0.45, scale: 1.8, duration: PULSE_MS, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.glow = glow;
    }
    if (!sent) return;
    this.shrineBeams += 1;
    const at = tileCentre(shrine);
    const beam = scene.add
      .sprite(at.x, at.y + TILE / 2, spriteTexture(scene, spriteFor.picture('light-beam')), 'still')
      .setOrigin(0.5, 1)
      .setScale(BEAM_WIDTH, reducedMotion() ? SHRINE_BEAM_TILES : 1)
      .setDepth(ARROW_DEPTH);
    const grow = reducedMotion() ? {} : { scaleY: SHRINE_BEAM_TILES };
    scene.tweens.add({ targets: beam, ...grow, alpha: { from: 1, to: 0 }, duration: BEAM_MS * 3, ease: 'Sine.easeIn', onComplete: () => beam.destroy() });
  }

  /** Calmed: a white cloud, smiling, shrinks and floats off east by the rainbow. Drifted: a sleepy one yawns and floats away. */
  private drawEnding(kind: 'calmed' | 'drifted' | null, view: GreatView): void {
    if (kind === (this.ending?.kind ?? null)) return;
    const { scene } = this;
    if (this.ending) this.fadeOut(this.ending.sprite);
    this.ending = null;
    if (kind === null) return;
    const { width } = scene.cameras.main;
    const { x, y, scale } = this.cloudPlace();
    const art = calmArt(view);
    const sprite = scene.add
      .sprite(x, y, spriteTexture(scene, art), kind === 'calmed' ? 'calm' : 'sleepy')
      .setScrollFactor(0)
      .setDepth(CLOUD_DEPTH)
      .setScale(scale)
      .setAlpha(0);
    this.ending = { kind, sprite };
    scene.tweens.add({ targets: sprite, alpha: 1, duration: FADE_MS });
    if (reducedMotion()) return;
    const away = width + CLOUD_PX * scale;
    if (kind === 'calmed') scene.tweens.add({ targets: sprite, x: away, scale: scale * CALM_SHRINK, delay: CALM_DELAY_MS, duration: CALM_AWAY_MS, ease: 'Sine.easeIn' });
    else scene.tweens.add({ targets: sprite, x: away, delay: SLEEPY_DELAY_MS, duration: SLEEPY_AWAY_MS, ease: 'Sine.easeIn' });
  }
}
