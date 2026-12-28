import { getVisibleCards, getVoteCount } from './operations.js';

export function quorumNeeded(participantCount) {
    if (participantCount <= 2) return participantCount;
    return Math.ceil(0.6 * participantCount);
}

function escapeCardLine(line) {
    return line
        .replace(/[\\`*_[\]<>~|]|&(?=#?\w+;)/g, '\\$&')
        .replace(/^(\s*)([-+#=])(?=\s|\2|$)/, '$1\\$2')
        .replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

function formatCardMarkdown(state, card) {
    const votes = getVoteCount(state, card.id);
    const voteLabel = votes === 1 ? '1 vote' : `${votes} votes`;
    const lines = card.text.split(/\r\n?|\n/).map(escapeCardLine);
    lines[0] += ` (${voteLabel})`;

    // CommonMark treats a hard-break backslash at the end of a paragraph as literal text.
    let trailingBreaks = 0;
    while (lines.length > 1 && /^[ \t]*$/.test(lines.at(-1))) {
        lines.pop();
        trailingBreaks++;
    }

    // A Markdown hard break and two spaces keep each continuation in the same list item.
    return `- ${lines.join('\\\n  ')}${'<br>'.repeat(trailingBreaks)}\n`;
}

export function generateMarkdown(boardId, state) {
    const wellCards = getVisibleCards(state, 'well')
        .sort((a, b) => getVoteCount(state, b.id) - getVoteCount(state, a.id));
    const deltaCards = getVisibleCards(state, 'delta')
        .sort((a, b) => getVoteCount(state, b.id) - getVoteCount(state, a.id));

    let markdown = `# ${boardId}\n\n`;

    markdown += '## What Went Well\n\n';
    if (wellCards.length === 0) {
        markdown += '_No cards._\n';
    } else {
        for (const card of wellCards) {
            markdown += formatCardMarkdown(state, card);
        }
    }

    markdown += '\n## Delta\n\n';
    if (deltaCards.length === 0) {
        markdown += '_No cards._\n';
    } else {
        for (const card of deltaCards) {
            markdown += formatCardMarkdown(state, card);
        }
    }

    return markdown;
}
