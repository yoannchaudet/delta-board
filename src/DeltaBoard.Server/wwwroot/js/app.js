// Main Application Entry Point

// Register service worker for offline support (skip on localhost to avoid stale caches during dev)
if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
    navigator.serviceWorker.register('/sw.js');
}

import { toggleTheme } from './theme.js';
import { initLandingPage } from './landing.js';
import { createConnection } from './connection.js';
import { createEmptyState, createCard } from './types.js';
import { applyCardOp, applyVote, getVisibleCards, getVoteCount, hasVoted } from './operations.js';
import { saveBoard, loadBoard } from './storage.js';
import { createSyncManager } from './sync.js';
import { createDedup } from './dedup.js';
import { generateMarkdown, getReviewCards, quorumNeeded } from './review.js';
import {
    validateIncomingCardOp,
    validateIncomingVoteOp,
    validateIncomingPhaseChange,
    validateLocalCardOp,
    validateLocalVoteOp
} from './validation.js';

// Module-level phase so status functions can check it
let currentPhase = 'forming';

/**
 * Detect current page from URL
 * @returns {'landing' | 'board'}
 */
function detectPage() {
    const path = window.location.pathname;
    return path.startsWith('/board/') ? 'board' : 'landing';
}

/**
 * Extract board ID from URL
 * @returns {string | null}
 */
function getBoardId() {
    const match = window.location.pathname.match(/^\/board\/([^/]+)/);
    return match ? match[1] : null;
}

/**
 * Initialize the application
 */
function init() {
    // Theme toggle (visible on all pages)
    document.getElementById('theme-toggle').addEventListener('click', toggleTheme);

    // Offline indicator chip (visible on all pages)
    const offlineChip = document.getElementById('offline-chip');
    function updateOfflineChip() {
        offlineChip.style.display = navigator.onLine ? 'none' : '';
    }
    window.addEventListener('online', updateOfflineChip);
    window.addEventListener('offline', updateOfflineChip);
    updateOfflineChip();

    const page = detectPage();

    if (page === 'landing') {
        document.getElementById('landing-page').style.display = 'block';
        document.getElementById('board-page').style.display = 'none';
        document.getElementById('connection-status').style.display = 'none';
        document.getElementById('reconnect-btn').style.display = 'none';
        initLandingPage();
    } else {
        document.getElementById('landing-page').style.display = 'none';
        document.getElementById('board-page').style.display = 'grid';
        document.getElementById('landing-title').style.display = 'none';
        document.getElementById('board-breadcrumb').style.display = '';

        const boardId = getBoardId();
        document.getElementById('board-title').textContent = boardId;

        initBoard(boardId);
    }
}

/**
 * Initialize the board page
 * @param {string} boardId
 */
function initBoard(boardId) {
    const statusEl = document.getElementById('connection-status');
    const wellCardsEl = document.getElementById('well-cards');
    const deltaCardsEl = document.getElementById('delta-cards');
    const voteStar = document.getElementById('vote-star').content;

    // Card input elements
    const cardInput = document.querySelector('.card-input');
    const editBackground = document.querySelectorAll('header, #board-page > :not(.card-input), footer');
    const cardInputText = document.getElementById('card-input-text');
    const addWellBtn = document.getElementById('add-well-btn');
    const addDeltaBtn = document.getElementById('add-delta-btn');
    const cardInputBar = document.getElementById('card-input-bar');
    const cardInputBarLabel = document.getElementById('card-input-bar-label');
    const cardInputCancel = document.getElementById('card-input-cancel');
    const editOverlay = document.getElementById('edit-overlay');
    const wellBtnLabel = document.getElementById('well-btn-label');
    const deltaBtnLabel = document.getElementById('delta-btn-label');

    // Editing state - null when creating new, card object when editing
    let editingCard = null;
    let editingOriginCardId = null;

    // Ready state
    let isReady = false;
    const readyBtn = document.getElementById('ready-btn');

    // Load persisted state or create empty (and persist immediately for new boards)
    let state = loadBoard(boardId);
    if (!state) {
        state = createEmptyState();
        saveBoard(boardId, state);
    }

    // Create deduplication tracker
    const dedup = createDedup();

    // Create sync manager
    const syncManager = createSyncManager(
        () => state,
        {
            onStateReady: (newState) => {
                const wasForming = state.phase === 'forming';
                state = newState;
                persistAndRender();
                if (wasForming && state.phase === 'reviewing') {
                    enterReviewPhase();
                }
            },
            onBroadcastState: (stateToSend) => {
                connection.send({
                    type: 'syncState',
                    state: stateToSend
                });
            },
            onBufferedOps: (ops) => {
                // Apply buffered operations after sync completes
                for (const op of ops) {
                    if (op.type === 'cardOp') {
                        applyCardOpAndPersist(op);
                    } else if (op.type === 'vote') {
                        applyVoteAndPersist(op);
                    }
                }
            }
        }
    );

    const connection = createConnection(boardId, {
        onStateChange: (connState) => {
            updateConnectionStatus(statusEl, connState);
            if (connState === 'ready') {
                if (editingCard && !editOverlay.classList.contains('active')) {
                    setEditorModal(true);
                }
                hideErrorOverlay(editingCard ? cardInputText : null);
                // Reset ready state (server forgets on reconnect)
                isReady = false;
                readyBtn.classList.remove('active');
                readyBtn.setAttribute('aria-pressed', 'false');
                // Start sync window when connection becomes ready
                syncManager.startSync();
            } else if (connState === 'disconnected' || connState === 'closed') {
                syncManager.cancel();
            }
        },

        onParticipantsUpdate: (participantCount, readyCount, syncForClientId) => {
            console.log(`Participants: ${participantCount}, Ready: ${readyCount}`);
            updatePresence(participantCount, readyCount);

            // If a new client joined, send them our state
            if (syncForClientId) {
                connection.send({
                    type: 'syncState',
                    targetClientId: syncForClientId,
                    state: state
                });
            }
        },

        onMessage: (message) => {
            // Handle sync-related messages
            if (message.type === 'syncState') {
                syncManager.handleSyncState(message.state);
                return;
            }

            // For operations, check dedup and sync buffering
            if (message.type === 'cardOp') {
                if (!validateIncomingCardOp(message, state, state.phase)) {
                    return;
                }
                if (message.opId && dedup.isDuplicate(message.opId)) {
                    return; // Already processed
                }
                if (syncManager.handleOperation(message)) {
                    return; // Buffered during sync
                }
                applyCardOpAndPersist(message);
                return;
            }

            if (message.type === 'vote') {
                if (!validateIncomingVoteOp(message, state, state.phase)) {
                    return;
                }
                if (message.opId && dedup.isDuplicate(message.opId)) {
                    return; // Already processed
                }
                if (syncManager.handleOperation(message)) {
                    return; // Buffered during sync
                }
                applyVoteAndPersist(message);
                return;
            }

            if (message.type === 'phaseChanged') {
                if (!validateIncomingPhaseChange(message, state.phase)) {
                    return;
                }
                if (message.opId && dedup.isDuplicate(message.opId)) {
                    return;
                }
                if (message.phase === 'reviewing') {
                    enterReviewPhase();
                }
                return;
            }

            console.log('Received:', message);
        },

        onError: ({ code, message }) => {
            console.error('Connection error:', code, message);
            if (code) {
                if (editingCard) setEditorModal(false);
                showErrorOverlay(code, message);
            }
        }
    });

    // Start connection
    connection.connect();

    function reconnect() {
        if (connection.getState() === 'closed') connection.reconnect();
    }
    document.getElementById('reconnect-btn').addEventListener('click', reconnect);
    document.getElementById('retry-btn').addEventListener('click', reconnect);

    // Back to boards
    document.getElementById('back-to-boards').addEventListener('click', (e) => {
        if (cardInputText.value.trim()) {
            e.preventDefault();
            if (confirm('You have unsaved text in the editor. Leave anyway?')) {
                window.location.href = '/';
            }
        }
    });

    // Ready button
    readyBtn.addEventListener('click', () => {
        isReady = !isReady;
        readyBtn.classList.toggle('active', isReady);
        readyBtn.setAttribute('aria-pressed', String(isReady));
        connection.send({ type: 'setReady', isReady });
    });

    // Quorum banner
    const quorumWrapper = document.getElementById('quorum-banner-wrapper');
    document.getElementById('start-review-btn').addEventListener('click', () => {
        if (!confirm('Start the review phase?\n\nThis cannot be undone. Columns and votes will be frozen for all participants.')) {
            return;
        }
        connection.broadcast({ type: 'phaseChanged', phase: 'reviewing' });
        enterReviewPhase();
    });

    function enterReviewPhase() {
        const activeElement = document.activeElement;
        const shouldMoveFocus = cardInput.contains(activeElement)
            || quorumWrapper.contains(activeElement)
            || readyBtn === activeElement
            || Boolean(activeElement.closest?.('.card'));
        if (editingCard) {
            clearEditingState(false);
        }

        state.phase = 'reviewing';
        currentPhase = 'reviewing';
        saveBoard(boardId, state);

        // Hide forming-phase UI
        cardInput.style.display = 'none';
        quorumWrapper.classList.remove('visible');
        readyBtn.style.display = 'none';

        // Hide ready count from presence
        document.getElementById('ready-count').hidden = true;

        // Show phase chip and export button
        const phaseChip = document.getElementById('phase-chip');
        phaseChip.style.display = '';
        phaseChip.setAttribute('aria-label', 'Board phase: Reviewing');
        document.getElementById('download-btn').style.display = '';

        renderBoard();
        announce('Review phase started. Cards and votes are now frozen.');

        if (shouldMoveFocus) {
            phaseChip.tabIndex = -1;
            phaseChip.focus();
        }
    }

    document.getElementById('download-btn').addEventListener('click', () => {
        const md = generateMarkdown(boardId, state);
        const blob = new Blob([md], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${boardId}.md`;
        a.click();
        URL.revokeObjectURL(url);
    });

    // Auto-reconnect when browser comes back online
    window.addEventListener('online', () => {
        if (connection.getState() === 'closed') {
            connection.reconnect();
        }
    });

    // Store for debugging
    window._connection = connection;
    window._state = () => state;

    // Initial render
    renderBoard();

    // If board was already in reviewing phase (e.g. page reload), apply review UI
    if (state.phase === 'reviewing') {
        enterReviewPhase();
    }

    // Card input: update button states based on textarea content
    function updateAddButtonStates() {
        const hasText = cardInputText.value.trim().length > 0;
        addWellBtn.disabled = !hasText;
        addDeltaBtn.disabled = !hasText;
    }

    cardInputText.addEventListener('input', updateAddButtonStates);
    updateAddButtonStates(); // Initial state

    // Card input: color feedback on button hover
    addWellBtn.addEventListener('mouseenter', () => {
        cardInputText.classList.add('aim-well');
    });
    addWellBtn.addEventListener('mouseleave', () => {
        cardInputText.classList.remove('aim-well');
    });
    addDeltaBtn.addEventListener('mouseenter', () => {
        cardInputText.classList.add('aim-delta');
    });
    addDeltaBtn.addEventListener('mouseleave', () => {
        cardInputText.classList.remove('aim-delta');
    });

    // Card input: submit handlers
    function submitCard(column) {
        const text = cardInputText.value.trim();
        if (!text) return;

        let op;
        if (editingCard) {
            // Editing existing card
            op = {
                type: 'cardOp',
                action: 'edit',
                phase: state.phase,
                cardId: editingCard.id,
                column: column,
                text: text,
                authorId: editingCard.authorId,
                rev: editingCard.rev + 1,
                isDeleted: false
            };
        } else {
            // Creating new card
            const card = createCard(column, text, connection.getClientId());
            op = {
                type: 'cardOp',
                action: 'create',
                phase: state.phase,
                cardId: card.id,
                column: card.column,
                text: card.text,
                authorId: card.authorId,
                rev: card.rev,
                isDeleted: card.isDeleted
            };
        }

        if (!validateLocalCardOp(op, state, state.phase, connection.getClientId())) {
            return;
        }
        applyCardOpAndPersist(op);
        const opId = connection.broadcast(op);
        dedup.markSeen(opId);

        const wasEditing = Boolean(editingCard);
        clearEditingState();
        announce(wasEditing
            ? `Card saved to ${column === 'well' ? 'What Went Well' : 'Delta'}.`
            : `Card added to ${column === 'well' ? 'What Went Well' : 'Delta'}.`);
    }

    function setEditorModal(active) {
        for (const element of editBackground) {
            element.inert = active;
        }
        editOverlay.classList.toggle('active', active);
        if (active) {
            cardInput.setAttribute('role', 'dialog');
            cardInput.setAttribute('aria-modal', 'true');
            cardInput.setAttribute('aria-labelledby', cardInputBarLabel.id);
            cardInput.tabIndex = -1;
        } else {
            cardInput.removeAttribute('role');
            cardInput.removeAttribute('aria-modal');
            cardInput.removeAttribute('aria-labelledby');
            cardInput.removeAttribute('tabindex');
        }
    }

    function clearEditingState(restoreFocus = true) {
        const cardIdToRestore = editingOriginCardId;
        if (editingCard) {
            setEditorModal(false);
        }
        editingCard = null;
        editingOriginCardId = null;
        cardInputText.value = '';
        cardInputText.classList.remove('editing-well', 'editing-delta');
        cardInputBar.classList.remove('editing-well', 'editing-delta');
        cardInputBarLabel.textContent = 'Add card';
        cardInputCancel.style.display = 'none';
        wellBtnLabel.textContent = 'Went well';
        deltaBtnLabel.textContent = 'Delta';
        updateAddButtonStates();

        if (restoreFocus && cardIdToRestore) {
            focusCardAction(cardIdToRestore, 'edit');
        }
    }

    cardInputCancel.addEventListener('click', () => {
        clearEditingState();
    });

    editOverlay.addEventListener('click', () => {
        clearEditingState();
    });

    addWellBtn.addEventListener('click', () => submitCard('well'));
    addDeltaBtn.addEventListener('click', () => submitCard('delta'));

    cardInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && (editingCard || e.target === cardInputText)) {
            e.preventDefault();
            clearEditingState();
        } else if (editingCard && e.key === 'Tab') {
            e.preventDefault();
            const controls = [...cardInput.querySelectorAll('button:enabled, textarea:enabled')];
            if (e.shiftKey) controls.reverse();
            controls[(controls.indexOf(e.target) + 1) % controls.length].focus();
        }
    });

    // Keyboard shortcuts: Ctrl+Enter for Well, Ctrl+Shift+Enter for Delta
    cardInputText.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            if (e.shiftKey) {
                submitCard('delta');
            } else {
                submitCard('well');
            }
        }
    });

    function applyCardOpAndPersist(op) {
        state = applyCardOp(state, op);
        persistAndRender();
    }

    function applyVoteAndPersist(op) {
        state = applyVote(state, op);
        persistAndRender();
    }

    function persistAndRender() {
        saveBoard(boardId, state);
        renderBoard();
    }

    function renderBoard() {
        const focusedCardAction = getFocusedCardAction();
        renderColumn(wellCardsEl, 'well');
        renderColumn(deltaCardsEl, 'delta');
        if (focusedCardAction) {
            focusCardAction(focusedCardAction.cardId, focusedCardAction.action);
        }
    }

    function getCardElement(cardId) {
        return [...document.querySelectorAll('.card')]
            .find(card => card.dataset.cardId === cardId);
    }

    function getFocusedCardAction() {
        const activeElement = document.activeElement;
        const card = activeElement?.closest?.('.card');
        const action = activeElement?.dataset?.focusAction;
        return card && action ? { cardId: card.dataset.cardId, action } : null;
    }

    function focusCardAction(cardId, action) {
        getCardElement(cardId)
            ?.querySelector(`[data-focus-action="${action}"]`)
            ?.focus();
    }

    function renderColumn(container, column) {
        container.innerHTML = '';
        const cards = state.phase === 'reviewing'
            ? getReviewCards(state, column)
            : getVisibleCards(state, column);

        for (const card of cards) {
            container.appendChild(renderCard(card));
        }
    }

    function renderCard(card) {
        const el = document.createElement('div');
        el.className = 'card';
        el.dataset.cardId = card.id;
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', `Card: ${card.text}`);

        // Card body with content and vote button
        const body = document.createElement('div');
        body.className = 'card-body';

        const content = document.createElement('div');
        content.className = 'card-content';
        content.textContent = card.text;

        const clientId = connection.getClientId();
        const voted = hasVoted(state, card.id, clientId);
        const voteCount = getVoteCount(state, card.id);
        const isOwnCard = card.authorId === clientId;

        const isReviewing = state.phase === 'reviewing';

        if (isReviewing) {
            // Static vote count display
            const voteBadge = document.createElement('span');
            voteBadge.className = 'card-votes';
            voteBadge.append(voteStar.cloneNode(true), String(voteCount));
            voteBadge.setAttribute('aria-label', `${voteCount} ${voteCount === 1 ? 'vote' : 'votes'}`);

            body.appendChild(content);
            body.appendChild(voteBadge);
            el.appendChild(body);
            return el;
        }

        const voteBtn = document.createElement('button');
        voteBtn.className = 'card-votes' + (voted ? ' voted' : '');
        voteBtn.append(voteStar.cloneNode(true), String(voteCount));
        voteBtn.dataset.focusAction = 'vote';
        voteBtn.setAttribute('aria-pressed', String(voted));
        const voteCountLabel = `${voteCount} ${voteCount === 1 ? 'vote' : 'votes'}`;
        if (isOwnCard) {
            voteBtn.disabled = true;
            voteBtn.classList.add('disabled');
            voteBtn.title = "Can't vote on your own card";
            voteBtn.setAttribute(
                'aria-label',
                `${voteCountLabel}. Voting unavailable for your card: ${card.text}`
            );
        } else {
            voteBtn.title = voted ? 'Remove vote' : 'Vote';
            voteBtn.setAttribute(
                'aria-label',
                `${voteCountLabel}. ${voted ? 'Remove vote from' : 'Vote for'}: ${card.text}`
            );
            voteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                handleVote(card, voted);
            });
        }

        body.appendChild(content);
        body.appendChild(voteBtn);
        el.appendChild(body);

        // Card actions (edit/delete) at bottom - only for own cards
        if (isOwnCard) {
            const actions = document.createElement('div');
            actions.className = 'card-actions';

            const editBtn = document.createElement('button');
            editBtn.className = 'btn-card-action';
            editBtn.textContent = 'Edit';
            editBtn.dataset.focusAction = 'edit';
            editBtn.setAttribute('aria-label', `Edit card: ${card.text}`);
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                handleEditCard(card);
            });

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'btn-card-action btn-delete';
            deleteBtn.textContent = 'Delete';
            deleteBtn.dataset.focusAction = 'delete';
            deleteBtn.setAttribute('aria-label', `Delete card: ${card.text}`);
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                handleDeleteCard(card);
            });

            actions.appendChild(editBtn);
            actions.appendChild(deleteBtn);
            el.appendChild(actions);
        }

        return el;
    }

    function handleVote(card, currentlyVoted) {
        const clientId = connection.getClientId();
        if (card.authorId === clientId) {
            return;
        }

        // Find existing vote to get current rev
        const voteId = `${card.id}:${clientId}`;
        const existingVote = state.votes.find(v => v.id === voteId);
        const currentRev = existingVote ? existingVote.rev : 0;

        const op = {
            type: 'vote',
            action: currentlyVoted ? 'remove' : 'add',
            phase: state.phase,
            cardId: card.id,
            voterId: clientId,
            rev: currentRev + 1,
            isDeleted: currentlyVoted // Toggle: if voted, now remove; if not voted, add
        };

        if (!validateLocalVoteOp(op, state, state.phase, connection.getClientId())) {
            return;
        }
        applyVoteAndPersist(op);
        const opId = connection.broadcast(op);
        dedup.markSeen(opId);
    }

    function handleEditCard(card) {
        // Set editing state
        editingCard = card;
        editingOriginCardId = card.id;

        // Load card text into textarea
        cardInputText.value = card.text;

        // Apply column-specific styling
        const editClass = card.column === 'well' ? 'editing-well' : 'editing-delta';
        cardInputText.classList.remove('editing-well', 'editing-delta');
        cardInputText.classList.add(editClass);
        cardInputBar.classList.remove('editing-well', 'editing-delta');
        cardInputBar.classList.add(editClass);

        // Update bar and buttons
        cardInputBarLabel.textContent = card.column === 'well' ? 'Editing \u00b7 What went well' : 'Editing \u00b7 Delta';
        cardInputCancel.style.display = '';
        wellBtnLabel.textContent = 'Save to Went well';
        deltaBtnLabel.textContent = 'Save to Delta';

        // Update button states
        updateAddButtonStates();

        setEditorModal(true);

        // Focus and select all text
        cardInputText.focus();
        cardInputText.select();

        // Scroll to input
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        cardInputText.scrollIntoView({
            behavior: reduceMotion ? 'auto' : 'smooth',
            block: 'center'
        });
    }

    function handleDeleteCard(card) {
        if (!window.confirm('Delete this card?')) return;

        const op = {
            type: 'cardOp',
            action: 'delete',
            phase: state.phase,
            cardId: card.id,
            column: card.column,
            text: card.text,
            authorId: card.authorId,
            rev: card.rev + 1,
            isDeleted: true
        };

        if (!validateLocalCardOp(op, state, state.phase, connection.getClientId())) {
            return;
        }
        applyCardOpAndPersist(op);
        const opId = connection.broadcast(op);
        dedup.markSeen(opId);

        // Delete all votes on this card
        for (const vote of state.votes) {
            if (vote.cardId === card.id && !vote.isDeleted) {
                const voteOp = {
                    type: 'vote',
                    cardId: vote.cardId,
                    voterId: vote.voterId,
                    rev: vote.rev + 1,
                    isDeleted: true
                };
                if (!validateLocalVoteOp(voteOp, state, state.phase, connection.getClientId())) {
                    continue;
                }
                applyVoteAndPersist(voteOp);
                const voteOpId = connection.broadcast(voteOp);
                dedup.markSeen(voteOpId);
            }
        }

        const columnHeading = document.querySelector(
            `.column[data-column="${card.column}"] .column-header h2`
        );
        columnHeading.tabIndex = -1;
        columnHeading.focus();
        announce('Card deleted.');
    }
}

let announcementTimeout;

function announce(message) {
    const announcer = document.getElementById('app-announcer');
    if (!announcer) return;
    clearTimeout(announcementTimeout);
    announcer.textContent = '';
    announcementTimeout = setTimeout(() => {
        announcer.textContent = message;
    }, 50);
}

/**
 * Animate a number element with a tick effect when the value changes
 * @param {HTMLElement} numEl
 * @param {number} value
 */
function animateNumber(numEl, value) {
    if (numEl.textContent !== String(value)) {
        numEl.textContent = value;
        numEl.classList.remove('tick');
        void numEl.offsetWidth;
        numEl.classList.add('tick');
    }
}

/**
 * Update presence and review availability from the same participant counts.
 * @param {number} participantCount
 * @param {number} readyCount
 */
function updatePresence(participantCount, readyCount) {
    const el = document.getElementById('participant-count');
    const numEl = document.getElementById('participant-number');
    const readyEl = document.getElementById('ready-count');
    const showReadiness = participantCount > 0 && currentPhase !== 'reviewing';
    const needed = quorumNeeded(participantCount);

    el.style.display = participantCount > 0 ? '' : 'none';
    readyEl.hidden = !showReadiness;
    if (participantCount > 0) animateNumber(numEl, participantCount);
    if (showReadiness) {
        animateNumber(readyEl.querySelector('.ready-number'), readyCount);
        document.getElementById('review-needed').textContent = needed;
    }
    document.getElementById('quorum-banner-wrapper').classList.toggle('visible', showReadiness && readyCount >= needed);
}

/**
 * Update connection status indicator
 * @param {HTMLElement} el
 * @param {string} state
 */
function updateConnectionStatus(el, state) {
    const tooltips = {
        disconnected: 'Reconnecting',
        connecting: 'Reconnecting',
        handshaking: 'Reconnecting',
        ready: 'Connected and syncing changes',
        closed: 'Disconnected'
    };

    const classes = {
        disconnected: 'status-indicator connecting',
        connecting: 'status-indicator connecting',
        handshaking: 'status-indicator connecting',
        ready: 'status-indicator connected',
        closed: 'status-indicator disconnected'
    };

    const statusText = tooltips[state] || 'Unknown';
    const label = el.querySelector('.connection-state');
    label.classList.toggle('visually-hidden', state === 'ready');
    if (label.textContent !== statusText) label.textContent = statusText;
    el.className = classes[state] || 'status-indicator';
    el.title = statusText;

    // Keep the error-page retry button focused while the connection is pending.
    const showingError = document.getElementById('error-overlay').style.display !== 'none';
    const reconnectBtn = document.getElementById('reconnect-btn');
    reconnectBtn.style.display = state === 'closed' && !showingError ? '' : 'none';
    if (showingError) {
        const retryStatus = document.getElementById('retry-status');
        document.getElementById('retry-btn').setAttribute('aria-disabled', String(state !== 'closed'));
        if (state === 'connecting') {
            retryStatus.textContent = 'Reconnecting...';
        } else if (state === 'closed' && retryStatus.textContent) {
            retryStatus.textContent = 'Could not reconnect. Try again later.';
        }
    }

    // Hide presence, ready button, and quorum banner when disconnected
    if (state === 'closed') {
        updatePresence(0, 0);
        document.getElementById('ready-btn').style.display = 'none';
    } else if (state === 'ready' && currentPhase !== 'reviewing') {
        document.getElementById('ready-btn').style.display = '';
    }
}

/**
 * Show full-page error overlay and hide the board
 * @param {string} [code]
 * @param {string} message
 */
function showErrorOverlay(code, message) {
    const overlay = document.getElementById('error-overlay');
    const heading = document.getElementById('error-heading');
    const messageEl = document.getElementById('error-message');

    if (code === 'DUPLICATE_CLIENT') {
        heading.textContent = 'Board already open';
        messageEl.textContent = 'Close the other tab with this board, then select Reconnect.';
    } else if (code === 'BOARD_FULL') {
        heading.textContent = 'Board full';
        messageEl.textContent = 'Wait for someone to leave, then select Reconnect.';
    } else {
        heading.textContent = 'Could not open this board';
        messageEl.textContent = message;
    }

    if (overlay.style.display !== 'none') return;
    document.getElementById('board-page').style.display = 'none';
    document.getElementById('reconnect-btn').style.display = 'none';
    document.getElementById('connection-status').style.display = 'none';
    overlay.style.display = '';
    heading.focus();
}

function hideErrorOverlay(editor) {
    const overlay = document.getElementById('error-overlay');
    if (overlay.style.display === 'none') return;

    overlay.style.display = 'none';
    document.getElementById('retry-status').textContent = '';
    document.getElementById('connection-status').style.display = '';
    const boardPage = document.getElementById('board-page');
    boardPage.style.display = 'grid';
    boardPage.tabIndex = -1;
    (editor || boardPage).focus();
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', init);
