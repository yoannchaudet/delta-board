import { describe, expect, it } from 'vitest';
import { generateMarkdown, quorumNeeded } from '../../src/DeltaBoard.Server/wwwroot/js/review.js';

describe('review presentation', () => {
    it.each([
        [0, 0],
        [1, 1],
        [2, 2],
        [3, 2],
        [4, 3],
        [5, 3],
        [10, 6],
        [20, 12]
    ])('requires the correct quorum for %i participants', (participants, expected) => {
        expect(quorumNeeded(participants)).toBe(expected);
    });

    it('exports visible cards by vote count with multiline and plural labels', () => {
        const state = {
            phase: 'reviewing',
            cards: [
                {
                    id: 'well-low',
                    column: 'well',
                    text: 'One vote',
                    authorId: 'owner',
                    rev: 1,
                    isDeleted: false
                },
                {
                    id: 'well-high',
                    column: 'well',
                    text: 'Two votes\nSecond line',
                    authorId: 'owner',
                    rev: 1,
                    isDeleted: false
                },
                {
                    id: 'deleted',
                    column: 'delta',
                    text: 'Do not export',
                    authorId: 'owner',
                    rev: 2,
                    isDeleted: true
                }
            ],
            votes: [
                { id: 'well-low:a', cardId: 'well-low', voterId: 'a', rev: 1, isDeleted: false },
                { id: 'well-high:a', cardId: 'well-high', voterId: 'a', rev: 1, isDeleted: false },
                { id: 'well-high:b', cardId: 'well-high', voterId: 'b', rev: 1, isDeleted: false },
                { id: 'deleted:a', cardId: 'deleted', voterId: 'a', rev: 1, isDeleted: false }
            ]
        };

        const markdown = generateMarkdown('test-board', state);

        expect(markdown).toBe(
            '# test-board\n\n' +
            '## What Went Well\n\n' +
            '- Two votes (2 votes)\\\n  Second line\n' +
            '- One vote (1 vote)\n' +
            '\n## Delta\n\n' +
            '_No cards._\n'
        );
        expect(markdown).not.toContain('Do not export');
    });

    it('keeps blank lines and block markers inside a single card', () => {
        const text = '# Plan\r\n\r\n- first\n  + second\r1. third\n2) fourth\n> quote\n---\n===';
        const markdown = generateMarkdown('test-board', {
            cards: [{ id: 'plan', column: 'delta', text }],
            votes: []
        });

        expect(markdown).toContain(String.raw`## Delta

- \# Plan (0 votes)\
  \
  \- first\
    \+ second\
  1\. third\
  2\) fourth\
  \> quote\
  \---\
  \===
`);
    });

    it('preserves trailing line breaks without leaving a terminal backslash', () => {
        const markdown = generateMarkdown('test-board', {
            cards: [
                { id: 'one', column: 'delta', text: 'One\n' },
                { id: 'two', column: 'delta', text: 'Two\nLast line\r\n\r\n' }
            ],
            votes: []
        });

        expect(markdown).toContain(
            '- One (0 votes)<br>\n' +
            '- Two (0 votes)\\\n  Last line<br><br>\n'
        );
    });

    it('escapes inline markup and literal backslashes without changing ordinary punctuation', () => {
        const text = 'R&D: v1.2 (on-call)!\\\n**bold** _em_ ~~old~~ `code` [link](url) <br> &amp; |';
        const markdown = generateMarkdown('test-board', {
            cards: [{ id: 'notes', column: 'well', text }],
            votes: []
        });

        expect(markdown).toContain(
            '- R&D: v1.2 (on-call)!\\\\ (0 votes)\\\n' +
            '  \\*\\*bold\\*\\* \\_em\\_ \\~\\~old\\~\\~ \\`code\\` \\[link\\](url) \\<br\\> \\&amp; \\|\n'
        );
    });

    it('exports explicit empty states', () => {
        expect(generateMarkdown('empty-board', {
            phase: 'reviewing',
            cards: [],
            votes: []
        })).toBe(
            '# empty-board\n\n' +
            '## What Went Well\n\n' +
            '_No cards._\n' +
            '\n## Delta\n\n' +
            '_No cards._\n'
        );
    });
});
