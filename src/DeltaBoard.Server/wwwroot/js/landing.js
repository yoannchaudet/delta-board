// Landing Page Module

import { getAllBoards, deleteBoard, hasBoards, loadBoard, saveBoard } from './storage.js';
import { generateBoardId } from './board.js';

/**
 * Initialize the landing page
 */
export function initLandingPage() {
    setupCreateButton();
    renderBoardsList();
}

/**
 * Set up the create new board button
 */
function setupCreateButton() {
    const createBtn = document.getElementById('create-board-btn');
    if (createBtn) {
        createBtn.addEventListener('click', () => {
            const newBoardId = generateBoardId();
            window.location.href = `/board/${newBoardId}`;
        });
    }
}

/**
 * Render the list of boards
 */
function renderBoardsList() {
    const boardsSection = document.getElementById('boards-section');
    const boardsList = document.getElementById('boards-list');

    if (!boardsSection || !boardsList) return;

    const boards = getAllBoards();
    boardsList.innerHTML = '';

    if (boards.length === 0) {
        boardsSection.style.display = 'none';
        return;
    }

    boardsSection.style.display = 'block';

    boards.forEach(board => {
        const card = createBoardCard(board);
        boardsList.appendChild(card);
    });
}

/**
 * Create a board card element
 * @param {{id: string, cardCount: number, voteCount: number, phase: string, lastModified: number|null}} board
 * @returns {HTMLElement}
 */
function createBoardCard(board) {
    const card = document.createElement('div');
    card.className = 'board-card';

    const cardCountText = board.cardCount === 1 ? '1 card' : `${board.cardCount} cards`;
    const voteCountText = board.voteCount === 1 ? '1 vote' : `${board.voteCount} votes`;
    const isReviewing = board.phase === 'reviewing';
    const reviewingChip = isReviewing
        ? '<span class="phase-chip">Reviewing</span>'
        : '';
    const cloneButton = isReviewing
        ? `<button class="btn-card-action board-card-clone" aria-label="Clone board ${escapeHtml(board.id)}">Clone</button>`
        : '';

    card.innerHTML = `
        <a class="board-card-link" href="/board/${encodeURIComponent(board.id)}">
            <div class="board-card-content">
                <h3 class="board-card-title">${escapeHtml(board.id)}${reviewingChip}</h3>
                <div class="board-card-meta">
                    <span>${cardCountText}</span>
                    <span>·</span>
                    <span>${voteCountText}</span>
                </div>
            </div>
        </a>
        <div class="board-card-actions">
            ${cloneButton}
            <button class="btn-card-action btn-delete board-card-delete">Remove from this browser</button>
        </div>
    `;

    const cloneBtn = card.querySelector('.board-card-clone');
    if (cloneBtn) {
        cloneBtn.addEventListener('click', (e) => {
            const state = loadBoard(board.id);
            if (!state) {
                return;
            }

            const keepVotes = confirm('Keep votes in the cloned board?\n\nOK = Keep votes\nCancel = Clear votes');
            const newBoardId = generateBoardId();
            const clonedState = {
                version: state.version || 1,
                phase: 'forming',
                cards: state.cards || [],
                votes: keepVotes ? (state.votes || []) : []
            };

            saveBoard(newBoardId, clonedState);
            window.location.href = `/board/${newBoardId}`;
        });
    }

    const deleteBtn = card.querySelector('.board-card-delete');
    deleteBtn.setAttribute('aria-label', `Remove from this browser: ${board.id}`);
    deleteBtn.addEventListener('click', () => {
        const message = `Remove "${board.id}" from this browser?\n\n` +
            'Other browsers keep their copies. You can restore this board only if someone with a saved copy joins you at the same link.';
        if (confirm(message)) {
            deleteBoard(board.id);
            renderBoardsList();
        }
    });

    return card;
}

/**
 * Format a timestamp as a readable date
 * @param {number} timestamp
 * @returns {string}
 */
function formatDate(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    });
}

/**
 * Escape HTML to prevent XSS
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
