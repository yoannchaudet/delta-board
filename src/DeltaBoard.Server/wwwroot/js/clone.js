import { generateBoardId } from './board.js';
import { loadBoard, saveBoard } from './storage.js';

export function showCloneDialog(boardId) {
    const dialog = document.getElementById('clone-dialog');
    const form = dialog.querySelector('form');
    const error = form.querySelector('[role="alert"]');
    form.reset();
    error.textContent = '';

    form.onsubmit = (event) => {
        if (event.submitter?.value !== 'create') return;

        const source = loadBoard(boardId);
        if (source?.phase !== 'reviewing') {
            event.preventDefault();
            error.textContent = 'This board is no longer available for copying.';
            return;
        }

        let newBoardId = generateBoardId();
        while (loadBoard(newBoardId)) {
            newBoardId = generateBoardId();
        }
        try {
            saveBoard(newBoardId, {
                ...source,
                phase: 'forming',
                votes: form.elements.keepVotes.checked ? source.votes : []
            });
        } catch (err) {
            event.preventDefault();
            if (!(err instanceof DOMException)) throw err;
            console.error('Failed to save board copy:', err);
            error.textContent = 'Could not save the copy. Check your browser storage and try again.';
            return;
        }
        window.location.href = `/board/${newBoardId}`;
    };
    dialog.showModal();
}
