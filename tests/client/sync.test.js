import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSyncManager } from '../../src/DeltaBoard.Server/wwwroot/js/sync.js';
import { generateMarkdown } from '../../src/DeltaBoard.Server/wwwroot/js/review.js';

const review = {
    version: 1,
    phase: 'reviewing',
    cards: [{ id: 'card-1', column: 'well', text: 'Reviewed', authorId: 'a', rev: 1, isDeleted: false }],
    votes: [{ id: 'card-1:b', cardId: 'card-1', voterId: 'b', rev: 1, isDeleted: false }]
};

const offline = {
    version: 1,
    phase: 'forming',
    cards: [
        { ...review.cards[0], rev: 2, isDeleted: true },
        { id: 'card-2', column: 'delta', text: 'Offline', authorId: 'a', rev: 1, isDeleted: false }
    ],
    votes: [{ ...review.votes[0], rev: 2, isDeleted: true }]
};

describe('sync manager', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('adopts a review immediately without replaying join-window edits or votes', () => {
        let state = { version: 1, phase: 'forming', cards: [], votes: [] };
        const onBroadcastState = vi.fn();
        const onBufferedOps = vi.fn();
        const sync = createSyncManager(() => state, {
            onStateReady: next => { state = next; },
            onBroadcastState,
            onBufferedOps
        });

        sync.startSync();
        sync.handleSyncState(offline);
        state.cards.push(offline.cards[1]);
        sync.handleOperation({ type: 'cardOp', phase: 'forming', cardId: 'card-2' });
        sync.handleOperation({ type: 'vote', phase: 'forming', cardId: 'card-1' });
        sync.handleSyncState(review);
        expect(state).toEqual(review);

        sync.handleSyncState(offline);
        vi.advanceTimersByTime(2000);
        expect(onBufferedOps).not.toHaveBeenCalled();
        expect(onBroadcastState).toHaveBeenCalledExactlyOnceWith(review);
        expect(generateMarkdown('board', state)).toBe(generateMarkdown('board', review));
    });

    it('keeps a persisted review on reconnect despite conflicting snapshots during and after sync', () => {
        const onStateReady = vi.fn();
        const onBroadcastState = vi.fn();
        const sync = createSyncManager(() => review, { onStateReady, onBroadcastState });

        sync.startSync();
        sync.handleSyncState(offline);
        vi.advanceTimersByTime(2000);
        sync.handleSyncState({ ...offline, phase: 'reviewing' });
        sync.handleSyncState(offline);

        expect(onStateReady).toHaveBeenCalledExactlyOnceWith(review);
        expect(onBroadcastState).toHaveBeenCalledExactlyOnceWith(review);
    });

    it('does not replace offline work with an incomplete review', () => {
        const onStateReady = vi.fn();
        const sync = createSyncManager(() => offline, { onStateReady, onBroadcastState: vi.fn() });

        sync.startSync();
        sync.handleSyncState({ phase: 'reviewing', cards: [] });
        vi.advanceTimersByTime(2000);

        expect(onStateReady).toHaveBeenCalledExactlyOnceWith(offline);
    });

    it('merges offline work while forming but replaces it when a review arrives after the window', () => {
        const onStateReady = vi.fn();
        const onBroadcastState = vi.fn();
        const sync = createSyncManager(() => offline, { onStateReady, onBroadcastState });

        sync.startSync();
        sync.handleSyncState({ ...review, phase: 'forming' });
        vi.advanceTimersByTime(2000);
        expect(onBroadcastState).toHaveBeenCalledExactlyOnceWith(offline);

        sync.handleSyncState(review);
        expect(onStateReady).toHaveBeenLastCalledWith(review);
    });

    it('broadcasts merged state after join window even when local tombstone wins', () => {
        const localState = {
            phase: 'forming',
            cards: [
                {
                    id: 'card-1',
                    column: 'well',
                    text: 'Hello',
                    authorId: 'client-a',
                    rev: 2,
                    isDeleted: true
                }
            ],
            votes: []
        };

        const remoteState = {
            phase: 'forming',
            cards: [
                {
                    id: 'card-1',
                    column: 'well',
                    text: 'Hello',
                    authorId: 'client-a',
                    rev: 1,
                    isDeleted: false
                }
            ],
            votes: []
        };

        const onStateReady = vi.fn();
        const onBroadcastState = vi.fn();

        const syncManager = createSyncManager(
            () => localState,
            {
                onStateReady,
                onBroadcastState
            }
        );

        syncManager.startSync();
        syncManager.handleSyncState(remoteState);

        vi.advanceTimersByTime(2000);

        expect(onStateReady).toHaveBeenCalledTimes(1);
        expect(onBroadcastState).toHaveBeenCalledTimes(1);

        const broadcastState = onBroadcastState.mock.calls[0][0];
        expect(broadcastState.cards).toEqual(localState.cards);
    });
});
