import { CLIENT_MESSAGES, SERVER_MESSAGES, type Language, type LearnedMove, type Point, type ProgressMessage, type StorageMessage, type StringId, type WorldMap } from '@nebotok/core';
import type { Game } from 'phaser';
import { roomLink, type BattleLink, type ClientMessage, type ServerMessage } from './battle-link.ts';
import { createBattleModel, resultLines, type BattleScreenState } from './battle-model.ts';
import { createBattleSounds } from './battle-sounds.ts';
import { BATTLE_SCENE, BattleScene } from './battle-scene.ts';
import { createBattleScreen, lineText } from './battle-screen.ts';
import type { WorldRoom } from './connection.ts';
import { element } from './dom.ts';
import { duelCardExplains } from './duel-offer.ts';
import { TOAST_MS, type ToastKind } from './hud.ts';
import { teamNeedsRest } from './health-level.ts';
import { createLearnModel, createLearnPrompt, shownOffer } from './learn-prompt.ts';
import { createLoadoutPicker, type LoadoutPickerState } from './loadout-picker.ts';
import { createNewMoveToast, type NewMove } from './new-move-toast.ts';
import { pictureIcon, shrineIcon } from './pictures.ts';
import type { RequestPacer } from './request-pacer.ts';
import type { Cries } from './sounds-creatures.ts';
import { SKILL_REQUESTS } from './skills-link.ts';
import type { SoundPlayer } from './sound.ts';
import { createStarterScreen } from './starter-screen.ts';
import { text } from './strings.ts';
import { createTeamScreen } from './team-screen.ts';
import type { LearnState } from './learn-prompt.ts';
import type { TestBattle, TestTeamScreen } from './test-hook.ts';

/** A screen over the world that battles, the team, the loadout picker and the starter choice put up. */
export type BattleOverlay = 'battle' | 'team' | 'loadout' | 'starter' | 'learn';

export type BattlesOptions = {
  /** The game, made after this, since the game needs the battle scene. */
  game(): Game;
  language(): Language;
  toast(id: StringId, kind?: ToastKind): void;
  /** Which overlay is up changed, so the page shows another screen and input may change. */
  changed(): void;
  /** A battle started: whatever the player was doing with their courier stops. */
  battleStarted(): void;
  /** The map and your own courier's tile on it, as the server last said, once both are known. */
  standing(): { map: WorldMap; tile: Point } | null;
  /** A talk is at the node that offers the starter: only then does the starter screen open. */
  starterOffered(): boolean;
  /** Paces every battle, team, storage, starter, move and loadout request with the page's other requests, under the server's limit. */
  requests: RequestPacer;
  /** "Read to me" is on, so the loadout picker offers to read each move's name. */
  readToMe(): boolean;
  /** Reads words aloud in the narrator's voice, and whether they have a clip to read. */
  say(words: string): void;
  canSay(words: string): boolean;
  /** Reads words aloud in the narrator's voice while "Read to me" is on: the island a fainted team woke on. */
  readAloud(words: string): void;
  /** A welcome line or a toast holds the spot at the bottom, where the new-move toast waits to show. */
  bottomTaken(): boolean;
  /** An arena fight is on screen: the team, picker, starter and move prompts wait for it. */
  arenaUp(): boolean;
  /** A talk is open: the move prompt and its toast wait until it closes. */
  talking(): boolean;
  /** Plays a battle's hits, faints and result (battle-sounds.ts), and a new move's toast. */
  sound: Pick<SoundPlayer, 'play'>;
  /** A wild creature appearing, a starter picked and a creature befriended cry. */
  cries: Pick<Cries, 'cry'>;
};

export type Battles = {
  readonly scene: BattleScene;
  /** Listens to a room joined afresh, forgetting every battle, offer and team screen first. Returns a function that stops. */
  joined(room: WorldRoom): () => void;
  /** Called every frame. */
  frame(now: number): void;
  overlay(): BattleOverlay | null;
  /** Your creatures, treats and whether you still need a starter, as the server last sent them. */
  progress(): ProgressMessage | null;
  /** The creatures at the shrine the courier stands by, when the server sent them. */
  storage(): StorageMessage | null;
  /** Forgets every battle and team, as when the player leaves the world. */
  reset(): void;
  /** Toasts the moves an arena fight's end taught at once, as a battle's end does. */
  learned(moves: readonly LearnedMove[]): void;
  snapshot(now: number): {
    battle: TestBattle | null;
    progress: ProgressMessage | null;
    storage: StorageMessage | null;
    teamScreen: TestTeamScreen | null;
    loadout: LoadoutPickerState | null;
    newMove: NewMove | null;
    starterChosen: string | null;
    learning: LearnState | null;
  };
};

/**
 * Everything about creatures in the page: the messages from the server, the battle model, the
 * Phaser battle field, and the battle, team, loadout, starter and move-learning screens over the
 * world, with the toast for each move a creature learns.
 */
export function createBattles(options: BattlesOptions): Battles {
  const model = createBattleModel((line, view) => lineText(line, view, options.language()).length);
  let link: BattleLink | null = null;
  let overlay: BattleOverlay | null = null;

  const request = (message: ClientMessage) => options.requests.send(() => link?.send(message));
  const send = (message: ClientMessage) => {
    if (!link) return;
    model.sent(performance.now());
    options.requests.send(() => {
      model.sent(performance.now());
      link?.send(message);
    });
  };

  const teamButton = element<HTMLButtonElement>('.team-button');
  teamButton.append(pictureIcon('star-burst', 32, { className: 'team-sparkle' }), shrineIcon(24, { className: 'team-hurt' }));
  let restedTimer: ReturnType<typeof setTimeout> | undefined;
  const battleScreen = createBattleScreen(element<HTMLElement>('#battle'), {
    language: options.language,
    progress: () => model.progress(),
    send,
    pick: (picker) => model.pick(picker),
    advance: () => model.advance(performance.now()),
    close: () => model.close(),
  });
  const team = createTeamScreen(element<HTMLElement>('#team'), {
    language: options.language,
    progress: () => model.progress(),
    storage: () => model.storage(),
    send: request,
    closed: () => update(),
    openLoadout: (index) => {
      picker.open(index);
      update();
    },
  });
  const picker = createLoadoutPicker(element<HTMLElement>('#loadout'), {
    language: options.language,
    progress: () => model.progress(),
    send: request,
    readToMe: options.readToMe,
    say: options.say,
    canSay: options.canSay,
    closed: () => update(),
  });
  const newMoves = createNewMoveToast(element<HTMLButtonElement>('.new-move-toast'), {
    language: options.language,
    open: ({ index, move }) => {
      picker.open(index, move);
      update();
    },
    shown: () => options.sound.play('world.move-learned'),
  });
  /** Offers already toasted, since the server sends an offer again after a reconnection. */
  const offersSeen = new Set<number>();
  const starter = createStarterScreen(element<HTMLElement>('#starter'), { language: options.language, send: request, picked: (species) => options.cries.cry(species, performance.now()) });
  /** The battle whose wild creature has cried, and whether its befriending has. */
  let cried: { battle: string; befriended: boolean } | null = null;
  /** The battle whose result was read aloud, if it named another island. */
  let readResult: string | null = null;
  // A move a level up offers is asked about once the battle screen or the talk is put away.
  const learn = createLearnModel();
  const learnPrompt = createLearnPrompt(element<HTMLElement>('#learn'), {
    language: options.language,
    answer: (forget) => {
      const message = learn.answer(forget);
      if (message) request(message);
      update();
    },
  });
  const scene = new BattleScene({ state: (now) => model.battle(now), field: () => battleScreen.field() });
  const sounds = createBattleSounds(options.sound);

  teamButton.addEventListener('click', () => {
    if (overlay !== null) return;
    team.open();
    update();
  });

  /** A battle on screen that has not had its result, which a server that no longer knows it cannot finish. */
  const unfinished = (now = performance.now()) => {
    const battle = model.battle(now);
    return battle !== null && battle.result === null;
  };

  function forgetEverything() {
    model.reset();
    learn.reset();
    team.close();
    picker.close();
    newMoves.reset();
    update();
  }

  /** Moves the team creatures at their places learned, named by species from the team as it is. */
  const withSpecies = (moves: readonly { index: number; move: string }[]): NewMove[] =>
    moves.flatMap(({ index, move }) => {
      const species = model.progress()?.team[index]?.species;
      return species === undefined ? [] : [{ index, species, move }];
    });

  /**
   * Every move a creature learns gets a toast once the screen is free: those learned at once at the
   * end of a battle and those a level up offers, which the arena keeps whatever the answer.
   */
  function toastLearned(message: ServerMessage) {
    if (message.type === SERVER_MESSAGES.battleResult) newMoves.learned(withSpecies(message.payload.learned));
    if (message.type === SERVER_MESSAGES.moveOffer && !offersSeen.has(message.payload.offer)) {
      offersSeen.add(message.payload.offer);
      newMoves.learned([{ index: message.payload.index, species: message.payload.species, move: message.payload.move }]);
    }
  }

  /** Resting at a shrine heals the team: its button sparkles while the news shows. */
  function rested() {
    options.toast('shrine.rested', 'news');
    teamButton.dataset.rested = 'true';
    clearTimeout(restedTimer);
    restedTimer = setTimeout(() => delete teamButton.dataset.rested, TOAST_MS);
  }

  function receive(message: ServerMessage) {
    const wasFighting = unfinished();
    const restedAt = model.storage()?.shrine;
    toastLearned(message);
    model.receive(message, performance.now());
    learn.receive(message);
    if (message.type === SERVER_MESSAGES.refused && message.payload.request === CLIENT_MESSAGES.loadoutSet) picker.refused();
    // Skill refusals are the skills' to explain, a wisp's pop the storm's, and a duel ask's "not now" the duel card's.
    if (message.type === SERVER_MESSAGES.refused && !SKILL_REQUESTS.has(message.payload.request) && message.payload.request !== CLIENT_MESSAGES.stormPop && !duelCardExplains(message.payload)) {
      if (wasFighting && !unfinished()) options.toast('battle.interrupted', 'news');
      else options.toast(`refused.${message.payload.reason}`);
    }
    // Storage comes again after every swap at the shrine; only arriving there is news, and a toast then would cover Close.
    if (message.type === SERVER_MESSAGES.storage && message.payload.shrine !== restedAt) rested();
  }

  /** The wild creature cries as its battle starts, and again as the result says it joined. */
  function cry(battle: BattleScreenState | null, now: number) {
    if (!battle) return;
    if (cried?.battle !== battle.view.id) {
      cried = { battle: battle.view.id, befriended: false };
      const wild = battle.view.opponent.creatures[battle.view.opponent.active];
      if (wild) options.cries.cry(wild.species, now);
    }
    const { line } = battle;
    if (cried.befriended || line?.species === undefined || (line.id !== 'battle.befriended' && line.id !== 'battle.befriendedStored')) return;
    cried.befriended = true;
    options.cries.cry(line.species, now);
  }

  /** A result that names the island a fainted team woke on is read aloud as it shows, once. */
  function readWake(battle: BattleScreenState | null) {
    if (!battle?.result || battle.panel !== 'result' || readResult === battle.view.id) return;
    readResult = battle.view.id;
    const [first] = resultLines(battle.result, battle.befriended, battle.view, battle.from);
    if (first?.island !== undefined) options.readAloud(lineText(first, battle.view, options.language()));
  }

  function update(now = performance.now()) {
    const battle = model.battle(now);
    sounds(battle);
    cry(battle, now);
    readWake(battle);
    const progress = model.progress();
    const arena = options.arenaUp();
    const talking = options.talking();
    const offer = shownOffer(learn.current(), { battle: battle !== null, arena, talking });
    if (battle || offer || arena) {
      team.close();
      picker.close();
    }
    starter.render(battle || arena || !options.starterOffered() ? null : progress);
    battleScreen.render(battle);
    learnPrompt.render(offer);
    team.render();
    picker.render(now);
    teamButton.hidden = battle !== null || offer !== null || arena || (progress?.team.length ?? 0) === 0;
    teamButton.setAttribute('aria-label', text('team.title', options.language()));
    teamButton.dataset.hurt = String(teamNeedsRest(progress?.team ?? []));
    const running = options.game().scene.isActive(BATTLE_SCENE);
    if (battle && !running) {
      options.game().scene.run(BATTLE_SCENE);
      options.battleStarted();
    } else if (!battle && running) options.game().scene.stop(BATTLE_SCENE);
    const next: BattleOverlay | null = battle ? 'battle' : offer ? 'learn' : starter.isOpen() ? 'starter' : picker.isOpen() ? 'loadout' : team.isOpen() ? 'team' : null;
    newMoves.render(next === null && !arena && !talking && !options.bottomTaken(), now);
    if (next !== overlay) {
      overlay = next;
      options.changed();
    }
  }

  return {
    scene,
    joined: (room) => {
      // A room joined afresh (a new room after a restart, or a new seat after an error) holds no
      // battle, offer or team change of this page's: only the messages it sends from now on count.
      const interrupted = unfinished();
      forgetEverything();
      if (interrupted) options.toast('battle.interrupted', 'news');
      const roomSide = roomLink(room);
      link = roomSide;
      const stop = roomSide.listen(receive);
      return () => {
        stop();
        if (link === roomSide) link = null;
      };
    },
    frame: (now) => {
      const standing = options.standing();
      if (standing) model.standingAt(standing.map, standing.tile);
      update(now);
    },
    overlay: () => overlay,
    progress: () => model.progress(),
    storage: () => model.storage(),
    reset: forgetEverything,
    learned: (moves) => newMoves.learned(withSpecies(moves)),
    snapshot: (now) => {
      const state = model.battle(now);
      const language = options.language();
      const battle: TestBattle | null = state && {
        id: state.view.id,
        phase: state.view.phase,
        turn: state.view.turn,
        weather: state.shown.weather,
        playing: state.playing,
        panel: state.panel,
        waiting: state.waiting,
        line: state.line?.id ?? null,
        lineText: state.line ? lineText(state.line, state.view, language) : null,
        menu: state.menu,
        mustSwap: state.view.mustSwap,
        team: state.view.team.creatures.map(({ species, level, hp, maxHp }) => ({ species, level, hp, maxHp })),
        active: state.view.team.active,
        opponent: state.view.opponent.creatures.map(({ species, level, hp, maxHp }) => ({ species, level, hp, maxHp }))[0] ?? null,
        drawn: scene.drawn(),
        outcome: state.result?.outcome ?? null,
        rewards: state.result?.rewards ?? [],
        learned: state.result?.learned ?? [],
        woke: state.result?.woke ?? null,
        befriended: state.befriended && { species: state.befriended.species, placedIn: state.befriended.placedIn },
      };
      return {
        battle,
        progress: model.progress(),
        storage: model.storage(),
        teamScreen: team.isOpen() ? team.state() : null,
        loadout: picker.state(),
        newMove: newMoves.current(),
        starterChosen: starter.chosen(),
        learning: learn.current(),
      };
    },
  };
}
