// Background service worker for Twitter Unfollow Extension

// Handle extension icon click - ensure content script is injected
chrome.action.onClicked.addListener(async (tab) => {
    if (tab.url?.match(/https:\/\/(twitter|x)\.com/)) {
        try {
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content.js']
            });
        } catch (e) {
            console.log('Content script already injected or error:', e);
        }
    }
});

// Handle installation
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        console.log('Twitter Unfollow Extension installed');
    }
});

// Listen for messages from popup or content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // Forward messages if needed
    if (request.action === 'openTab') {
        chrome.tabs.create({ url: request.url });
        sendResponse({ success: true });
    }
    return true;
});
