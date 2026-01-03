// DOM Elements
const scanBtn = document.getElementById('scan-btn');
const stopBtn = document.getElementById('stop-btn');
const unfollowAllBtn = document.getElementById('unfollow-all-btn');
const statusSection = document.getElementById('status');
const statusText = statusSection.querySelector('.status-text');
const statusIcon = statusSection.querySelector('.status-icon');
const progressContainer = document.getElementById('progress-container');
const progressFill = document.getElementById('progress-fill');
const progressText = document.getElementById('progress-text');
const resultsSection = document.getElementById('results-section');
const resultsList = document.getElementById('results-list');
const countBadge = document.getElementById('count');
const errorSection = document.getElementById('error-section');
const errorText = document.getElementById('error-text');

let isScanning = false;
let nonFollowers = [];

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    // Check if we're on Twitter
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.url?.match(/https:\/\/(twitter|x)\.com/)) {
        showError('Please navigate to twitter.com or x.com first');
        scanBtn.disabled = true;
        return;
    }

});

// Event Listeners
scanBtn.addEventListener('click', startScan);
stopBtn.addEventListener('click', stopScan);
unfollowAllBtn.addEventListener('click', unfollowAll);

async function startScan() {
    try {
        isScanning = true;
        nonFollowers = [];

        // Update UI
        scanBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');
        progressContainer.classList.remove('hidden');
        resultsSection.classList.add('hidden');
        errorSection.classList.add('hidden');

        setStatus('scanning', '🔄', 'Injecting script...');

        // Get current tab
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        // Inject content script first
        try {
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content.js']
            });
        } catch (e) {
            // Script might already be injected, that's OK
            console.log('Script injection:', e.message);
        }

        // Wait a moment for script to initialize
        await new Promise(r => setTimeout(r, 500));

        setStatus('scanning', '🔄', 'Starting scan...');

        // Send start message
        const response = await sendMessage({ action: 'startScan' });

        if (response?.error) {
            throw new Error(response.error);
        }

        // Start polling for updates
        pollForUpdates();

    } catch (error) {
        showError(error.message || 'Failed to start scan. Try refreshing the Twitter page.');
        resetUI();
    }
}

async function stopScan() {
    try {
        await sendMessage({ action: 'stopScan' });
        isScanning = false;
        setStatus('idle', '⏸️', 'Scan stopped');
        resetUI();
    } catch (error) {
        showError('Failed to stop scan');
    }
}

async function pollForUpdates() {
    if (!isScanning) return;

    try {
        const response = await sendMessage({ action: 'getProgress' });

        if (response) {
            // Update progress
            if (response.total > 0) {
                const percent = (response.scanned / response.total) * 100;
                progressFill.style.width = `${percent}%`;
                progressText.textContent = `${response.scanned} / ${response.total}`;
            }

            setStatus('scanning', '🔄', response.statusText || 'Scanning...');

            // Update non-followers list
            if (response.nonFollowers) {
                nonFollowers = response.nonFollowers;
                updateResults();
            }

            // Check if complete
            if (response.complete) {
                isScanning = false;
                setStatus('complete', '✅', `Found ${nonFollowers.length} non-followers`);
                resetUI();
                return;
            }
        }

        // Continue polling
        setTimeout(pollForUpdates, 500);

    } catch (error) {
        console.error('Poll error:', error);
        setTimeout(pollForUpdates, 1000);
    }
}

function updateResults() {
    if (nonFollowers.length === 0) {
        resultsSection.classList.add('hidden');
        return;
    }

    resultsSection.classList.remove('hidden');
    countBadge.textContent = nonFollowers.length;

    resultsList.innerHTML = nonFollowers.map((user, index) => `
    <div class="user-item" data-index="${index}" data-username="${user.username}">
      <img 
        src="${user.avatar || 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22><rect fill=%22%2338444d%22 width=%2240%22 height=%2240%22/></svg>'}" 
        alt="" 
        class="user-avatar"
        onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22><rect fill=%22%2338444d%22 width=%2240%22 height=%2240%22/></svg>'"
      >
      <div class="user-info">
        <div class="user-name">${escapeHtml(user.name || user.username)}</div>
        <div class="user-handle">@${escapeHtml(user.username)}</div>
      </div>
      <button class="unfollow-btn ${user.unfollowed ? 'unfollowed' : ''}" data-username="${user.username}">
        ${user.unfollowed ? 'Unfollowed' : 'Unfollow'}
      </button>
    </div>
  `).join('');

    // Add click handlers for individual unfollow buttons
    resultsList.querySelectorAll('.unfollow-btn:not(.unfollowed)').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            const username = e.target.dataset.username;
            await unfollowUser(username, e.target);
        });
    });
}

async function unfollowUser(username, buttonEl) {
    try {
        buttonEl.disabled = true;
        buttonEl.textContent = '...';

        const response = await sendMessage({
            action: 'unfollowUser',
            username
        });

        if (response?.success) {
            buttonEl.textContent = 'Unfollowed';
            buttonEl.classList.add('unfollowed');

            // Update local state
            const user = nonFollowers.find(u => u.username === username);
            if (user) user.unfollowed = true;
        } else {
            throw new Error(response?.error || 'Failed');
        }

    } catch (error) {
        buttonEl.textContent = 'Retry';
        buttonEl.disabled = false;
        showError(`Failed to unfollow @${username}`);
    }
}

async function unfollowAll() {
    const toUnfollow = nonFollowers.filter(u => !u.unfollowed);

    if (toUnfollow.length === 0) return;

    if (!confirm(`Are you sure you want to unfollow ${toUnfollow.length} users?`)) {
        return;
    }

    unfollowAllBtn.disabled = true;
    unfollowAllBtn.textContent = 'Processing...';

    try {
        const response = await sendMessage({
            action: 'unfollowAll',
            usernames: toUnfollow.map(u => u.username)
        });

        if (response?.success) {
            // Mark all as unfollowed
            nonFollowers.forEach(u => u.unfollowed = true);
            updateResults();
            setStatus('complete', '✅', `Unfollowed ${toUnfollow.length} users`);
        }

    } catch (error) {
        showError('Failed to unfollow all users');
    } finally {
        unfollowAllBtn.disabled = false;
        unfollowAllBtn.textContent = 'Unfollow All';
    }
}

// Helper Functions
async function sendMessage(message) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try {
        const response = await chrome.tabs.sendMessage(tab.id, message);
        return response;
    } catch (error) {
        console.error('sendMessage error:', error);
        throw new Error('Connection failed. Please refresh the Twitter page and try again.');
    }
}

function setStatus(type, icon, text) {
    statusSection.className = `status ${type}`;
    statusIcon.textContent = icon;
    statusText.textContent = text;
}

function showError(message) {
    errorSection.classList.remove('hidden');
    errorText.textContent = message;
}

function resetUI() {
    scanBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');

    if (!isScanning) {
        progressContainer.classList.add('hidden');
    }
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
