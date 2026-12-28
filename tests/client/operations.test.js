import { it, expect } from 'vitest';
import { applyCardOp, applyVote } from '../../src/DeltaBoard.Server/wwwroot/js/operations.js';
import { createEmptyState } from '../../src/DeltaBoard.Server/wwwroot/js/types.js';

it('does not count buffered card or vote replays as new activity', () => {
    const state = createEmptyState();
    const card = { cardId: 'a', column: 'well', authorId: 'owner', text: 'Test', rev: 1 };
    const vote = { cardId: 'a', voterId: 'peer', rev: 1 };

    expect(applyCardOp(state, card)).toBe(true);
    expect(applyVote(state, vote)).toBe(true);
    expect(applyCardOp(state, card)).toBe(false);
    expect(applyVote(state, { ...vote, rev: 2, isDeleted: true })).toBe(true);
    expect(applyVote(state, vote)).toBe(false);
    expect(state.votes[0].isDeleted).toBe(true);
});
