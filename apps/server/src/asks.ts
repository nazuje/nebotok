/**
 * Asks between two players in a world room that wait for an answer, and the pause after a no or a
 * take-back: duel asks (duels.ts) and trade asks (trades.ts). Asks live only in memory: an ask is
 * over when either player leaves, and a restart forgets them all.
 */

/** `from` asked `to`, both by session id, at `at`; the players' profile ids key the pair's pause. */
export type Ask = {
  readonly from: string;
  readonly to: string;
  readonly fromPlayer: number;
  readonly toPlayer: number;
  readonly at: number;
};

/** How an ask ended: a yes, a no, no answer in time, taken back, or one of the two could no longer say yes. */
export type AskEnd = 'accepted' | 'declined' | 'timedOut' | 'cancelled' | 'gone';

const pairOf = (a: number, b: number): string => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** A desk of asks of one kind: each declines by itself after `answerMs`, and a no or take-back pauses the pair for `pauseMs`. */
export function createAskDesk<T extends Ask>({ answerMs, pauseMs }: { readonly answerMs: number; readonly pauseMs: number }) {
  const asks = new Set<T>();
  /** When each pair's last ask ended without a yes (a no, no answer or taken back), while its pause lasts. */
  const pausedSince = new Map<string, number>();

  return {
    open(ask: T) {
      asks.add(ask);
    },
    /** The ask the player with this session made or waits to answer, if any. */
    of: (sessionId: string): T | undefined => [...asks].find((ask) => ask.from === sessionId || ask.to === sessionId),
    /** The ask waiting for this session's answer, if any. */
    waitingFor: (sessionId: string): T | undefined => [...asks].find((ask) => ask.to === sessionId),
    /** The ask this session made, if any. */
    madeBy: (sessionId: string): T | undefined => [...asks].find((ask) => ask.from === sessionId),
    /**
     * Ends an ask. A no, no answer or taking it back starts the pair's pause; the take-back too, so
     * asking and taking back cannot pop the answer card up again and again.
     */
    close(ask: T, end: AskEnd, at: number) {
      asks.delete(ask);
      if (end === 'declined' || end === 'timedOut' || end === 'cancelled') pausedSince.set(pairOf(ask.fromPlayer, ask.toPlayer), at);
    },
    /** Whether two players still wait after an ask between them ended without a yes. */
    paused(a: number, b: number, at: number): boolean {
      for (const [pair, when] of pausedSince) if (at - when >= pauseMs) pausedSince.delete(pair);
      return pausedSince.has(pairOf(a, b));
    },
    /** The asks left without an answer for `answerMs` at `at`. */
    expired: (at: number): T[] => [...asks].filter((ask) => at - ask.at >= answerMs),
    all: (): T[] => [...asks],
  };
}
