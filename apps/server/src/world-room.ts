import { randomInt, randomUUID } from 'node:crypto';
import { Deferred, ErrorCode, OnMessageException, Room, ServerError, validate, type Client, type RoomException, type RoomMethodName } from '@colyseus/core';
import {
  BUBBLE_GAP_MS,
  BUBBLE_MS,
  BattleMoveMessage,
  BattleRunMessage,
  BattleSwitchMessage,
  BattleTreatMessage,
  BoardOpenMessage,
  CLIENT_MESSAGES,
  CLOSE_CODES,
  CookStartMessage,
  DuelAnswerMessage,
  DuelAskMessage,
  DuelCancelMessage,
  DuelWatchMessage,
  DUEL_TROPHY_MS,
  DUEL_WATCHERS,
  GatherStartMessage,
  GlideStartMessage,
  IDLE,
  LanguageSchema,
  LoadoutSetMessage,
  MAX_PROFILES,
  MoveChooseMessage,
  PLAYER_SPAWN,
  SERVER_MESSAGES,
  SayMessage,
  SettingsSetMessage,
  SettingsTurtleMessage,
  SettingsSoundsMessage,
  SkillCancelMessage,
  SkillFinishMessage,
  StarterChooseMessage,
  StorageSwapMessage,
  StormPopMessage,
  TalkEndMessage,
  TalkNextMessage,
  TalkStartMessage,
  TeamReorderMessage,
  TRADE_IDLE_MS,
  TradeAnswerMessage,
  TradeAskMessage,
  TradeCancelMessage,
  TradeConfirmMessage,
  TradeOfferMessage,
  TradeReadyMessage,
  WalkHoldMessage,
  WalkStopMessage,
  WalkToMessage,
  ROUNDS,
  answerMove,
  answerStormCall,
  offerFits,
  applyTrade,
  arenaContentOf,
  arenaWildSetup,
  battleView,
  canBattle,
  canDuel,
  canTrade,
  chooseStarter,
  createRng,
  createSave,
  createWalker,
  defaultSettings,
  duelLineup,
  duelSetup,
  duelTeams,
  emptyProgress,
  encounterZoneAt,
  endTrainerFight,
  freeTileNear,
  greatStormReward,
  healTeam,
  inBounds,
  inDuelReach,
  inTradeReach,
  isBubbleId,
  isCompatibleProtocol,
  isGreatStorm,
  isWalkable,
  landingPoint,
  markSeen,
  marksAt,
  planCommand,
  progressMessage,
  progressOf,
  questEvent,
  reorderTeam,
  rollEncounter,
  roundsTeam,
  setLoadout,
  setSounds,
  setTurtle,
  shrineAt,
  stepWalker,
  stormReward,
  swapStorage,
  talkNodeMessage,
  trainerMind,
  trainerPicks,
  validOffer,
  wakeAfterFainting,
  wakePoint,
  welcome,
  wildFightMind,
  wildLoadout,
  withIntent,
  type ArenaJoinMessage,
  type ArenaResultMessage,
  type BattleEvent,
  type BattleResult,
  type BattleUpdate,
  type BattleViewMessage,
  type BefriendResult,
  type Conversation,
  type Direction,
  type DuelAnsweredMessage,
  type DuelAskedMessage,
  type EncounterZone,
  type Language,
  type Loadout,
  type MoveOffer,
  type PendingMove,
  type Placed,
  type PlayerSettings,
  type Point,
  type Progress,
  type QuestChanged,
  type QuestEvent,
  type RefusalReason,
  type Refused,
  type Rng,
  type RoundsFightSetup,
  type SaveFile,
  type Side,
  type SettingsMessage,
  type StorageMessage,
  type StormEndedMessage,
  type StormKind,
  type StormRewardMessage,
  type StoryMessage,
  type TalkEnded,
  type TalkStep,
  type TradeAnsweredMessage,
  type TradeAskedMessage,
  type TradeDoneMessage,
  type TradeEndReason,
  type TradeEndedMessage,
  type TradeRefusal,
  type TradeSide,
  type TradeSlot,
  type TradeSlotView,
  type TradeStep,
  type Trader,
  type Trainer,
  type WakePoint,
  type WalkCommand,
  type Walker,
  type WildEncounter,
  type WorldInfo,
  type WorldMap,
} from '@nebotok/core';
import { z } from 'zod';
import type { FightBook, FightEnd, FightPlan, FightStop } from './fights.ts';
import { BATTLE_IDLE_MS, abandonBattle, beginBattle, commitStep, nextStep, planRequest, settleBattle, duelOutcomeFor, settleDuel, settleFight, storageRefusal, type BattleRequest, type LiveBattle } from './battles.ts';
import type { AskEnd } from './asks.ts';
import { createDuelDesk, type DuelAsk } from './duels.ts';
import { openMap, planGlide, type LiveGlide } from './glides.ts';
import type { Log } from './log.ts';
import { sessionKey, type ProfileStore } from './profiles.ts';
import type { ProgressStore } from './progress.ts';
import { boardOpen, jobsJoined } from './jobs.ts';
import { createGreatStormDesk, mayRingBell, type GreatStormEnded } from './great-storms.ts';
import { islandViews } from './island-views.ts';
import { createRateLimiter } from './rate-limit.ts';
import type { StormRequestStore } from './storm-requests.ts';
import { createOwedRewards } from './storm-rewards.ts';
import { STORM_REQUEST_CHECK_MS, createStormDesk, type StormEnded, type StormSeat } from './storms.ts';
import type { TradeStore } from './trade-store.ts';
import { backToPick, createTradeAsks, openTrade, otherSide, readyRefusal, sideOf, tradeRefusal, tradeState, type OpenTrade, type TradeAsk } from './trades.ts';
import { cookStart, endAttempt, gatherStart, skillCancel, skillFinish, skillSeats, skillsJoined, tickSkills, type AttemptEnd, type SkillRoom, type SkillSeat } from './skills.ts';
import {
  NO_EXTRAS,
  TALK_IDLE_MS,
  battleEvents,
  continueTalk,
  countEvents,
  deliveredJobs,
  fightEvents,
  openTalk,
  starterRefusal,
  storyChange,
  talkStartRefusal,
  type LiveTalk,
  type Outgoing,
  type StoryExtras,
  type StoryResult,
} from './talk.ts';
import type { WorldContent } from './world.ts';
import { Player, WorldState } from './world-state.ts';

const WORLD: WorldInfo = { name: 'sky' };
/** A dropped player stays in the world, standing still, this long before their seat is given up. */
export const RECONNECT_SECONDS = 180;
export const TICK_RATE = 20;
export const SAVE_EVERY_MS = 30_000;
/** A walker that comes to a stop is saved too, but one seat at most this often, so a crash loses little. */
export const STOP_SAVE_GAP_MS = 5_000;
/**
 * The server has one world room, and every profile must fit in it: a full room would make
 * matchmaking open a second one. Twice the profiles leaves each one room for a second device
 * taking its seat over.
 */
export const MAX_PLAYERS = MAX_PROFILES * 2;
/** Each walk.to runs a path search; more than this a second from one client are dropped. */
export const WALK_TO_PER_SECOND = 5;
/** Battle, team, storage, starter, move, talk, skill and board requests a second from one client; more are dropped. A battle needs one a turn. */
export const REQUESTS_PER_SECOND = 5;
/** How often battles and talks left without input, and offered moves left unanswered, are looked for. */
export const BATTLE_CHECK_MS = 5_000;
/** An offered move with no answer for this long is skipped, as an idle battle ends, connected or not. */
export const OFFER_IDLE_MS = BATTLE_IDLE_MS;

export const JoinOptions = z.object({ protocol: z.number().int(), language: LanguageSchema.optional() });

/** What onAuth hands to onJoin as `client.auth`. */
export type SeatAuth = { readonly playerId: number; readonly language: Language | undefined; readonly session: string };

export type WorldServices = {
  readonly log: Log;
  readonly world: WorldContent;
  readonly profiles: ProfileStore;
  readonly progress: ProgressStore;
  /** Where a swap writes both players' saves and its row, in one transaction. */
  readonly trades: TradeStore;
  /** Storms admin.ts asked for. */
  readonly stormRequests: StormRequestStore;
  readonly now: () => number;
  /** A fresh 32-bit seed from the server's randomness, for the encounter RNG and each battle. */
  readonly seed?: () => number;
  /** The fights played in arena rooms, which this room plans and settles. */
  readonly fights: FightBook;
  /** `ARENA_BATTLES`: whether arena fights may start. */
  readonly arenaBattles: boolean;
};

const cryptoSeed = (): number => randomInt(0, 2 ** 32);

type Seat = {
  readonly playerId: number;
  /** The `sessionKey` of the session this seat joined with. */
  readonly session: string;
  readonly name: string;
  readonly createdAt: string;
  readonly language: Language;
  /** The player's own settings, such as "Read to me", saved with them. */
  settings: PlayerSettings;
  /** False when the stored save could not be read: what we could not understand is never overwritten. */
  readonly canSave: boolean;
  /** The creatures, treats and shrine of the save. During a battle the team keeps its health from before it. */
  progress: Progress;
  /** The island map the player stands on; during a glide, the one they took off from. */
  map: WorldMap;
  walker: Walker;
  /** The player's glide to another island, or null. While it lasts they are busy and hidden, and then they land (`land`). */
  glide: LiveGlide | null;
  /** The player's one battle, or null. While it lasts the player cannot walk. */
  battle: LiveBattle | null;
  /** The player's arena fight, played in its own room, or null. It keeps the seat busy as a battle does. */
  fight: LiveFight | null;
  /** The duel the player watches, by fight id, or null. They stand where they were until they stop or walk. */
  watching: string | null;
  /** Until when, by the room's clock, the player's courier wears the trophy of a duel won; null for none. */
  trophyUntil: number | null;
  /**
   * Moves levelling up offered, waiting for the one before to be answered, in order. Like a battle
   * they live only in memory: when the seat ends they are dropped, and the creature does not learn them.
   */
  offers: PendingMove[];
  /** The offer sent with `move.offer` and not answered yet. While it waits the team keeps its order and no wild creature appears. */
  offer: OutstandingOffer | null;
  /** The player's talk with a character, or null. While it lasts the player stands still and meets no wild creature. */
  talk: LiveTalk | null;
  /** The shrine the player is resting at, so walking about next to it heals only once. */
  restedAt: string | null;
  /** The player's gather or cook under way and their resting spots, kept by `skills.ts`. */
  skills: SkillSeat;
  /**
   * The player's open trade, shared with the other trader's seat, or null. While it lasts nothing
   * that changes the team, storage or bag is allowed, so the places offered stay right.
   */
  trade: OpenTrade | null;
  /** Until when, by the room's clock, the player's emote or phrase bubble shows; null for none. */
  bubbleUntil: number | null;
  dirty: boolean;
  /** When this seat was last saved, by the room's clock. */
  savedAt: number;
  /** Set when its walker stopped; saved once STOP_SAVE_GAP_MS has passed since the last save. */
  stopped: boolean;
  /** Set when the same profile joined again elsewhere; this seat then ends without saving. */
  replaced: boolean;
  /** Set when the server itself closes this seat (take-over, sign-out): no reconnection is offered. */
  closing: boolean;
  reconnection: Deferred<Client> | null;
};

type OutstandingOffer = PendingMove & { readonly id: number; readonly sentAt: number };

/**
 * `zone` is the encounter zone the fight began in, for quests; null for one started elsewhere. A
 * `duel` counts for no quest, and its rewards go to the player's `side`. A `trainer` fight came
 * from a talk at `conversation`, which its end opens again.
 */
type LiveFight = { readonly id: string; readonly zone: string | null; readonly duel: boolean; readonly side: Side; readonly trainer: TrainerTalk | null };
type TrainerTalk = { readonly trainer: Trainer; readonly conversation: Conversation };

/** In a turn battle or an arena fight: walking, talks, shrines, storage, skills and loadouts wait. */
const fighting = (seat: Seat): boolean => seat.battle !== null || seat.fight !== null;

/** Checks a join before a seat is reserved: the protocol first, then the session token. */
export function authorizeJoin(profiles: ProfileStore, token: unknown, options: unknown): SeatAuth {
  const parsed = JoinOptions.safeParse(options);
  // A protocol refusal needs a newer page; a session refusal needs the profile screen. The codes differ
  // so the client can tell which.
  if (!parsed.success) throw new ServerError(ErrorCode.MATCHMAKE_INVALID_CRITERIA, 'join options need a protocol number');
  if (!isCompatibleProtocol(parsed.data.protocol)) throw new ServerError(ErrorCode.MATCHMAKE_INVALID_CRITERIA, `protocol ${parsed.data.protocol} is not supported`);
  const playerId = profiles.authenticate(token);
  if (playerId === null || typeof token !== 'string') throw new ServerError(ErrorCode.AUTH_FAILED, 'not signed in');
  return { playerId, language: parsed.data.language, session: sessionKey(token) };
}

function spawnOf(map: WorldMap): Point {
  const spawn = map.spawns[PLAYER_SPAWN];
  if (!spawn) throw new Error(`map ${map.id} has no ${PLAYER_SPAWN} spawn`);
  return spawn;
}

/** Where a seat's courier stands, island and tile, for the reach of duels and trades. */
const placed = (seat: Seat): Placed => ({ map: seat.map.id, x: seat.walker.x, y: seat.walker.y });

/** The tile a walker's step has just ended on during a tick, or null: it was moving and then stopped or claimed another tile. */
function arrivedAt(before: Walker, after: Walker): Point | null {
  if (!before.moving) return null;
  return !after.moving || after.x !== before.x || after.y !== before.y ? { x: before.x, y: before.y } : null;
}

/**
 * The one shared family world, wired to its services. Colyseus builds rooms itself, so the
 * services ride on the class.
 */
export function worldRoom({ log, world, profiles, progress, trades, stormRequests, now, seed = cryptoSeed, fights, arenaBattles }: WorldServices) {
  const { stepMs } = world;
  const startMap = world.map;
  // Without arena fights no trainer is in the story, so no `canFight` holds and no talk offers one.
  const story = arenaBattles ? world.story : { ...world.story, trainers: new Map() };
  const arenaContent = arenaBattles ? arenaContentOf(world.battle) : null;

  return class WorldRoom extends Room {
    /** The one world room of this server while it is open. */
    private static open: WorldRoom | null = null;
    /** Which room and session holds each profile's seat, across rooms: a profile holds one seat at most. */
    private static readonly seated = new Map<number, { readonly room: WorldRoom; readonly sessionId: string }>();

    override maxClients = MAX_PLAYERS;
    // The world stays open while nobody plays, so a join never races the room closing down and
    // finds it locked, which would open a second one.
    override autoDispose = false;
    override maxMessagesPerSecond = 30;
    override state = new WorldState();
    private readonly seats = new Map<string, Seat>();
    private stopListening: () => void = () => {};
    private readonly walkLimit = createRateLimiter({ limit: WALK_TO_PER_SECOND, windowMs: 1_000, maxKeys: MAX_PLAYERS * 2 });
    private readonly requestLimit = createRateLimiter({ limit: REQUESTS_PER_SECOND, windowMs: 1_000, maxKeys: MAX_PLAYERS * 2 });
    /** Decides who meets a wild creature in the grass. Each battle has its own RNGs. */
    private readonly encounterRng = createRng(seed());
    /** The id of the last move offer, counted across the room so an old answer never matches a new offer. */
    private offerCount = 0;
    /** The id of the last talk, counted across the room like offers. */
    private talkCount = 0;
    /** The id of the last gather or cook, counted across the room like offers. */
    private attemptCount = 0;
    /** Plans gathers and cooks. Made on first use, so rooms that never see one draw no seed for it. */
    private attemptRng: Rng | null = null;
    /** Each profile's gather or cook and resting spots, kept across its seats while the room is open. */
    private readonly skillSeatOf = skillSeats();
    /** The duel asks waiting for an answer, and the pauses after a no or a take-back. */
    private readonly duels = createDuelDesk();
    /** The trade asks waiting for an answer, and the pauses after a no or a take-back. Open trades are on the seats. */
    private readonly tradeAsks = createTradeAsks();
    /** The id of the last trade, counted across the room like talks. */
    private tradeCount = 0;
    /** One bubble a player every `BUBBLE_GAP_MS`; more are dropped. */
    private readonly bubbleLimit = createRateLimiter({ limit: 1, windowMs: BUBBLE_GAP_MS, maxKeys: MAX_PLAYERS * 2 });
    /** Brings storms and plays them. Its RNG is made on first use, like attemptRng. */
    private stormRng: Rng | null = null;
    private readonly stormDesk = createStormDesk({
      storms: world.storms,
      islands: world.islands,
      maps: world.maps,
      rng: () => (this.stormRng ??= createRng(seed())),
      shown: this.state.storm,
      started: (storm, couriers, asked) => log.info('storm started', { roomId: this.roomId, island: storm.island, couriers, target: storm.target, asked }),
      sky: { showing: () => this.greatDesk.showing(), scheduled: (where, at, seats) => this.greatDesk.scheduled(where, at, seats) },
    });
    /** Brings Oblakojed's great storm and plays it, sharing the one storm slot with `stormDesk`. */
    private readonly greatDesk = createGreatStormDesk({
      great: world.greatStorm,
      islands: world.islands,
      maps: world.maps,
      unlockFlag: world.storms.unlockFlag,
      rng: () => (this.stormRng ??= createRng(seed())),
      shown: this.state.storm,
      ordinary: () => (this.stormDesk.live() ? 'active' : this.stormDesk.showing() ? 'ending' : 'none'),
      started: (storm, couriers, how) => log.info('great storm started', { roomId: this.roomId, island: storm.island, how, couriers, mark: storm.mark, target: storm.target }),
      staged: (storm, couriers) => log.info('great storm stage', { roomId: this.roomId, stage: storm.stage, couriers, calm: storm.calm, mark: storm.mark, target: storm.target }),
      lit: (storm, island, playerId) => log.info('beacon lit', { roomId: this.roomId, island, playerId, stage: storm.stage, beams: storm.beams }),
    });
    /**
     * The storm rewards each profile helped earn and has not had yet, because they were in a fight
     * or a trade, or had left. Given as soon as they are free in this room. Each one's `at` is when
     * its storm ended: a profile made after it only has the id of a deleted helper.
     */
    private readonly stormRewardsOwed = createOwedRewards();
    /** Each client's view of the state: the couriers on its island, its storm's wisps and lit spots, and its island's shrine beacon. */
    private readonly views = islandViews(this.state, () => this.clients, world.islands, () => this.greatDesk.begun());

    override messages = {
      [CLIENT_MESSAGES.ping]: validate(z.strictObject({ sentAt: z.number().finite() }), (client: Client, { sentAt }) => {
        client.send(SERVER_MESSAGES.pong, { sentAt });
      }),
      [CLIENT_MESSAGES.walkTo]: validate(WalkToMessage, (client: Client, { x, y, from }) => this.walkTo(client, { x, y }, from)),
      [CLIENT_MESSAGES.walkHold]: validate(WalkHoldMessage, (client: Client, { direction, from }) => this.command(client, { kind: 'hold', direction }, from)),
      [CLIENT_MESSAGES.walkStop]: validate(WalkStopMessage, (client: Client, { from }) => this.command(client, { kind: 'stop' }, from)),
      [CLIENT_MESSAGES.battleMove]: validate(BattleMoveMessage, (client: Client, { slot }) => this.battleRequest(client, CLIENT_MESSAGES.battleMove, { kind: 'move', slot })),
      [CLIENT_MESSAGES.battleSwitch]: validate(BattleSwitchMessage, (client: Client, { index }) => this.battleRequest(client, CLIENT_MESSAGES.battleSwitch, { kind: 'switch', index })),
      [CLIENT_MESSAGES.battleTreat]: validate(BattleTreatMessage, (client: Client, { itemId }) => this.battleRequest(client, CLIENT_MESSAGES.battleTreat, { kind: 'treat', itemId })),
      [CLIENT_MESSAGES.battleRun]: validate(BattleRunMessage, (client: Client) => this.battleRequest(client, CLIENT_MESSAGES.battleRun, { kind: 'run' })),
      [CLIENT_MESSAGES.starterChoose]: validate(StarterChooseMessage, (client: Client, { species }) => this.chooseStarter(client, species)),
      [CLIENT_MESSAGES.teamReorder]: validate(TeamReorderMessage, (client: Client, { order }) =>
        this.progressRequest(client, CLIENT_MESSAGES.teamReorder, (seat) => reorderTeam(seat.progress, order) ?? 'invalid'),
      ),
      [CLIENT_MESSAGES.storageSwap]: validate(StorageSwapMessage, (client: Client, { team, storage }) => this.storageSwap(client, team, storage)),
      [CLIENT_MESSAGES.moveChoose]: validate(MoveChooseMessage, (client: Client, { offer, forget }) => this.chooseMove(client, offer, forget)),
      [CLIENT_MESSAGES.talkStart]: validate(TalkStartMessage, (client: Client, { npc }) => this.talkStart(client, npc)),
      [CLIENT_MESSAGES.talkNext]: validate(TalkNextMessage, (client: Client, { conversation, choice }) => this.talkNext(client, conversation, choice)),
      [CLIENT_MESSAGES.talkEnd]: validate(TalkEndMessage, (client: Client, { conversation }) => this.talkEnd(client, conversation)),
      [CLIENT_MESSAGES.gatherStart]: validate(GatherStartMessage, (client: Client, { spot }) => this.skillRequest(client, (room) => gatherStart(room, spot))),
      [CLIENT_MESSAGES.cookStart]: validate(CookStartMessage, (client: Client, { recipe, station }) => this.skillRequest(client, (room) => cookStart(room, recipe, station))),
      [CLIENT_MESSAGES.skillFinish]: validate(SkillFinishMessage, (client: Client, { attempt, taps }) => this.skillRequest(client, (room) => skillFinish(room, attempt, taps))),
      [CLIENT_MESSAGES.skillCancel]: validate(SkillCancelMessage, (client: Client, { attempt }) => this.skillRequest(client, (room) => skillCancel(room, attempt))),
      [CLIENT_MESSAGES.boardOpen]: validate(BoardOpenMessage, (client: Client, { station }) => this.skillRequest(client, (room) => boardOpen(room, station))),
      [CLIENT_MESSAGES.settingsSet]: validate(SettingsSetMessage, (client: Client, { readToMe }) => this.setSettings(client, CLIENT_MESSAGES.settingsSet, (settings) => ({ ...settings, readToMe }))),
      [CLIENT_MESSAGES.settingsTurtle]: validate(SettingsTurtleMessage, (client: Client, { on }) => this.setSettings(client, CLIENT_MESSAGES.settingsTurtle, (settings) => setTurtle(settings, on))),
      [CLIENT_MESSAGES.settingsSounds]: validate(SettingsSoundsMessage, (client: Client, { on }) => this.setSettings(client, CLIENT_MESSAGES.settingsSounds, (settings) => setSounds(settings, on))),
      [CLIENT_MESSAGES.loadoutSet]: validate(LoadoutSetMessage, (client: Client, { index, loadout }) => this.setLoadout(client, index, loadout)),
      [CLIENT_MESSAGES.duelAsk]: validate(DuelAskMessage, (client: Client, { to, even }) => this.duelAsk(client, to, even)),
      [CLIENT_MESSAGES.duelAnswer]: validate(DuelAnswerMessage, (client: Client, { yes }) => this.duelAnswer(client, yes)),
      [CLIENT_MESSAGES.duelCancel]: validate(DuelCancelMessage, (client: Client) => this.duelCancel(client)),
      [CLIENT_MESSAGES.duelWatch]: validate(DuelWatchMessage, (client: Client, { who }) => this.duelWatch(client, who)),
      [CLIENT_MESSAGES.tradeAsk]: validate(TradeAskMessage, (client: Client, { to }) => this.tradeAsk(client, to)),
      [CLIENT_MESSAGES.tradeAnswer]: validate(TradeAnswerMessage, (client: Client, { yes }) => this.tradeAnswer(client, yes)),
      [CLIENT_MESSAGES.tradeCancel]: validate(TradeCancelMessage, (client: Client) => this.tradeCancel(client)),
      [CLIENT_MESSAGES.tradeOffer]: validate(TradeOfferMessage, (client: Client, { slots }) => this.tradeOffer(client, slots)),
      [CLIENT_MESSAGES.tradeReady]: validate(TradeReadyMessage, (client: Client, { ready }) => this.tradeReady(client, ready)),
      [CLIENT_MESSAGES.tradeConfirm]: validate(TradeConfirmMessage, (client: Client) => this.tradeConfirm(client)),
      [CLIENT_MESSAGES.say]: validate(SayMessage, (client: Client, { id }) => this.say(client, id)),
      [CLIENT_MESSAGES.glideStart]: validate(GlideStartMessage, (client: Client, { to }) => this.glideStart(client, to)),
      [CLIENT_MESSAGES.stormPop]: validate(StormPopMessage, (client: Client, { wisp }) => this.stormPop(client, wisp)),
    };

    static override async onAuth(token: string, options: unknown): Promise<SeatAuth> {
      return authorizeJoin(profiles, token, options);
    }

    override onCreate() {
      if (WorldRoom.open) throw new Error('this server already has its world room');
      WorldRoom.open = this;
      this.state.stepMs = stepMs;
      this.setFixedTimestep((context) => this.tick(Math.round(context.dtMs)), TICK_RATE);
      this.clock.setInterval(() => this.checkSeats(), SAVE_EVERY_MS);
      this.clock.setInterval(() => this.checkBattles(), BATTLE_CHECK_MS);
      this.clock.setInterval(() => this.checkStormRequests(), STORM_REQUEST_CHECK_MS);
      this.stopListening = profiles.onSignedOut((playerId) => this.signOut(playerId));
      log.info('room created', { room: this.roomName, roomId: this.roomId });
    }

    override onJoin(client: Client) {
      const auth = client.auth as SeatAuth;
      const profile = profiles.get(auth.playerId);
      if (!profile) throw new ServerError(ErrorCode.AUTH_FAILED, 'this profile no longer exists');
      const earlier = this.seatOf(auth.playerId);
      // The battle does not move to the new device: it ends as a run first, so the team keeps its health.
      // Nor does a talk: the new device starts it again.
      if (earlier) {
        // A glide under way lands first, so the new device starts on the island it was flying to.
        earlier.room.land(earlier.sessionId, earlier.seat);
        earlier.room.endBattle(earlier.sessionId, earlier.seat, 'replaced');
        earlier.room.endFight(earlier.seat, 'replaced');
        earlier.room.endTalk(earlier.sessionId, earlier.seat, 'replaced');
        earlier.room.endSkill(earlier.sessionId, earlier.seat, 'replaced');
      }
      // Taking over from another device continues from where that device's character stands.
      const start = earlier
        ? { map: earlier.seat.map, walker: withIntent(earlier.seat.walker, IDLE), canSave: earlier.seat.canSave, language: earlier.seat.language, settings: earlier.seat.settings, progress: earlier.seat.progress }
        : this.load(auth.playerId);
      if (earlier) earlier.room.replace(earlier.sessionId, earlier.seat);

      const seat: Seat = {
        playerId: profile.id,
        session: auth.session,
        name: profile.name,
        createdAt: new Date(profile.createdAt).toISOString(),
        language: auth.language ?? start.language,
        settings: start.settings,
        canSave: start.canSave,
        progress: start.progress,
        map: start.map,
        walker: start.walker,
        glide: null,
        battle: null,
        fight: null,
        watching: null,
        trophyUntil: null,
        offers: [],
        offer: null,
        talk: null,
        restedAt: null,
        skills: this.skillSeatOf(profile.id),
        trade: null,
        bubbleUntil: null,
        dirty: true,
        savedAt: Number.NEGATIVE_INFINITY,
        stopped: false,
        replaced: false,
        closing: false,
        reconnection: null,
      };
      const player = new Player();
      player.name = profile.name;
      player.avatar = profile.avatar;
      player.map = seat.map.id;
      this.seats.set(client.sessionId, seat);
      WorldRoom.seated.set(seat.playerId, { room: this, sessionId: client.sessionId });
      this.state.players.set(client.sessionId, player);
      this.show(client.sessionId, seat);
      this.views.open(client);
      this.state.playerCount = this.state.players.size;
      client.send(SERVER_MESSAGES.welcome, welcome(WORLD, this.state.playerCount, arenaContent !== null));
      client.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
      client.send(SERVER_MESSAGES.story, seat.progress.story satisfies StoryMessage);
      this.sendSkills(client.sessionId, seat);
      client.send(SERVER_MESSAGES.settings, seat.settings satisfies SettingsMessage);
      log.info('player joined', { roomId: this.roomId, sessionId: client.sessionId, playerId: seat.playerId, playerCount: this.state.playerCount, tookOver: earlier !== undefined });
    }

    // Colyseus calls onDrop for every close code but a consented leave, including the ones this room
    // sends itself; those seats go straight on to onLeave.
    override onDrop(client: Client, code: number) {
      const seat = this.seats.get(client.sessionId);
      if (seat?.closing) return;
      const player = this.state.players.get(client.sessionId);
      if (player) player.connected = false;
      if (seat) {
        seat.walker = withIntent(seat.walker, IDLE);
        const reconnection = this.allowReconnection(client, RECONNECT_SECONDS);
        // A seat that is not taken back just ends: Colyseus calls onLeave, which saves it. While the
        // room is closing down this is a plain rejected promise rather than a Deferred.
        reconnection.catch(() => {});
        seat.reconnection = reconnection instanceof Deferred ? reconnection : null;
        this.endTradeOf(seat, 'left');
        this.endAsksOf(client.sessionId);
        this.save(seat);
      }
      log.info('player dropped', { roomId: this.roomId, sessionId: client.sessionId, code });
    }

    // A reconnection does not run onAuth again, so the session is checked here.
    override onReconnect(client: Client) {
      const seat = this.seats.get(client.sessionId);
      const player = this.state.players.get(client.sessionId);
      if (seat) seat.reconnection = null;
      if (seat && !profiles.hasSession(seat.playerId)) {
        this.close(client.sessionId, seat, CLOSE_CODES.signedOut);
        log.info('reconnection refused: signed out', { roomId: this.roomId, sessionId: client.sessionId, playerId: seat.playerId });
        return;
      }
      if (player) player.connected = true;
      this.views.open(client);
      // Messages sent while the connection was down are lost, so the client gets the truth again.
      if (seat) {
        client.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
        client.send(SERVER_MESSAGES.story, seat.progress.story satisfies StoryMessage);
        this.sendSkills(client.sessionId, seat);
        if (seat.battle) client.send(SERVER_MESSAGES.battleView, { battle: battleView(seat.battle.id, seat.battle.state) } satisfies BattleViewMessage);
        const offer = seat.offer && this.offerMessage(seat, seat.offer);
        if (offer) client.send(SERVER_MESSAGES.moveOffer, offer);
        this.sendTalkNode(client.sessionId, seat);
        void this.rejoinFight(client.sessionId, seat);
      }
      log.info('player reconnected', { roomId: this.roomId, sessionId: client.sessionId, inBattle: Boolean(seat && fighting(seat)), talking: Boolean(seat?.talk) });
    }

    override onLeave(client: Client, code: number) {
      const seat = this.seats.get(client.sessionId);
      if (seat && !seat.replaced) {
        this.land(client.sessionId, seat);
        this.endBattle(client.sessionId, seat, 'left');
        this.endFight(seat, 'left');
        this.endTalk(client.sessionId, seat, 'left');
        this.endSkill(client.sessionId, seat, 'left');
        this.save(seat);
      }
      if (seat) {
        this.stopWatching(client.sessionId, seat, 'left');
        this.endTradeOf(seat, 'left');
      }
      this.seats.delete(client.sessionId);
      const held = seat && WorldRoom.seated.get(seat.playerId);
      if (seat && held?.room === this && held.sessionId === client.sessionId) WorldRoom.seated.delete(seat.playerId);
      this.views.close(client);
      this.state.players.delete(client.sessionId);
      this.state.playerCount = this.state.players.size;
      log.info('player left', { roomId: this.roomId, sessionId: client.sessionId, code, playerCount: this.state.playerCount });
    }

    override onDispose() {
      this.stopListening();
      if (WorldRoom.open === this) WorldRoom.open = null;
      for (const [playerId, held] of WorldRoom.seated) if (held.room === this) WorldRoom.seated.delete(playerId);
      this.forEachSeat('onDispose', (sessionId, seat) => {
        this.endTradeOf(seat, 'left');
        if (seat.replaced) return;
        this.land(sessionId, seat);
        this.endBattle(sessionId, seat, 'shutdown');
        this.endFight(seat, 'shutdown');
        this.endTalk(sessionId, seat, 'shutdown');
        this.endSkill(sessionId, seat, 'shutdown');
        this.save(seat);
      });
      log.info('room disposed', { roomId: this.roomId });
    }

    /**
     * Colyseus calls this for an error that escapes a message handler, a tick, a clock timer or a
     * lifecycle hook; without it an error in a tick or timer stops the whole server. The room goes
     * on. A failed message also ends its sender's battle, which may be left half played. Errors in
     * one seat's part of a tick or check are caught closer, by forEachSeat, which ends that seat.
     */
    override onUncaughtException(error: RoomException, method: RoomMethodName) {
      const sessionId = error instanceof OnMessageException ? error.client.sessionId : undefined;
      log.error('room error', { roomId: this.roomId, method, sessionId, ...errorOf(error.cause ?? error) });
      const seat = sessionId === undefined ? undefined : this.seats.get(sessionId);
      if (sessionId !== undefined && seat?.battle) this.dropBattle(sessionId, seat);
    }

    /** Runs one seat's share of a tick or a check. When it throws, that seat ends, or with `battleOnly` just its battle, and the other seats go on. */
    private forEachSeat(task: string, visit: (sessionId: string, seat: Seat) => void, battleOnly = false) {
      for (const [sessionId, seat] of this.seats) {
        try {
          visit(sessionId, seat);
        } catch (error) {
          this.seatFailed(task, sessionId, seat, error, battleOnly);
        }
      }
    }

    private seatFailed(task: string, sessionId: string, seat: Seat, error: unknown, battleOnly: boolean) {
      if (seat.closing) return;
      log.error('seat error', { roomId: this.roomId, sessionId, playerId: seat.playerId, task, ...errorOf(error) });
      if (battleOnly && seat.battle) {
        this.dropBattle(sessionId, seat);
        return;
      }
      // Its battle is left unsettled: the team keeps the health it had before it. The seat is saved
      // as it leaves, and its client joins again. Its fight ends as a run as the seat leaves.
      seat.battle = null;
      this.close(sessionId, seat, CLOSE_CODES.failed);
    }

    /** Ends a battle that hit an error as a run. When even that fails it is dropped unsettled, and the team keeps the health it had before it. */
    private dropBattle(sessionId: string, seat: Seat) {
      const { battle } = seat;
      if (!battle) return;
      try {
        this.endBattle(sessionId, seat, 'failed');
        return;
      } catch (error) {
        log.error('battle dropped', { roomId: this.roomId, playerId: seat.playerId, battle: battle.id, ...errorOf(error) });
      }
      if (seat.battle !== battle) return;
      seat.battle = null;
      const player = this.state.players.get(sessionId);
      if (player) player.inBattle = false;
      const client = this.clients.get(sessionId);
      client?.send(SERVER_MESSAGES.battleResult, { battle: battle.id, outcome: { winner: null, reason: 'ran' }, rewards: [], learned: [], woke: null } satisfies BattleResult);
      client?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
    }

    /** The seat a profile holds, in this room or another of this server, unless it was taken over. */
    private seatOf(playerId: number): { room: WorldRoom; sessionId: string; seat: Seat } | undefined {
      const held = WorldRoom.seated.get(playerId);
      const seat = held?.room.seats.get(held.sessionId);
      return held && seat && !seat.replaced ? { room: held.room, sessionId: held.sessionId, seat } : undefined;
    }

    /**
     * The saved position when it is still a walkable tile of an island the player's story has
     * opened, else the free tile nearest the start map's spawn.
     */
    private load(playerId: number): { map: WorldMap; walker: Walker; canSave: boolean; language: Language; settings: PlayerSettings; progress: Progress } {
      let save: SaveFile | null = null;
      try {
        save = progress.load(playerId);
      } catch (error) {
        // Only the name: a parse error's message can quote the save.
        log.warn('save unreadable; this player will not be saved', { playerId, error: error instanceof Error ? error.name : typeof error });
        return { map: startMap, walker: createWalker(this.arrival()), canSave: false, language: 'en', settings: defaultSettings(), progress: emptyProgress() };
      }
      const held = save ? progressOf(save.data) : emptyProgress();
      const position = save?.data.position;
      const saved = position ? openMap(world, position.map, held.story.flags) : null;
      const stands = saved && position && isWalkable(saved, position) ? { map: saved, walker: createWalker(position, position.facing) } : { map: startMap, walker: createWalker(this.arrival()) };
      return { ...stands, canSave: true, language: save?.data.language ?? 'en', settings: save?.data.settings ?? defaultSettings(), progress: held };
    }

    /**
     * New arrivals on `onMap` spread out around `from`, its spawn unless given, so nobody appears
     * on top of someone already on that island, away players included.
     */
    private arrival(onMap: WorldMap = startMap, from: Point = spawnOf(onMap), except?: Seat): Point {
      const taken = [...this.seats.values()].filter((seat) => !seat.replaced && seat !== except && seat.map === onMap && !seat.glide).map((seat) => seat.walker);
      return freeTileNear(onMap, from, taken);
    }

    private replace(sessionId: string, seat: Seat) {
      seat.replaced = true;
      this.state.players.delete(sessionId);
      this.close(sessionId, seat, CLOSE_CODES.replaced);
    }

    /** Some of the player's sessions ended: their seat goes unless it joined with one that still holds, as after adding a PIN. */
    private signOut(playerId: number) {
      const found = this.seatOf(playerId);
      if (found?.room === this && !profiles.isSessionLive(found.seat.session)) this.close(found.sessionId, found.seat, CLOSE_CODES.signedOut);
    }

    /** Ends a seat from the server side, whether its client is connected or waiting to reconnect. */
    private close(sessionId: string, seat: Seat, code: number) {
      seat.closing = true;
      this.stopWatching(sessionId, seat, 'closed');
      this.endTradeOf(seat, 'left');
      if (seat.reconnection) seat.reconnection.reject(new Error(`seat closed with ${code}`));
      else this.clients.get(sessionId)?.leave(code);
    }

    private walkTo(client: Client, target: Point, from: Point | undefined) {
      const seat = this.seats.get(client.sessionId);
      if (!seat || fighting(seat) || seat.talk || seat.glide || !inBounds(seat.map, target) || !this.walkLimit.take(client.sessionId, now())) return;
      if (!this.command(client, { kind: 'to', target }, from)) client.send(SERVER_MESSAGES.walkRefused, { x: target.x, y: target.y });
    }

    /** `from` is only a hint: planCommand never lets it move the walker anywhere its own intent or the map would not. Ignored in a battle, a talk or a glide. */
    private command(client: Client, command: WalkCommand, from: Point | undefined): boolean {
      const seat = this.seats.get(client.sessionId);
      if (!seat || fighting(seat) || seat.talk || seat.glide) return false;
      const intent = planCommand(seat.map, seat.walker, command, from);
      if (!intent) return false;
      this.endSkill(client.sessionId, seat, 'walk');
      this.stopWatching(client.sessionId, seat, 'walk');
      seat.walker = withIntent(seat.walker, intent);
      return true;
    }

    private tick(dtMs: number) {
      const at = now();
      this.forEachSeat('tick', (sessionId, seat) => {
        if (seat.glide && at >= seat.glide.landsAt && !seat.replaced && !seat.closing) this.land(sessionId, seat);
        const before = seat.walker;
        const after = stepWalker(seat.map, before, dtMs, stepMs);
        seat.walker = after;
        if (after.x !== before.x || after.y !== before.y || after.facing !== before.facing) seat.dirty = true;
        if (before.moving && !after.moving) seat.stopped = true;
        const arrived = arrivedAt(before, after);
        if (arrived && !seat.replaced && !seat.closing) this.arrive(sessionId, seat, arrived, before.facing);
        if (seat.stopped && !seat.replaced && !seat.closing && at - seat.savedAt >= STOP_SAVE_GAP_MS) {
          seat.stopped = false;
          this.save(seat);
        }
        if (!seat.replaced && !seat.closing) tickSkills(this.skillRoom(sessionId, seat));
        if (seat.trophyUntil !== null && at >= seat.trophyUntil) this.showTrophy(sessionId, seat, null);
        if (seat.bubbleUntil !== null && at >= seat.bubbleUntil) this.showBubble(sessionId, seat, null);
        this.show(sessionId, seat);
      });
      this.checkAsks(at);
      this.checkTrades(at);
      this.tickStorm(at);
      this.views.tick();
    }

    /** A step ended on `tile`: rest at a shrine in reach, reach the marks in reach, then maybe meet a wild creature in tall grass. */
    private arrive(sessionId: string, seat: Seat, tile: Point, facing: Direction) {
      const before = seat.progress;
      const shrine = shrineAt(seat.map, tile);
      if (shrine !== null && shrine !== seat.restedAt) this.rest(sessionId, seat, shrine);
      seat.restedAt = shrine;
      for (const mark of marksAt(seat.map, tile)) this.applyStory(sessionId, seat, questEvent(seat.progress, { kind: 'reached', mark }, story));
      // A trader may still walk, and a shrine or a quest can change what they hold: both see the trays afresh and agree again.
      if (seat.trade && seat.progress !== before) {
        backToPick(seat.trade, now());
        this.sendTradeState(seat.trade);
      }
      // Nobody is ambushed while away: a dropped player's last step can still end in the grass. A
      // talk or a gather stops the walk, but the step under way still ends.
      if (fighting(seat) || seat.offer || seat.talk || seat.skills.attempt || seat.trade || seat.glide || seat.reconnection || !canBattle(seat.progress)) return;
      const zoneId = encounterZoneAt(seat.map, tile);
      const zone = zoneId === null ? undefined : world.encounters.get(zoneId);
      const wild = zone ? rollEncounter(zone, this.encounterRng) : null;
      if (!zone || !wild) return;
      // The step onto the grass has ended, and the walker may already have started the next one: it stays here.
      if (arenaContent) void this.openWildFight(sessionId, seat, wild, zone, createWalker(tile, facing));
      else this.startBattle(sessionId, seat, { tile, facing, zone, wild });
    }

    private rest(sessionId: string, seat: Seat, shrine: string) {
      seat.progress = { ...healTeam(seat.progress, world.battle), lastShrine: { map: seat.map.id, shrine } };
      this.changed(seat);
      const client = this.clients.get(sessionId);
      if (!this.applyStory(sessionId, seat, questEvent(seat.progress, { kind: 'rested', shrine }, story))) client?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
      client?.send(SERVER_MESSAGES.storage, { shrine, storage: seat.progress.storage } satisfies StorageMessage);
      log.info('player rested', { roomId: this.roomId, playerId: seat.playerId, shrine });
    }

    private startBattle(sessionId: string, seat: Seat, { tile, facing, zone, wild }: { tile: Point; facing: Direction; zone: EncounterZone; wild: WildEncounter }) {
      const client = this.clients.get(sessionId);
      if (!client) return;
      this.endTalk(sessionId, seat, 'battle');
      this.endSkill(sessionId, seat, 'battle');
      this.endTradeOf(seat, 'battle');
      const battleSeed = seed();
      let begun: ReturnType<typeof beginBattle>;
      try {
        begun = beginBattle({ id: randomUUID(), seed: battleSeed, zone, wild, team: seat.progress.team, content: world.battle, now: now() });
      } catch (error) {
        log.warn('could not start a battle', { roomId: this.roomId, playerId: seat.playerId, zone: zone.id, error: error instanceof Error ? error.message : String(error) });
        return;
      }
      // The step onto the grass has ended, and the walker may already have started the next one: it stays here.
      seat.walker = createWalker(tile, facing);
      seat.battle = begun.battle;
      seat.progress = markSeen(seat.progress, wild.species);
      // Saved at once with the team as it was before the battle, so a server that stops before the
      // battle ends brings the player back here, in the world, rather than wherever they last stood.
      this.changed(seat);
      const player = this.state.players.get(sessionId);
      if (player) player.inBattle = true;
      client.send(SERVER_MESSAGES.battleStarted, { battle: battleView(begun.battle.id, begun.battle.state), events: begun.events } satisfies BattleUpdate);
      client.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
      log.info('battle started', { roomId: this.roomId, playerId: seat.playerId, battle: begun.battle.id, zone: zone.id, species: wild.species, level: wild.level });
      log.debug('battle seed', { roomId: this.roomId, battle: begun.battle.id, seed: battleSeed });
    }

    /** The seat of a client whose request is within its rate limit; extra requests are dropped without an answer, like extra walk.to. */
    private requestingSeat(client: Client): Seat | undefined {
      const seat = this.seats.get(client.sessionId);
      if (!seat || seat.replaced || seat.closing || !this.requestLimit.take(client.sessionId, now())) return undefined;
      return seat;
    }

    private refuse(client: Client, request: string, reason: RefusalReason) {
      client.send(SERVER_MESSAGES.refused, { request, reason } satisfies Refused);
    }

    private battleRequest(client: Client, request: string, wanted: BattleRequest) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const { battle } = seat;
      if (!battle) {
        this.refuse(client, request, 'notInBattle');
        return;
      }
      battle.lastInputAt = now();
      const planned = planRequest(wanted, battle.state, seat.progress, world.battle);
      if (!planned.ok) {
        this.refuse(client, request, planned.reason);
        return;
      }
      // The step is played on copies first, so one that throws changes neither the battle nor the treats.
      const step = nextStep(battle, planned.action, world.battle);
      const usedItem = planned.progress !== seat.progress;
      commitStep(battle, step);
      seat.progress = planned.progress;
      this.sendTurn(client.sessionId, battle, step.events);
      if (battle.state.phase === 'over') {
        this.finishBattle(client.sessionId, seat, battle);
      } else if (usedItem) {
        this.changed(seat);
        client.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
      }
    }

    private sendTurn(sessionId: string, battle: LiveBattle, events: readonly BattleEvent[]) {
      this.clients.get(sessionId)?.send(SERVER_MESSAGES.battleTurn, { battle: battleView(battle.id, battle.state), events } satisfies BattleUpdate);
    }

    /** Ends a seat's battle, if it has one, as a run: its player timed out, left, was replaced, or the room is closing. */
    private endBattle(sessionId: string, seat: Seat, why: 'idle' | 'left' | 'replaced' | 'shutdown' | 'failed') {
      const { battle } = seat;
      if (!battle) return;
      log.info('battle abandoned', { roomId: this.roomId, playerId: seat.playerId, battle: battle.id, why });
      this.sendTurn(sessionId, battle, abandonBattle(battle));
      this.finishBattle(sessionId, seat, battle);
    }

    /** Applies a finished battle to the player's creatures and tells them how it went. */
    private finishBattle(sessionId: string, seat: Seat, battle: LiveBattle) {
      const settled = settleBattle(seat.progress, battle, world.battle);
      const progressAfter = settled.fainted ? wakeAfterFainting(settled.progress, world.shrines.teamFainted, world.battle) : settled.progress;
      seat.progress = progressAfter;
      seat.battle = null;
      seat.offers = [...settled.offers];
      const woke = settled.fainted ? this.wake(sessionId, seat) : null;
      const player = this.state.players.get(sessionId);
      if (player) player.inBattle = false;
      this.changed(seat);
      const outcome = battle.state.outcome ?? { winner: null, reason: 'ran' };
      const client = this.clients.get(sessionId);
      if (client && settled.befriended) client.send(SERVER_MESSAGES.battleBefriend, { battle: battle.id, ...settled.befriended } satisfies BefriendResult);
      client?.send(SERVER_MESSAGES.battleResult, { battle: battle.id, outcome, rewards: settled.rewards, learned: settled.learned, woke } satisfies BattleResult);
      const counted = countEvents(seat.progress, battleEvents(battle.state.outcome, battle.zone, settled.befriended?.species ?? null), story);
      if (!this.applyStory(sessionId, seat, counted)) this.offerNext(sessionId, seat);
      log.info('battle ended', {
        roomId: this.roomId,
        playerId: seat.playerId,
        battle: battle.id,
        reason: outcome.reason,
        winner: outcome.winner,
        turns: battle.state.turn,
        rewards: settled.rewards.length,
        learned: settled.learned.length,
        offers: settled.offers.length,
        befriended: settled.befriended?.placedIn ?? null,
        woke: woke !== null,
      });
    }

    /**
     * Starts an arena fight with a wild creature for a player in this room, when arena battles are on
     * and the player could meet one in the grass, as tall grass does but outside any zone. The fight
     * is played in its own arena room, where `arena.join` seats the player. Resolves to the fight's
     * id, or null when none started.
     */
    async startWildFight(playerId: number, wild: WildEncounter): Promise<string | null> {
      const found = this.freeToFight(playerId);
      return found ? this.openWildFight(found[0], found[1], wild, null, withIntent(found[1].walker, IDLE)) : null;
    }

    /**
     * The `arena.practice` switch, for tests and the browser check only, never a client's: a best of 3
     * against the computer's `BOT` with `opponents` (the first three), when arena battles are on.
     * The player picks three in the arena room. Like every best of 3 it changes nothing on the team.
     * Resolves to the fight's id, or null when none started.
     */
    async startPractice(playerId: number, opponents: readonly WildEncounter[]): Promise<string | null> {
      const found = this.freeToFight(playerId);
      if (!found || !arenaContent || opponents.length === 0) return null;
      const [sessionId, seat] = found;
      const computer = opponents.slice(0, ROUNDS).map(({ species, level }, at) => ({
        place: null,
        fighter: { id: `b${at + 1}`, species, level, loadout: wildLoadout(species, level, arenaContent), turtle: false, computer: true },
      }));
      return this.openFight(sessionId, seat, null, withIntent(seat.walker, IDLE), { practice: true }, () => {
        const team = roundsTeam(seat.progress.team, seat.settings.turtle);
        const setup: RoundsFightSetup = { mode: 'rounds', seed: seed(), picks: [team.slice(0, ROUNDS), computer] };
        return { setup, minds: [{ side: 1, mind: 'BOT' }], pickers: [{ side: 0, team }] };
      });
    }

    /** The player's seat in this room when it could start a fight now, with its session id. */
    private freeToFight(playerId: number): [string, Seat] | null {
      const found = [...this.seats].find(([, seat]) => seat.playerId === playerId && !seat.replaced && !seat.closing);
      if (!found) return null;
      const [, seat] = found;
      return fighting(seat) || seat.offer || seat.talk || seat.skills.attempt || seat.watching || seat.glide || seat.reconnection || !canBattle(seat.progress) ? null : found;
    }

    /**
     * Plans a wild fight in `zone` (null for none), under its weather, with the player standing as
     * `walker`, and sends `arena.join`. Resolves to the fight's id, or null when none started.
     */
    private async openWildFight(sessionId: string, seat: Seat, wild: WildEncounter, zone: EncounterZone | null, walker: Walker): Promise<string | null> {
      if (!arenaContent) return null;
      const { turtle } = seat.settings;
      return this.openFight(sessionId, seat, zone?.id ?? null, walker, { species: wild.species, level: wild.level, turtle }, () => {
        const setup = arenaWildSetup({
          seed: seed(),
          team: seat.progress.team,
          wild,
          wildLoadout: wildLoadout(wild.species, wild.level, arenaContent),
          turtle,
          inventory: seat.progress.inventory,
          content: world.battle,
          weather: zone?.weather ?? null,
        });
        seat.progress = markSeen(seat.progress, wild.species);
        return { setup, minds: [{ side: 1, mind: wildFightMind(setup, turtle, arenaContent.arena) }] };
      });
    }

    /**
     * Plans a fight for the seat's player on side 0, standing as `walker`, and sends `arena.join`.
     * `plan` makes its setup once talks and skills have ended; when anything throws, no fight
     * starts. `logged` goes on the `fight planned` line. Resolves to the fight's id, or null.
     */
    private async openFight(
      sessionId: string,
      seat: Seat,
      zone: string | null,
      walker: Walker,
      logged: Readonly<Record<string, unknown>>,
      plan: () => Pick<FightPlan, 'setup' | 'minds' | 'pickers'>,
      trainer: TrainerTalk | null = null,
    ): Promise<string | null> {
      const { playerId } = seat;
      const fightId = randomUUID();
      const fight: LiveFight = { id: fightId, zone, duel: false, side: 0, trainer };
      // It never rejects, so a caller that does not wait cannot leave a rejection to stop the server.
      try {
        this.endTalk(sessionId, seat, 'battle');
        this.endSkill(sessionId, seat, 'battle');
        this.endTradeOf(seat, 'battle');
        const planned = plan();
        seat.walker = walker;
        seat.fight = fight;
        this.changed(seat);
        this.showFighting(sessionId, true);
        await fights.open({ fightId, ...planned, seats: [{ playerId, side: 0 }], ended: (end) => this.finishFight(end), seatLost: (lost) => this.fightSeatLost(fightId, lost) });
      } catch (error) {
        log.warn('could not start a fight', { roomId: this.roomId, playerId, fight: fightId, ...errorOf(error) });
        if (seat.fight === fight) {
          seat.fight = null;
          this.showFighting(sessionId, false);
          this.clients.get(sessionId)?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
        }
        return null;
      }
      log.info('fight planned', { roomId: this.roomId, playerId, fight: fightId, zone, ...logged });
      await this.sendFightJoin(sessionId, seat);
      return fightId;
    }

    /** Sends `arena.join` with a fresh seat in the seat's fight room. */
    private async sendFightJoin(sessionId: string, seat: Seat) {
      const { fight } = seat;
      if (!fight) return;
      try {
        const reservation = await fights.reserve(fight.id, seat.playerId);
        if (reservation && seat.fight === fight) this.clients.get(sessionId)?.send(SERVER_MESSAGES.arenaJoin, { fightId: fight.id, reservation } satisfies ArenaJoinMessage);
      } catch (error) {
        // The fight's room closed meanwhile: its end settles the fight.
        log.warn('could not reserve a fight seat', { roomId: this.roomId, playerId: seat.playerId, fight: fight.id, ...errorOf(error) });
      }
    }

    /** A player still in the world whose seat in its fight room is gone gets a new one; one away gets it on coming back. */
    private fightSeatLost(fightId: string, playerId: number) {
      const found = [...this.seats].find(([, seat]) => seat.fight?.id === fightId && seat.playerId === playerId);
      if (found && !found[1].reconnection && !found[1].closing) void this.sendFightJoin(...found);
    }

    /** A player back in the world whose seat in its fight room is gone gets a new one; one still held reconnects there by itself. */
    private async rejoinFight(sessionId: string, seat: Seat) {
      if (seat.fight && !fights.holds(seat.fight.id, seat.playerId)) await this.sendFightJoin(sessionId, seat);
    }

    /** Stops a seat's fight, if it has one: its arena room ends it as a run, and `finishFight` settles it at once. */
    private endFight(seat: Seat, why: FightStop) {
      if (seat.fight) fights.stop(seat.fight.id, why);
    }

    private showFighting(sessionId: string, on: boolean, duel = false) {
      const player = this.state.players.get(sessionId);
      if (!player) return;
      player.inBattle = on;
      player.duelling = on && duel;
    }

    /** Puts the trophy on the seat's courier until `until`, or takes it off with null. */
    private showTrophy(sessionId: string, seat: Seat, until: number | null) {
      seat.trophyUntil = until;
      const player = this.state.players.get(sessionId);
      if (player) player.trophy = until !== null;
    }

    /** Applies an ended fight to each of its players' creatures, saves at once and sends `arena.result`; a duel's watchers get it too. */
    private finishFight(end: FightEnd) {
      for (const [sessionId, seat] of [...this.seats].filter(([, each]) => each.watching === end.fightId)) this.watchedToEnd(sessionId, seat, end);
      for (const [sessionId, seat] of [...this.seats].filter(([, each]) => each.fight?.id === end.fightId)) {
        try {
          this.settleFight(sessionId, seat, end);
        } catch (error) {
          seat.fight = null;
          this.showFighting(sessionId, false);
          this.seatFailed('fight', sessionId, seat, error, false);
        }
      }
    }

    private settleFight(sessionId: string, seat: Seat, { fightId, fight, why }: FightEnd) {
      const zone = seat.fight?.zone ?? null;
      const duel = seat.fight?.duel ?? false;
      const side = seat.fight?.side ?? 0;
      const trainer = seat.fight?.trainer ?? null;
      const settled = duel ? settleDuel(seat.progress, fight, side, world.battle) : settleFight(seat.progress, fight, world.battle, trainer?.trainer.reward.xpPercent ?? 0);
      seat.progress = settled.fainted ? wakeAfterFainting(settled.progress, world.shrines.teamFainted, world.battle) : settled.progress;
      seat.fight = null;
      const woke = settled.fainted ? this.wake(sessionId, seat) : null;
      this.showFighting(sessionId, false);
      this.changed(seat);
      const outcome = fight?.outcome ?? null;
      const theirs = fight?.mode === 'rounds' && fight.outcome ? duelOutcomeFor(fight.outcome, side) : outcome;
      if (duel && fight?.mode === 'rounds' && fight.outcome?.winner === side) this.showTrophy(sessionId, seat, now() + DUEL_TROPHY_MS);
      this.clients.get(sessionId)?.send(SERVER_MESSAGES.arenaResult, {
        fightId,
        outcome: theirs,
        rewards: settled.rewards,
        befriended: settled.befriended,
        learned: settled.learned,
        rounds: fight?.mode === 'rounds' ? fight.rounds : [],
        woke,
      } satisfies ArenaResultMessage);
      const counted = countEvents(seat.progress, duel ? [] : fightEvents(outcome, zone, settled.befriended?.species ?? null), story);
      if (!this.applyStory(sessionId, seat, counted)) this.offerNext(sessionId, seat);
      if (trainer) this.backToTalk(sessionId, seat, trainer, outcome?.result === 'won');
      log.info('fight settled', {
        roomId: this.roomId,
        playerId: seat.playerId,
        fight: fightId,
        zone,
        duel,
        why,
        result: theirs?.result ?? null,
        rewards: settled.rewards.length,
        learned: settled.learned.length,
        befriended: settled.befriended?.placedIn ?? null,
        woke: woke !== null,
      });
    }

    /**
     * Starts a best of 3 against `trainer` from the talk at `conversation`, the node with its fight:
     * the talk ends, the player picks three in the arena room, and the fight's end opens the talk
     * again (`backToTalk`). Resolves to the fight's id, or null when none started.
     */
    private async startTrainerFight(sessionId: string, seat: Seat, conversation: Conversation, trainer: Trainer): Promise<string | null> {
      if (!arenaContent || fighting(seat) || seat.offer || seat.skills.attempt || !canBattle(seat.progress)) {
        this.endTalk(sessionId, seat, 'failed');
        return null;
      }
      const { turtle } = seat.settings;
      const opened = { trainer, conversation };
      return this.openFight(
        sessionId,
        seat,
        null,
        withIntent(seat.walker, IDLE),
        { trainer: trainer.id },
        () => {
          const team = roundsTeam(seat.progress.team, turtle);
          const setup: RoundsFightSetup = { mode: 'rounds', seed: seed(), picks: [team.slice(0, ROUNDS), trainerPicks(trainer)] };
          return { setup, minds: [{ side: 1, mind: trainerMind(trainer, turtle) }], pickers: [{ side: 0, team }] };
        },
        opened,
      );
    }

    /**
     * After a trainer's fight: the talk goes on to the fight node's `won` or `lost` node
     * (`endTrainerFight`), whose story is applied, and opens again there for a player still here
     * and free to talk. A move offer that story brings waits for the talk, as after `talk.start`. The
     * page shows the talk once the fight's result is put away.
     */
    private backToTalk(sessionId: string, seat: Seat, { conversation }: TrainerTalk, won: boolean) {
      const step = endTrainerFight(conversation, won, seat.progress, story);
      if (!step) return;
      this.applyStory(sessionId, seat, step, this.deliveries(seat, step));
      const player = this.state.players.get(sessionId);
      if (!step.conversation || !player || !this.clients.get(sessionId) || seat.reconnection || seat.closing || seat.replaced || fighting(seat) || seat.talk || seat.trade) return;
      this.talkCount += 1;
      seat.talk = { id: this.talkCount, conversation: step.conversation, lastInputAt: now() };
      player.talking = true;
      log.info('talk started', { roomId: this.roomId, playerId: seat.playerId, conversation: seat.talk.id, npc: conversation.npc, node: step.conversation.node, won });
      this.sendTalkNode(sessionId, seat);
    }

    /**
     * After the whole team fainted: back at the last shrine, on whichever open island it is, else at
     * the spawn of the island the player is on, on a free tile near it.
     */
    private wake(sessionId: string, seat: Seat): WakePoint {
      const last = seat.progress.lastShrine;
      const shrineMap = last ? openMap(world, last.map, seat.progress.story.flags) : null;
      const onMap = shrineMap && last && Object.hasOwn(shrineMap.shrines, last.shrine) ? shrineMap : seat.map;
      const shrine = last && last.map === onMap.id && Object.hasOwn(onMap.shrines, last.shrine) ? last.shrine : null;
      this.place(sessionId, seat, onMap, wakePoint(onMap, last));
      return { map: onMap.id, shrine };
    }

    /** Puts the seat's courier on the island `onMap`, on the free tile nearest `near`, standing still and shown to that island. */
    private place(sessionId: string, seat: Seat, onMap: WorldMap, near: Point) {
      seat.map = onMap;
      seat.walker = createWalker(this.arrival(onMap, near, seat));
      seat.restedAt = shrineAt(onMap, seat.walker);
      const player = this.state.players.get(sessionId);
      if (player) player.map = onMap.id;
      this.show(sessionId, seat);
      this.views.sync();
    }

    /**
     * `glide.start`: glides from the glide spot next to the player to the island `to`. The player
     * stops, is hidden from both islands and busy for GLIDE_MS, and then lands (`land`).
     */
    private glideStart(client: Client, to: string) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const planned = planGlide(world, to, { map: seat.map, at: seat.walker, flags: seat.progress.story.flags, busy: this.duelBusy(seat), now: now() });
      if (typeof planned === 'string') {
        this.refuse(client, CLIENT_MESSAGES.glideStart, planned);
        return;
      }
      seat.walker = createWalker(seat.walker, seat.walker.facing);
      seat.glide = planned;
      const player = this.state.players.get(client.sessionId);
      if (player) player.gliding = true;
      log.info('glide started', { roomId: this.roomId, playerId: seat.playerId, from: planned.from, to: planned.island });
    }

    /**
     * Lands the seat's glide, if it has one: on the landing named after the glide spot it left, else
     * the island's spawn, and saved there at once. A glide cannot fail: a player who dropped, left or
     * was taken over meanwhile lands too.
     */
    private land(sessionId: string, seat: Seat) {
      const { glide } = seat;
      if (!glide) return;
      seat.glide = null;
      this.place(sessionId, seat, glide.map, landingPoint(glide.map, glide.from));
      const player = this.state.players.get(sessionId);
      if (player) player.gliding = false;
      seat.dirty = true;
      this.save(seat);
      log.info('glide landed', { roomId: this.roomId, playerId: seat.playerId, island: glide.island });
    }

    /** What `move.offer` says about `offer`, or null when its creature is no longer there. */
    private offerMessage(seat: Seat, offer: OutstandingOffer): MoveOffer | null {
      const creature = offerFits(seat.progress, offer) ? seat.progress.team[offer.index] : undefined;
      return creature ? { offer: offer.id, index: offer.index, species: creature.species, move: offer.move, moves: creature.moves } : null;
    }

    /** Sends the next waiting move offer, if there is one, and then `progress`. */
    private offerNext(sessionId: string, seat: Seat) {
      const client = this.clients.get(sessionId);
      let pending = seat.offers.shift();
      while (pending && !offerFits(seat.progress, pending)) pending = seat.offers.shift();
      if (pending) {
        this.offerCount += 1;
        seat.offer = { ...pending, id: this.offerCount, sentAt: now() };
        const offer = this.offerMessage(seat, seat.offer);
        if (offer) client?.send(SERVER_MESSAGES.moveOffer, offer);
        log.info('move offered', { roomId: this.roomId, playerId: seat.playerId, offer: seat.offer.id, index: pending.index, move: pending.move });
      }
      client?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
    }

    /** The player's answer to the outstanding move offer: forget the move in slot `forget` for it, or skip it with null. */
    private chooseMove(client: Client, offer: number, forget: number | null) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const current = seat.offer;
      if (!current) {
        this.refuse(client, CLIENT_MESSAGES.moveChoose, 'notNow');
        return;
      }
      if (current.id === offer && !offerFits(seat.progress, current)) {
        // Its team place holds another creature now, so the offer can never be answered: it goes.
        this.refuse(client, CLIENT_MESSAGES.moveChoose, 'invalid');
        this.settleOffer(client.sessionId, seat, seat.progress, 'stale');
        return;
      }
      const next = current.id === offer ? answerMove(seat.progress, current, forget) : null;
      if (!next) {
        this.refuse(client, CLIENT_MESSAGES.moveChoose, 'invalid');
        return;
      }
      this.settleOffer(client.sessionId, seat, next, forget === null ? 'skipped' : 'learned');
    }

    /**
     * Closes the outstanding offer with the progress after it, saves at once, and sends the next offer
     * and `progress`. A trader may answer one that came mid-trade: a move learned changes what the
     * trays show, so the trade goes back to picking.
     */
    private settleOffer(sessionId: string, seat: Seat, next: Progress, how: 'learned' | 'skipped' | 'timedOut' | 'stale') {
      const { offer } = seat;
      if (!offer) return;
      const changed = next !== seat.progress;
      seat.offer = null;
      seat.progress = next;
      this.changed(seat);
      log.info('move offer settled', { roomId: this.roomId, playerId: seat.playerId, offer: offer.id, index: offer.index, move: offer.move, how });
      this.offerNext(sessionId, seat);
      if (seat.trade && changed) {
        backToPick(seat.trade, now());
        this.sendTradeState(seat.trade);
      }
    }

    /** Applies a team, starter or storage change the player asked for, or refuses it. Returns whether it was done. */
    private progressRequest(client: Client, request: string, change: (seat: Seat) => Progress | RefusalReason): boolean {
      const seat = this.requestingSeat(client);
      if (!seat) return false;
      // Team places name the creature a move offer is for, and trade trays name creatures by place
      // too, so they stay put until the offer is answered or the trade is over.
      const next = fighting(seat) ? 'inBattle' : seat.offer || seat.trade ? 'notNow' : change(seat);
      if (typeof next === 'string') {
        this.refuse(client, request, next);
        return false;
      }
      seat.progress = next;
      this.changed(seat);
      client.send(SERVER_MESSAGES.progress, progressMessage(next, world.battle));
      return true;
    }

    private storageSwap(client: Client, team: number | null, storage: number | null) {
      const seat = this.seats.get(client.sessionId);
      const shrine = seat && !seat.glide ? shrineAt(seat.map, seat.walker) : null;
      const done = this.progressRequest(client, CLIENT_MESSAGES.storageSwap, (current) =>
        shrine === null ? 'notAtShrine' : (swapStorage(current.progress, team, storage) ?? storageRefusal(current.progress, team, storage)),
      );
      if (done && seat && shrine !== null) client.send(SERVER_MESSAGES.storage, { shrine, storage: seat.progress.storage } satisfies StorageMessage);
    }

    /** A starter for a player with no creature; then any talk ends, since what the dialogue checks has changed. */
    private chooseStarter(client: Client, species: string) {
      const done = this.progressRequest(
        client,
        CLIENT_MESSAGES.starterChoose,
        (seat) => starterRefusal(seat.progress, seat.talk?.conversation ?? null, story) ?? chooseStarter(seat.progress, species, world.starters, world.battle) ?? 'invalid',
      );
      const seat = this.seats.get(client.sessionId);
      if (done && seat) this.endTalk(client.sessionId, seat, 'starter');
    }

    /**
     * The player changed their settings: saved at once, and sent back so every page shows what was
     * saved. The turtle setting changes how a fight goes, so it waits until the fight is over.
     */
    private setSettings(client: Client, request: string, change: (settings: PlayerSettings) => PlayerSettings) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      if (request === CLIENT_MESSAGES.settingsTurtle && fighting(seat)) {
        this.refuse(client, request, 'inBattle');
        return;
      }
      seat.settings = change(seat.settings);
      this.changed(seat);
      client.send(SERVER_MESSAGES.settings, seat.settings satisfies SettingsMessage);
      log.info('settings changed', { roomId: this.roomId, playerId: seat.playerId, readToMe: seat.settings.readToMe, turtle: seat.settings.turtle, sounds: seat.settings.sounds });
    }

    /** Puts a loadout on a team creature's arena buttons (core `setLoadout`), saved at once. Not during a fight, which reads it. */
    private setLoadout(client: Client, index: number, loadout: Loadout) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const next = fighting(seat) ? 'inBattle' : seat.trade ? 'notNow' : (setLoadout(seat.progress, index, loadout, world.battle) ?? 'invalid');
      if (typeof next === 'string') {
        this.refuse(client, CLIENT_MESSAGES.loadoutSet, next);
        return;
      }
      seat.progress = next;
      this.changed(seat);
      client.send(SERVER_MESSAGES.progress, progressMessage(next, world.battle));
    }

    /** Why a seat could not start or watch a duel, or glide, now: in a fight, or talking, choosing a move, doing a skill, watching, trading, gliding or away; null when free. */
    private duelBusy(seat: Seat): RefusalReason | null {
      if (fighting(seat)) return 'inBattle';
      return seat.talk || seat.offer || seat.skills.attempt || seat.watching || seat.trade || seat.glide || seat.reconnection || seat.replaced || seat.closing ? 'notNow' : null;
    }

    /** Whether a seat is free and has the standing creatures a duel needs. */
    private canStartDuel(seat: Seat): boolean {
      return this.duelBusy(seat) === null && canDuel(seat.progress.team);
    }

    /** Why the player at \`sessionId\` may not ask the one at \`to\` for a duel now, or null. */
    private askRefusal(sessionId: string, seat: Seat, to: string, other: Seat | undefined): RefusalReason | null {
      if (!other || to === sessionId || other.replaced) return 'invalid';
      // Before any busy check, so an ask tells nothing of what a courier on another island is doing.
      if (other.map !== seat.map) return 'tooFar';
      const busy = this.duelBusy(seat);
      if (busy !== null) return busy;
      if (!arenaContent || this.asking(sessionId, to) || !canDuel(seat.progress.team) || !this.canStartDuel(other) || this.duels.paused(seat.playerId, other.playerId, now())) return 'notNow';
      return inDuelReach(placed(seat), placed(other)) ? null : 'tooFar';
    }

    /** \`duel.ask\`: asks the player at \`to\`, who gets \`duel.asked\` with the asker's duel creatures. */
    private duelAsk(client: Client, to: string, even: boolean) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const other = this.seats.get(to);
      const refusal = this.askRefusal(client.sessionId, seat, to, other);
      if (refusal !== null || !other) {
        this.refuse(client, CLIENT_MESSAGES.duelAsk, refusal ?? 'invalid');
        return;
      }
      this.duels.open({ from: client.sessionId, to, fromPlayer: seat.playerId, toPlayer: other.playerId, even, at: now() });
      const creatures = duelLineup(seat.progress.team).map(({ creature }) => ({ species: creature.species, level: creature.level }));
      this.clients.get(to)?.send(SERVER_MESSAGES.duelAsked, { from: client.sessionId, creatures, even } satisfies DuelAskedMessage);
      log.info('duel asked', { roomId: this.roomId, playerId: seat.playerId, to: other.playerId, even });
    }

    /** \`duel.answer\`: no declines the ask waiting for this player; yes starts the duel when both can still have it. */
    private duelAnswer(client: Client, yes: boolean) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const ask = this.duels.waitingFor(client.sessionId);
      if (!ask) {
        this.refuse(client, CLIENT_MESSAGES.duelAnswer, 'notNow');
        return;
      }
      if (!yes) {
        this.closeAsk(ask, 'declined');
        return;
      }
      const asker = this.seats.get(ask.from);
      const askerFree = asker !== undefined && this.canStartDuel(asker);
      if (!asker || !askerFree || !this.canStartDuel(seat)) {
        this.refuse(client, CLIENT_MESSAGES.duelAnswer, 'notNow');
        this.closeAsk(ask, askerFree ? 'gone' : 'cancelled');
        return;
      }
      if (!inDuelReach(placed(asker), placed(seat))) {
        this.refuse(client, CLIENT_MESSAGES.duelAnswer, 'tooFar');
        this.closeAsk(ask, 'cancelled');
        return;
      }
      // Closed at once, so a second yes on the way finds no ask while the duel's room is made.
      this.duels.close(ask, 'accepted', now());
      void this.openDuel(ask, [ask.from, asker], [client.sessionId, seat]);
    }

    /** \`duel.cancel\`: takes back this player's ask, which pauses the pair like a no. */
    private duelCancel(client: Client) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const ask = this.duels.madeBy(client.sessionId);
      if (ask) this.closeAsk(ask, 'cancelled');
      else this.refuse(client, CLIENT_MESSAGES.duelCancel, 'notNow');
    }

    /** Ends an ask that did not start a duel and tells both players. */
    private closeAsk(ask: DuelAsk, end: Exclude<AskEnd, 'accepted'>) {
      this.duels.close(ask, end, now());
      this.tellAnswered(ask, false, end);
    }

    private tellAnswered(ask: DuelAsk, yes: boolean, end: AskEnd) {
      for (const sessionId of [ask.from, ask.to]) this.clients.get(sessionId)?.send(SERVER_MESSAGES.duelAnswered, { yes } satisfies DuelAnsweredMessage);
      log.info('duel answered', { roomId: this.roomId, playerId: ask.fromPlayer, to: ask.toPlayer, end });
    }

    /**
     * Each tick: an ask left unanswered for DUEL_ANSWER_MS declines by itself; one whose players can no
     * longer duel ends. When the asker is the one who left or got busy, it ends as taken back, so the
     * pair waits as after a no and the card cannot pop up again and again.
     */
    private checkAsks(at: number) {
      for (const ask of this.duels.expired(at)) this.closeAsk(ask, 'timedOut');
      for (const ask of this.duels.all()) {
        const from = this.seats.get(ask.from);
        const to = this.seats.get(ask.to);
        if (!from || this.duelBusy(from) !== null) this.closeAsk(ask, 'cancelled');
        else if (!to || this.duelBusy(to) !== null) this.closeAsk(ask, 'gone');
      }
    }

    /** Ends every duel and trade ask the player at this session made (as taken back) or waits to answer (as gone). */
    private endAsksOf(sessionId: string) {
      const duel = this.duels.of(sessionId);
      if (duel) this.closeAsk(duel, duel.from === sessionId ? 'cancelled' : 'gone');
      const trade = this.tradeAsks.of(sessionId);
      if (trade) this.closeTradeAsk(trade, trade.from === sessionId ? 'cancelled' : 'gone');
    }

    /**
     * Starts the best of 3 an accepted ask agreed on, the asker on side 0 (core \`duelSetup\`), tells
     * both players, and sends each \`arena.join\`. Both pick three in the arena room from every
     * standing creature (core \`duelTeams\`), the setup's first three standing being the defaults.
     * Resolves to the fight's id, or null when none started.
     */
    private async openDuel(ask: DuelAsk, ...players: readonly [readonly [string, Seat], readonly [string, Seat]]): Promise<string | null> {
      const [[, asker], [, answerer]] = players;
      const fightId = randomUUID();
      try {
        const options = { teams: [asker.progress.team, answerer.progress.team], even: ask.even, turtles: [asker.settings.turtle, answerer.settings.turtle], content: world.battle } as const;
        const setup = duelSetup({ seed: seed(), ...options });
        const teams = duelTeams(options);
        players.forEach(([sessionId, seat], side) => {
          this.endTalk(sessionId, seat, 'battle');
          this.endSkill(sessionId, seat, 'battle');
          this.endTradeOf(seat, 'battle');
          seat.walker = withIntent(seat.walker, IDLE);
          seat.fight = { id: fightId, zone: null, duel: true, side: side === 0 ? 0 : 1, trainer: null };
          this.showFighting(sessionId, true, true);
        });
        const seats = [
          { playerId: asker.playerId, side: 0 },
          { playerId: answerer.playerId, side: 1 },
        ] as const;
        const pickers = [
          { side: 0, team: teams[0] },
          { side: 1, team: teams[1] },
        ] as const;
        await fights.open({
          fightId,
          setup,
          seats,
          minds: [],
          pickers,
          duel: true,
          ended: (end) => this.finishFight(end),
          seatLost: (lost) => this.fightSeatLost(fightId, lost),
          watcherLeft: (playerId) => this.watcherLeft(fightId, playerId),
        });
      } catch (error) {
        log.warn('could not start a duel', { roomId: this.roomId, playerId: asker.playerId, to: answerer.playerId, fight: fightId, ...errorOf(error) });
        for (const [sessionId, seat] of players) {
          if (seat.fight?.id !== fightId) continue;
          seat.fight = null;
          this.showFighting(sessionId, false);
        }
        this.tellAnswered(ask, false, 'gone');
        return null;
      }
      this.tellAnswered(ask, true, 'accepted');
      log.info('duel planned', { roomId: this.roomId, playerId: asker.playerId, to: answerer.playerId, fight: fightId, even: ask.even, turtles: [asker.settings.turtle, answerer.settings.turtle] });
      await Promise.all(players.map(([sessionId, seat]) => this.sendFightJoin(sessionId, seat)));
      return fightId;
    }

    /** Why the player may not watch the duel of the player at `who` now, or null. */
    private watchRefusal(sessionId: string, seat: Seat, who: string): RefusalReason | null {
      const duellist = this.seats.get(who);
      if (!duellist || who === sessionId || duellist.replaced) return 'invalid';
      // Before any busy check, so a watch tells nothing of whether a courier on another island duels.
      if (duellist.map !== seat.map) return 'tooFar';
      const busy = this.duelBusy(seat);
      if (busy !== null) return busy;
      const fight = duellist.fight;
      if (!fight?.duel || this.asking(sessionId)) return 'notNow';
      return [...this.seats.values()].filter((each) => each.watching === fight.id).length >= DUEL_WATCHERS ? 'full' : null;
    }

    /**
     * `duel.watch`: a watcher seat in the duel the player at `who` fights, sent in `arena.join`. The
     * watcher stands still where they are and shows `watching` until they stop, walk or the duel ends.
     */
    private duelWatch(client: Client, who: string) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const refusal = this.watchRefusal(client.sessionId, seat, who);
      const fightId = this.seats.get(who)?.fight?.id;
      if (refusal !== null || fightId === undefined) {
        this.refuse(client, CLIENT_MESSAGES.duelWatch, refusal ?? 'invalid');
        return;
      }
      this.endSkill(client.sessionId, seat, 'battle');
      seat.walker = withIntent(seat.walker, IDLE);
      seat.watching = fightId;
      const player = this.state.players.get(client.sessionId);
      if (player) player.watching = true;
      void this.sendWatchJoin(client.sessionId, seat, fightId);
    }

    /** Sends `arena.join` with a watcher seat in the duel's room; when none can be had, the watching ends, refused `notNow`. It never rejects. */
    private async sendWatchJoin(sessionId: string, seat: Seat, fightId: string) {
      let reservation: ArenaJoinMessage['reservation'] | null = null;
      try {
        reservation = await fights.reserve(fightId, seat.playerId, true);
      } catch (error) {
        log.warn('could not reserve a watcher seat', { roomId: this.roomId, playerId: seat.playerId, fight: fightId, ...errorOf(error) });
      }
      if (seat.watching !== fightId) return;
      const client = this.clients.get(sessionId);
      if (!reservation) {
        this.stopWatching(sessionId, seat, 'gone');
        if (client) this.refuse(client, CLIENT_MESSAGES.duelWatch, 'notNow');
        return;
      }
      client?.send(SERVER_MESSAGES.arenaJoin, { fightId, reservation } satisfies ArenaJoinMessage);
      log.info('duel watched', { roomId: this.roomId, playerId: seat.playerId, fight: fightId });
    }

    /**
     * Ends a seat's watching, if it watches: it walked, left the world, was closed by the server,
     * left its seat in the duel's room (Stop watching is that one tap), or the duel ended. Unless
     * that seat is already gone, the duel's room sends it out too, so a page that ignores the world
     * cannot go on watching.
     */
    private stopWatching(sessionId: string, seat: Seat, why: 'walk' | 'left' | 'closed' | 'gone' | 'ended') {
      const fightId = seat.watching;
      if (fightId === null) return;
      seat.watching = null;
      if (why !== 'gone' && why !== 'ended') fights.unwatch(fightId, seat.playerId);
      const player = this.state.players.get(sessionId);
      if (player) player.watching = false;
      log.info('duel watching ended', { roomId: this.roomId, playerId: seat.playerId, fight: fightId, why });
    }

    /** A watcher's seat in the duel's room is gone: they watch no more. */
    private watcherLeft(fightId: string, playerId: number) {
      const found = [...this.seats].find(([, seat]) => seat.watching === fightId && seat.playerId === playerId);
      if (found) this.stopWatching(found[0], found[1], 'gone');
    }

    /** The duel a seat watched is over: `arena.result` with its outcome and rounds, as side 0 saw them, and nothing won. */
    private watchedToEnd(sessionId: string, seat: Seat, { fightId, fight }: FightEnd) {
      this.stopWatching(sessionId, seat, 'ended');
      this.clients.get(sessionId)?.send(SERVER_MESSAGES.arenaResult, {
        fightId,
        outcome: fight?.outcome ?? null,
        rewards: [],
        befriended: null,
        learned: [],
        rounds: fight?.mode === 'rounds' ? fight.rounds : [],
        woke: null,
      } satisfies ArenaResultMessage);
    }

    /** Why a seat could not trade now: busy as for a duel (an open trade too), or its save cannot be written; null when free. */
    private tradeBusy(seat: Seat): RefusalReason | null {
      return this.duelBusy(seat) ?? (seat.canSave ? null : 'notNow');
    }

    /** Whether a seat is free and has a creature, as a trade needs. */
    private canOpenTrade(seat: Seat): boolean {
      return this.tradeBusy(seat) === null && canTrade(seat.progress);
    }

    /** Whether any of these sessions made or waits to answer a duel or trade ask. */
    private asking(...sessionIds: readonly string[]): boolean {
      return sessionIds.some((sessionId) => this.duels.of(sessionId) !== undefined || this.tradeAsks.of(sessionId) !== undefined);
    }

    /** Why the player at `sessionId` may not ask the one at `to` to trade now, or null. */
    private tradeAskRefusal(sessionId: string, seat: Seat, to: string, other: Seat | undefined): RefusalReason | null {
      if (!other || to === sessionId || other.replaced) return 'invalid';
      // Before any busy check, so an ask tells nothing of what a courier on another island is doing.
      if (other.map !== seat.map) return 'tooFar';
      const busy = this.tradeBusy(seat);
      if (busy !== null) return busy;
      if (this.asking(sessionId, to) || !canTrade(seat.progress) || !this.canOpenTrade(other) || this.tradeAsks.paused(seat.playerId, other.playerId, now())) return 'notNow';
      return inTradeReach(placed(seat), placed(other)) ? null : 'tooFar';
    }

    /** `trade.ask`: asks the player at `to`, who gets `trade.asked`. */
    private tradeAsk(client: Client, to: string) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const other = this.seats.get(to);
      const refusal = this.tradeAskRefusal(client.sessionId, seat, to, other);
      if (refusal !== null || !other) {
        this.refuse(client, CLIENT_MESSAGES.tradeAsk, refusal ?? 'invalid');
        return;
      }
      this.tradeAsks.open({ from: client.sessionId, to, fromPlayer: seat.playerId, toPlayer: other.playerId, at: now() });
      this.clients.get(to)?.send(SERVER_MESSAGES.tradeAsked, { from: client.sessionId } satisfies TradeAskedMessage);
      log.info('trade asked', { roomId: this.roomId, playerId: seat.playerId, to: other.playerId });
    }

    /** `trade.answer`: no declines the ask waiting for this player; yes opens the trade when both can still have it. */
    private tradeAnswer(client: Client, yes: boolean) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const ask = this.tradeAsks.waitingFor(client.sessionId);
      if (!ask) {
        this.refuse(client, CLIENT_MESSAGES.tradeAnswer, 'notNow');
        return;
      }
      if (!yes) {
        this.closeTradeAsk(ask, 'declined');
        return;
      }
      const asker = this.seats.get(ask.from);
      const askerFree = asker !== undefined && this.canOpenTrade(asker);
      if (!asker || !askerFree || !this.canOpenTrade(seat) || !inTradeReach(placed(asker), placed(seat))) {
        this.refuse(client, CLIENT_MESSAGES.tradeAnswer, 'notNow');
        this.closeTradeAsk(ask, askerFree ? 'gone' : 'cancelled');
        return;
      }
      this.tradeAsks.close(ask, 'accepted', now());
      this.tellTradeAnswered(ask, true, 'accepted');
      this.tradeCount += 1;
      const trade = openTrade(this.tradeCount, ask, now());
      for (const [sessionId, each] of [
        [ask.from, asker],
        [ask.to, seat],
      ] as const) {
        each.trade = trade;
        const player = this.state.players.get(sessionId);
        if (player) player.trading = true;
      }
      log.info('trade opened', { roomId: this.roomId, trade: trade.id, playerId: ask.fromPlayer, to: ask.toPlayer });
      this.sendTradeState(trade);
    }

    /** `trade.cancel`: takes back this player's ask, which pauses the pair like a no, or ends their open trade with nothing swapped. */
    private tradeCancel(client: Client) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const ask = this.tradeAsks.madeBy(client.sessionId);
      if (ask) this.closeTradeAsk(ask, 'cancelled');
      else if (seat.trade) this.endTrade(seat.trade, 'cancelled');
      else this.refuse(client, CLIENT_MESSAGES.tradeCancel, 'notNow');
    }

    /** Ends a trade ask that opened no trade and tells both players. */
    private closeTradeAsk(ask: TradeAsk, end: Exclude<AskEnd, 'accepted'>) {
      this.tradeAsks.close(ask, end, now());
      this.tellTradeAnswered(ask, false, end);
    }

    private tellTradeAnswered(ask: TradeAsk, yes: boolean, end: AskEnd) {
      for (const sessionId of [ask.from, ask.to]) this.clients.get(sessionId)?.send(SERVER_MESSAGES.tradeAnswered, { yes } satisfies TradeAnsweredMessage);
      log.info('trade answered', { roomId: this.roomId, playerId: ask.fromPlayer, to: ask.toPlayer, end });
    }

    /** The open trade of a sender within its rate limit, with their side in it; without one, or at another `step` when one is given, refused `notNow`. */
    private requestingTrader(client: Client, request: string, step?: TradeStep): { seat: Seat; trade: OpenTrade; side: TradeSide } | undefined {
      const seat = this.requestingSeat(client);
      if (!seat) return undefined;
      const { trade } = seat;
      if (!trade || (step !== undefined && trade.step !== step)) {
        this.refuse(client, request, 'notNow');
        return undefined;
      }
      return { seat, trade, side: sideOf(trade, client.sessionId) };
    }

    /** `trade.offer`: replaces the sender's tray; both ready marks clear and the trade goes back to picking. */
    private tradeOffer(client: Client, slots: readonly TradeSlot[]) {
      const found = this.requestingTrader(client, CLIENT_MESSAGES.tradeOffer);
      if (!found) return;
      const { seat, trade, side } = found;
      if (!validOffer(seat.progress, slots, story)) {
        this.refuse(client, CLIENT_MESSAGES.tradeOffer, 'invalid');
        return;
      }
      trade.offers[side] = slots;
      backToPick(trade, now());
      this.sendTradeState(trade);
    }

    /**
     * `trade.ready`: marks the sender's tray ready, refused while the trays as they are would be
     * refused; once both are, the trade moves on to `confirm`. Not ready takes the mark off, and on
     * the "swap?" screen goes back to picking.
     */
    private tradeReady(client: Client, ready: boolean) {
      const found = this.requestingTrader(client, CLIENT_MESSAGES.tradeReady);
      if (!found) return;
      const { trade, side } = found;
      const at = now();
      if (!ready) {
        if (trade.step === 'confirm') backToPick(trade, at);
        trade.ready[side] = false;
        trade.changedAt = at;
      } else if (trade.step === 'pick') {
        // A move offer that came mid-trade names a team place, so the trays wait until it is answered.
        if (this.offerWaiting(trade)) {
          this.refuse(client, CLIENT_MESSAGES.tradeReady, 'notNow');
          return;
        }
        const refusal = this.tradeRefusalNow(trade);
        if (refusal) {
          this.refuse(client, CLIENT_MESSAGES.tradeReady, readyRefusal(refusal, side));
          return;
        }
        trade.ready[side] = true;
        trade.changedAt = at;
        if (trade.ready[0] && trade.ready[1]) trade.step = 'confirm';
      }
      this.sendTradeState(trade);
    }

    /** `trade.confirm`: the sender's yes on the "swap?" screen; once both have said it, the swap. A second yes changes nothing. */
    private tradeConfirm(client: Client) {
      const found = this.requestingTrader(client, CLIENT_MESSAGES.tradeConfirm, 'confirm');
      if (!found) return;
      const { trade, side } = found;
      if (trade.confirmed[side]) return;
      trade.confirmed[side] = true;
      trade.changedAt = now();
      if (trade.confirmed[otherSide(side)]) this.swap(trade);
      else this.sendTradeState(trade);
    }

    /** Whether either trader has a move offer waiting for an answer. */
    private offerWaiting(trade: OpenTrade): boolean {
      return this.tradeSeats(trade)?.some((seat) => seat.offer !== null) ?? false;
    }

    /** Both traders' seats, asker first, while the trade is still theirs. */
    private tradeSeats(trade: OpenTrade): readonly [Seat, Seat] | null {
      const a = this.seats.get(trade.sessions[0]);
      const b = this.seats.get(trade.sessions[1]);
      return a?.trade === trade && b?.trade === trade ? [a, b] : null;
    }

    private traders([a, b]: readonly [Seat, Seat]): readonly [Trader, Trader] {
      return [
        { progress: a.progress, name: a.name },
        { progress: b.progress, name: b.name },
      ];
    }

    /** Why the trays as they are would be refused against both players' progress now; null when they would swap. */
    private tradeRefusalNow(trade: OpenTrade): TradeRefusal | null {
      const seats = this.tradeSeats(trade);
      return seats ? tradeRefusal(trade, this.traders(seats), story, now()) : { reason: 'invalid', side: null };
    }

    /** Sends `trade.state` to both traders. */
    private sendTradeState(trade: OpenTrade) {
      const seats = this.tradeSeats(trade);
      if (!seats) return;
      const parties = this.traders(seats);
      const refusal = tradeRefusal(trade, parties, story, now());
      trade.sessions.forEach((sessionId, side) => this.clients.get(sessionId)?.send(SERVER_MESSAGES.tradeState, tradeState(trade, side === 0 ? 0 : 1, parties, refusal)));
    }

    /**
     * Both confirmed: checks both trays against both players' progress again and swaps everything at
     * once (core `applyTrade`), or goes back to picking when that is refused now. Both saves and the
     * trade's row are written in one transaction, and only once it has committed do the seats take
     * their new progress, so a failed write changes nothing in memory or on disk.
     */
    private swap(trade: OpenTrade) {
      const seats = this.tradeSeats(trade);
      if (!seats) return;
      const [a, b] = seats;
      // Half a trade must never be saved: a save that cannot be written, or a profile deleted from admin.ts meanwhile, fails it.
      if (!a.canSave || !b.canSave || !profiles.get(a.playerId) || !profiles.get(b.playerId)) {
        this.endTrade(trade, 'failed');
        return;
      }
      const [traderA, traderB] = this.traders(seats);
      const swapped = applyTrade(traderA, traderB, trade.offers[0], trade.offers[1], story);
      if (!swapped.ok || this.offerWaiting(trade)) {
        log.info('trade refused at the swap', { roomId: this.roomId, trade: trade.id, reason: swapped.ok ? 'offerWaiting' : swapped.refusal.reason, side: swapped.ok ? null : swapped.refusal.side });
        backToPick(trade, now());
        this.sendTradeState(trade);
        return;
      }
      const at = now();
      try {
        trades.commit({ at, players: trade.players, gave: swapped.gave }, [this.saveFileOf(a, swapped.a), this.saveFileOf(b, swapped.b)]);
      } catch (error) {
        log.warn('trade not saved', { roomId: this.roomId, trade: trade.id, playerId: a.playerId, to: b.playerId, ...errorOf(error) });
        this.endTrade(trade, 'failed');
        return;
      }
      this.closeTrade(trade);
      const after = [swapped.a, swapped.b] as const;
      // Both seats take what was saved before anything is sent or the story runs, so a throw in either
      // cannot leave one seat holding its old progress for a later save to write back.
      const befriended = seats.map((seat, side) => newlyBefriended(seat.progress, swapped.gave[otherSide(side === 0 ? 0 : 1)]));
      seats.forEach((seat, side) => {
        seat.progress = after[side === 0 ? 0 : 1];
        // The transaction saved the seat as it stands, position and settings too.
        seat.dirty = false;
        seat.savedAt = at;
      });
      seats.forEach((seat, index) => {
        const side: TradeSide = index === 0 ? 0 : 1;
        const sessionId = trade.sessions[side];
        const client = this.clients.get(sessionId);
        client?.send(SERVER_MESSAGES.tradeDone, { gave: swapped.gave[side], got: swapped.gave[otherSide(side)] } satisfies TradeDoneMessage);
        if (!this.applyStory(sessionId, seat, countEvents(seat.progress, befriended[index] ?? [], story))) client?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
        // The places in storage moved, and the page shows storage only at a shrine.
        const shrine = shrineAt(seat.map, seat.walker);
        if (shrine !== null) client?.send(SERVER_MESSAGES.storage, { shrine, storage: seat.progress.storage } satisfies StorageMessage);
      });
      log.info('trade swapped', { roomId: this.roomId, trade: trade.id, playerId: a.playerId, to: b.playerId, slots: [swapped.gave[0].length, swapped.gave[1].length] });
    }

    /** Ends a seat's open trade, if it has one, with nothing swapped. */
    private endTradeOf(seat: Seat, reason: TradeEndReason) {
      if (seat.trade) this.endTrade(seat.trade, reason);
    }

    /** Ends an open trade with nothing swapped and tells both traders why. */
    private endTrade(trade: OpenTrade, reason: TradeEndReason) {
      this.closeTrade(trade);
      for (const sessionId of trade.sessions) this.clients.get(sessionId)?.send(SERVER_MESSAGES.tradeEnded, { reason } satisfies TradeEndedMessage);
      log.info('trade ended', { roomId: this.roomId, trade: trade.id, playerId: trade.players[0], to: trade.players[1], reason });
    }

    /** Takes an open trade off both traders' seats and couriers. */
    private closeTrade(trade: OpenTrade) {
      for (const sessionId of trade.sessions) {
        const seat = this.seats.get(sessionId);
        if (seat?.trade === trade) seat.trade = null;
        const player = this.state.players.get(sessionId);
        if (player) player.trading = false;
      }
    }

    /**
     * Each tick: a trade ask left unanswered for `TRADE_ANSWER_MS` declines by itself, and one whose
     * players can no longer trade ends. An open trade ends when a trader is away or gone, out of
     * reach, or nothing changed for `TRADE_IDLE_MS`.
     */
    private checkTrades(at: number) {
      for (const ask of this.tradeAsks.expired(at)) this.closeTradeAsk(ask, 'timedOut');
      for (const ask of this.tradeAsks.all()) {
        const from = this.seats.get(ask.from);
        const to = this.seats.get(ask.to);
        // As for duel asks: the asker's own doing counts as taking the ask back.
        if (!from || this.tradeBusy(from) !== null) this.closeTradeAsk(ask, 'cancelled');
        else if (!to || this.tradeBusy(to) !== null) this.closeTradeAsk(ask, 'gone');
      }
      const open = new Set([...this.seats.values()].flatMap((seat) => (seat.trade ? [seat.trade] : [])));
      for (const trade of open) {
        const why = this.tradeEnd(trade, at);
        if (why !== null) this.endTrade(trade, why);
      }
    }

    /** Why an open trade must end now, or null. A battle or talk is refused while trading; should one start anyway, the trade ends. */
    private tradeEnd(trade: OpenTrade, at: number): TradeEndReason | null {
      const seats = this.tradeSeats(trade);
      if (!seats || seats.some((seat) => seat.reconnection || seat.closing || seat.replaced)) return 'left';
      if (seats.some(fighting)) return 'battle';
      if (seats.some((seat) => seat.talk)) return 'talk';
      if (!inTradeReach(placed(seats[0]), placed(seats[1]))) return 'tooFar';
      return at - trade.changedAt >= TRADE_IDLE_MS ? 'idle' : null;
    }

    /** `say`: shows the emote or phrase `id` over the player's courier for everyone, at most once every `BUBBLE_GAP_MS`. */
    private say(client: Client, id: string) {
      const seat = this.seats.get(client.sessionId);
      if (!seat || seat.replaced || seat.closing || !this.bubbleLimit.take(client.sessionId, now())) return;
      if (fighting(seat)) this.refuse(client, CLIENT_MESSAGES.say, 'inBattle');
      else if (!isBubbleId(world.together, id)) this.refuse(client, CLIENT_MESSAGES.say, 'invalid');
      else this.showBubble(client.sessionId, seat, id);
    }

    /** Shows the bubble `id` over the seat's courier for `BUBBLE_MS`, replacing any before, or takes it off with null. */
    private showBubble(sessionId: string, seat: Seat, id: string | null) {
      seat.bubbleUntil = id === null ? null : now() + BUBBLE_MS;
      const player = this.state.players.get(sessionId);
      if (!player) return;
      player.bubble = id ?? '';
      if (id !== null) player.bubbleCount = (player.bubbleCount + 1) % 65_536;
    }
    private talkStart(client: Client, npc: string) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      // A gather or cook under way, an open trade or a glide keeps the player busy as a talk does.
      const talking = seat.talk !== null || seat.skills.attempt !== null || seat.trade !== null || seat.glide !== null;
      const refusal = talkStartRefusal(npc, seat.walker, { battle: fighting(seat), talking }, seat.map, story);
      if (refusal) {
        this.refuse(client, CLIENT_MESSAGES.talkStart, refusal);
        return;
      }
      const opened = openTalk(npc, seat.progress, story);
      if (opened.kind !== 'stays') {
        if (opened.kind === 'failed') log.warn('talk effect failed', { roomId: this.roomId, playerId: seat.playerId, npc, node: null });
        this.refuse(client, CLIENT_MESSAGES.talkStart, 'invalid');
        return;
      }
      // The step under way still ends, on the tile the player was checked from.
      seat.walker = withIntent(seat.walker, IDLE);
      this.talkCount += 1;
      seat.talk = { id: this.talkCount, conversation: opened.conversation, lastInputAt: now() };
      const player = this.state.players.get(client.sessionId);
      if (player) player.talking = true;
      log.info('talk started', { roomId: this.roomId, playerId: seat.playerId, conversation: seat.talk.id, npc, node: opened.conversation.node });
      this.applyStory(client.sessionId, seat, opened.step, this.deliveries(seat, opened.step));
      this.sendTalkNode(client.sessionId, seat);
    }

    private talkNext(client: Client, conversation: number, choice: number | null) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const { talk } = seat;
      if (!talk || talk.id !== conversation) {
        this.refuse(client, CLIENT_MESSAGES.talkNext, talk ? 'invalid' : 'notTalking');
        return;
      }
      talk.lastInputAt = now();
      const next = continueTalk(talk.conversation, choice, seat.progress, story);
      if (next.kind === 'fight') {
        void this.startTrainerFight(client.sessionId, seat, talk.conversation, next.trainer);
        return;
      }
      if (next.kind === 'callStorm') {
        this.ringBell(client, seat, talk);
        return;
      }
      if (next.kind === 'refused' || next.kind === 'failed') {
        this.refuse(client, CLIENT_MESSAGES.talkNext, 'invalid');
        if (next.kind === 'failed') {
          log.warn('talk effect failed', { roomId: this.roomId, playerId: seat.playerId, npc: talk.conversation.npc, node: talk.conversation.node, choice });
          this.endTalk(client.sessionId, seat, 'failed');
        }
        return;
      }
      this.applyStory(client.sessionId, seat, next.step, this.deliveries(seat, next.step));
      if (next.kind === 'ended') {
        this.endTalk(client.sessionId, seat, 'done');
        return;
      }
      talk.conversation = next.conversation;
      this.sendTalkNode(client.sessionId, seat);
    }

    private talkEnd(client: Client, conversation: number) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      if (!seat.talk || seat.talk.id !== conversation) this.refuse(client, CLIENT_MESSAGES.talkEnd, seat.talk ? 'invalid' : 'notTalking');
      else this.endTalk(client.sessionId, seat, 'player');
    }

    /** Sends the node the player's talk is at, if they are talking. */
    private sendTalkNode(sessionId: string, seat: Seat) {
      const { talk } = seat;
      if (!talk) return;
      const node = talkNodeMessage(talk.id, talk.conversation, seat.progress, story);
      if (node) this.clients.get(sessionId)?.send(SERVER_MESSAGES.talkNode, node);
      else this.endTalk(sessionId, seat, 'failed');
    }

    /** Ends a seat's talk, if it has one. Nothing is undone: each node's effects were saved as it was entered. */
    private endTalk(sessionId: string, seat: Seat, why: 'done' | 'player' | 'failed' | 'idle' | 'starter' | 'battle' | 'left' | 'replaced' | 'shutdown') {
      const { talk } = seat;
      if (!talk) return;
      seat.talk = null;
      const player = this.state.players.get(sessionId);
      if (player) player.talking = false;
      this.clients.get(sessionId)?.send(SERVER_MESSAGES.talkEnded, { conversation: talk.id } satisfies TalkEnded);
      log.info('talk ended', { roomId: this.roomId, playerId: seat.playerId, conversation: talk.id, npc: talk.conversation.npc, why });
    }

    /**
     * Applies what a talk step, a world event or a skill did to the story, saved at once, and sends it:
     * `extras.first`, `quest.changed` for each quest, then the next move offer that experience brought
     * and `progress`, then `extras.beforeStory`, `story` and `extras.last`. Returns false, sending
     * nothing, when nothing changed and there are no extras.
     */
    private applyStory(sessionId: string, seat: Seat, result: StoryResult, extras: StoryExtras = NO_EXTRAS): boolean {
      const unchanged = result.progress === seat.progress;
      if (unchanged && extras.first.length === 0 && extras.beforeStory.length === 0 && extras.last.length === 0) return false;
      const client = this.clients.get(sessionId);
      sendAll(client, extras.first);
      const change = storyChange(seat.progress, result, world.battle);
      seat.progress = change.progress;
      seat.offers.push(...change.offers);
      if (!unchanged) this.changed(seat);
      for (const quest of change.changes) {
        client?.send(SERVER_MESSAGES.questChanged, quest satisfies QuestChanged);
        log.info('quest changed', { roomId: this.roomId, playerId: seat.playerId, quest: quest.quest, change: quest.change, step: quest.step });
      }
      // An offer already waiting is answered first; the new ones follow it.
      if (seat.offer) client?.send(SERVER_MESSAGES.progress, progressMessage(seat.progress, world.battle));
      else this.offerNext(sessionId, seat);
      sendAll(client, extras.beforeStory);
      if (change.storyChanged) client?.send(SERVER_MESSAGES.story, seat.progress.story satisfies StoryMessage);
      sendAll(client, extras.last);
      return true;
    }

    /** Every seat as storms see it, in profile id order. A seat being taken over or closed is left out. */
    private stormSeats(): StormSeat[] {
      const seats: StormSeat[] = [];
      for (const seat of this.seats.values()) if (!seat.replaced && !seat.closing) seats.push(this.stormSeat(seat));
      return seats.toSorted((a, b) => a.id - b.id);
    }

    private stormSeat(seat: Seat): StormSeat {
      const { x, y } = seat.walker;
      return { id: seat.playerId, x, y, map: seat.map.id, flags: seat.progress.story.flags, connected: seat.reconnection === null, free: !fighting(seat) && seat.glide === null };
    }

    /** `storm.pop`: the player pops the wisp beside them; the state shows it on the next tick. */
    private stormPop(client: Client, wisp: number) {
      const seat = this.requestingSeat(client);
      if (!seat) return;
      const desk = this.greatDesk.live() ? this.greatDesk : this.stormDesk;
      const popped = desk.pop(this.stormSeat(seat), wisp, this.stormSeats());
      if (typeof popped === 'string') this.refuse(client, CLIENT_MESSAGES.stormPop, popped);
    }

    /**
     * The talk is at a storm bell and the player rang it: the great storm's desk answers (`started`,
     * `busy` or `resting`) and the talk goes on at that answer's node. Only a courier at a `helpStorm`
     * step of this character, or past the chapter, rings it; anyone else is refused and the talk stays.
     */
    private ringBell(client: Client, seat: Seat, talk: LiveTalk) {
      const { npc } = talk.conversation;
      if (!mayRingBell(seat.progress, npc, world.greatStorm, story)) {
        this.refuse(client, CLIENT_MESSAGES.talkNext, 'invalid');
        return;
      }
      const answer = this.greatDesk.call(now(), this.stormSeats());
      log.info('great storm called', { roomId: this.roomId, playerId: seat.playerId, npc, answer });
      const step = answerStormCall(talk.conversation, answer, seat.progress, story);
      if (!step?.conversation) {
        log.warn('talk effect failed', { roomId: this.roomId, playerId: seat.playerId, npc, node: talk.conversation.node, choice: null });
        this.endTalk(client.sessionId, seat, 'failed');
        return;
      }
      this.applyStory(client.sessionId, seat, step, this.deliveries(seat, step));
      talk.conversation = step.conversation;
      this.sendTalkNode(client.sessionId, seat);
    }

    /** Runs every STORM_REQUEST_CHECK_MS: starts a storm, or the great storm, admin.ts asked for. */
    checkStormRequests() {
      const asked = stormRequests.take(now());
      if (asked === null) return;
      const desk = asked.kind === 'great' ? this.greatDesk : this.stormDesk;
      const answer = desk.request(asked.island, now(), this.stormSeats());
      log.info('storm requested', { roomId: this.roomId, island: asked.island, kind: asked.kind, answer });
    }

    private tickStorm(at: number) {
      const seats = this.stormSeats();
      const great = this.greatDesk.tick(at, seats);
      if (great) this.stormEnded(great);
      const ended = this.stormDesk.tick(at, seats);
      if (ended) this.stormEnded(ended);
      if (this.stormRewardsOwed.size > 0) this.forEachSeat('stormRewards', (sessionId, seat) => this.giveStormReward(sessionId, seat));
    }

    /** Tells everyone how the storm ended, and owes each helper of a calmed one their reward. */
    private stormEnded({ storm, end }: StormEnded | GreatStormEnded) {
      const kind: StormKind = isGreatStorm(storm) ? 'great' : 'storm';
      for (const [sessionId, seat] of this.seats) {
        const message: StormEndedMessage = { kind, island: storm.island, end, helped: storm.helpers.includes(seat.playerId) };
        this.clients.get(sessionId)?.send(SERVER_MESSAGES.stormEnded, message);
      }
      if (end === 'calmed') for (const helper of storm.helpers) this.stormRewardsOwed.owe(helper, { kind, island: storm.island, at: now() });
      if (!isGreatStorm(storm)) {
        log.info('storm ended', { roomId: this.roomId, island: storm.island, end, helpers: storm.helpers.length, calm: storm.calm, target: storm.target });
        return;
      }
      const seconds = Math.round((now() - (storm.endsAt - world.greatStorm.lastsSeconds * 1_000)) / 1_000);
      log.info('great storm ended', { roomId: this.roomId, island: storm.island, end, helpers: storm.helpers.length, beams: storm.beams, together: storm.together, calm: storm.calm, target: storm.target, seconds });
    }

    /**
     * Gives the seat the oldest storm reward it is owed once it is free: not in a fight or a trade,
     * whose ends would overwrite it, nor in a talk, a skill tiny game or a move offer, which its items
     * and level ups would land on top of. One a tick, so a move offer the last one's level up opened
     * holds the next. Each comes with the quest event `stormHelped` for its kind of storm.
     */
    private giveStormReward(sessionId: string, seat: Seat) {
      if (this.stormRewardsOwed.peek(seat.playerId) === undefined || seat.replaced || seat.closing || fighting(seat) || seat.trade || seat.talk || seat.offer || seat.skills.attempt) return;
      const owed = this.stormRewardsOwed.shift(seat.playerId);
      if (owed === undefined || (profiles.get(seat.playerId)?.createdAt ?? Infinity) > owed.at) return;
      const { kind, island } = owed;
      const { progress: rewarded, reward } = kind === 'great' ? greatStormReward(seat.progress, world.greatStorm, story) : stormReward(seat.progress, world.storms, story);
      const message: StormRewardMessage = { ...reward, kind, island };
      this.applyStory(sessionId, seat, questEvent(rewarded, { kind: 'stormHelped', storm: kind }, story), { ...NO_EXTRAS, last: [{ type: SERVER_MESSAGES.stormReward, message }] });
      log.info('storm reward given', { roomId: this.roomId, playerId: seat.playerId, kind, island, items: reward.items.length, creatures: reward.creatures.length });
    }

    /** The messages a talk step's finished jobs send around its story change. */
    private deliveries(seat: Seat, step: TalkStep): StoryExtras {
      return deliveredJobs(step, seat.progress, { now: now(), rests: seat.skills.rests }, story);
    }

    /** What the skill and board rules may read and do for one seat: see `SkillRoom`. */
    private skillRoom(sessionId: string, seat: Seat): SkillRoom {
      return {
        playerId: seat.playerId,
        skills: seat.skills,
        get progress() {
          return seat.progress;
        },
        get walker() {
          return seat.walker;
        },
        get busy() {
          if (fighting(seat)) return 'inBattle';
          return seat.talk || seat.offer || seat.skills.attempt || seat.trade || seat.glide ? 'notNow' : null;
        },
        get now() {
          return now();
        },
        get map() {
          return seat.map;
        },
        content: story,
        rng: () => (this.attemptRng ??= createRng(seed())),
        nextAttempt: () => (this.attemptCount += 1),
        log,
        send: (type, message) => this.clients.get(sessionId)?.send(type, message),
        refuse: (request, reason) => {
          const client = this.clients.get(sessionId);
          if (client) this.refuse(client, request, reason);
        },
        stand: (facing) => {
          seat.walker = { ...withIntent(seat.walker, IDLE), facing };
          seat.dirty = true;
        },
        showSkill: (skill) => {
          const player = this.state.players.get(sessionId);
          if (player) player.skill = skill;
        },
        apply: (result, extras) => this.applyStory(sessionId, seat, result, extras),
      };
    }

    /** A gather, cook or board request from a client within its rate limit. */
    private skillRequest(client: Client, request: (room: SkillRoom) => void) {
      const seat = this.requestingSeat(client);
      if (seat) request(this.skillRoom(client.sessionId, seat));
    }

    /** Ends a seat's gather or cook, if it has one, unjudged. */
    private endSkill(sessionId: string, seat: Seat, why: AttemptEnd) {
      endAttempt(this.skillRoom(sessionId, seat), why);
    }

    /** After `progress` and `story` on joining and each reconnection: `skills`, then `jobs`. */
    private sendSkills(sessionId: string, seat: Seat) {
      const room = this.skillRoom(sessionId, seat);
      skillsJoined(room);
      jobsJoined(room);
    }

    private show(sessionId: string, { walker }: Seat) {
      const player = this.state.players.get(sessionId);
      if (!player) return;
      player.x = walker.x;
      player.y = walker.y;
      player.facing = walker.facing;
      player.moving = walker.moving;
    }

    /**
     * Runs every SAVE_EVERY_MS. scripts/admin.sh resets PINs and deletes profiles from its own process,
     * which no signedOut event reaches, so each seat's session is looked up again here: a seat without
     * one is closed (and saved as it leaves), the others are saved.
     */
    checkSeats() {
      this.forEachSeat('checkSeats', (sessionId, seat) => {
        if (seat.replaced || seat.closing) return;
        if (profiles.hasSession(seat.playerId)) this.save(seat);
        else this.close(sessionId, seat, CLOSE_CODES.signedOut);
      });
    }

    /**
     * Runs every BATTLE_CHECK_MS: a battle whose player has sent nothing for BATTLE_IDLE_MS ends as a
     * run, a move offer left unanswered for OFFER_IDLE_MS is skipped, and a talk with no request for
     * TALK_IDLE_MS ends.
     */
    checkBattles() {
      const at = now();
      this.forEachSeat(
        'checkBattles',
        (sessionId, seat) => {
          if (seat.replaced) return;
          if (seat.battle && at - seat.battle.lastInputAt >= BATTLE_IDLE_MS) this.endBattle(sessionId, seat, 'idle');
          if (seat.offer && at - seat.offer.sentAt >= OFFER_IDLE_MS) this.settleOffer(sessionId, seat, seat.progress, 'timedOut');
          if (seat.talk && at - seat.talk.lastInputAt >= TALK_IDLE_MS) this.endTalk(sessionId, seat, 'idle');
        },
        true,
      );
    }

    /** The creatures or treats changed: saved at once, so a crash never loses a battle's outcome. */
    private changed(seat: Seat) {
      seat.dirty = true;
      if (!seat.replaced) this.save(seat);
    }

    /** The save of a seat as it stands, with `held` as its creatures, items and story. */
    private saveFileOf(seat: Seat, held: Progress = seat.progress): SaveFile {
      const { x, y, facing } = seat.walker;
      return createSave({ name: seat.name, language: seat.language, createdAt: seat.createdAt, position: { map: seat.map.id, x, y, facing }, settings: seat.settings, ...held });
    }

    private save(seat: Seat) {
      if (!seat.canSave || !seat.dirty) return;
      // Deleted from another process: there is no profile left to save for.
      if (!profiles.get(seat.playerId)) return;
      try {
        progress.save(seat.playerId, this.saveFileOf(seat));
        seat.dirty = false;
        seat.savedAt = now();
      } catch (error) {
        log.warn('could not save a player', { playerId: seat.playerId, error: error instanceof Error ? error.message : String(error) });
      }
    }
  };
}

export type WorldRoom = InstanceType<ReturnType<typeof worldRoom>>;

/** An error's name and message for the log: content ids at most, never a payload. */
function errorOf(error: unknown): { error: string; message: string } {
  return error instanceof Error ? { error: error.name, message: error.message } : { error: typeof error, message: '' };
}

/** Sends each message, in order, to a client that may have gone. */
function sendAll(client: Client | undefined, messages: readonly Outgoing[]) {
  for (const { type, message } of messages) client?.send(type, message);
}

/** The quest events a trade counts for the player who got `got`: each species they had not befriended before. */
function newlyBefriended(before: Progress, got: readonly TradeSlotView[]): QuestEvent[] {
  const species = new Set(got.flatMap((slot) => ('creature' in slot && !before.befriended.includes(slot.creature.species) ? [slot.creature.species] : [])));
  return [...species].map((each) => ({ kind: 'befriended', species: each }));
}
