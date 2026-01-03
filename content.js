// Content Script for Twitter Unfollow Extension
(function () {
    'use strict';

    // State
    let state = {
        isScanning: false,
        scanned: 0,
        total: 0,
        nonFollowers: [],
        statusText: 'Ready',
        complete: false,
        shouldStop: false
    };

    // Delay helper with rate limiting
    const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const randomDelay = (min, max) => delay(Math.random() * (max - min) + min);

    // Get current username from URL or profile
    function getCurrentUsername() {
        // Try to get from the URL if on profile page
        const match = window.location.pathname.match(/^\/([^\/]+)\/?$/);
        if (match && !['home', 'explore', 'notifications', 'messages', 'settings', 'i'].includes(match[1])) {
            return match[1];
        }

        // Try to get from the page
        const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
        if (profileLink) {
            const href = profileLink.getAttribute('href');
            if (href) return href.replace('/', '');
        }

        return null;
    }

    // Navigate to following page
    async function navigateToFollowing() {
        const username = getCurrentUsername();
        if (!username) {
            throw new Error('Could not determine your username. Please navigate to your profile first.');
        }

        const followingUrl = `https://${window.location.host}/${username}/following`;

        if (!window.location.href.includes('/following')) {
            window.location.href = followingUrl;
            // Wait for page load
            await new Promise((resolve) => {
                const checkLoaded = setInterval(() => {
                    if (document.querySelector('[data-testid="primaryColumn"]')) {
                        clearInterval(checkLoaded);
                        resolve();
                    }
                }, 500);
                setTimeout(() => {
                    clearInterval(checkLoaded);
                    resolve();
                }, 10000);
            });
            await delay(2000);
        }
    }

    // Scroll and collect users
    async function scrollAndCollect() {
        const users = new Map();
        let lastHeight = 0;
        let sameHeightCount = 0;
        const maxSameHeight = 5;

        state.statusText = 'Scrolling through following list...';

        while (!state.shouldStop && sameHeightCount < maxSameHeight) {
            // Find all user cells
            const userCells = document.querySelectorAll('[data-testid="UserCell"]');

            for (const cell of userCells) {
                if (state.shouldStop) break;

                try {
                    // Get user info from the cell
                    const linkEl = cell.querySelector('a[role="link"][href^="/"]');
                    if (!linkEl) continue;

                    const username = linkEl.getAttribute('href')?.replace('/', '');
                    if (!username || users.has(username)) continue;

                    // Get display name
                    const nameEl = cell.querySelector('[dir="ltr"] > span');
                    const name = nameEl?.textContent || username;

                    // Get avatar
                    const avatarEl = cell.querySelector('img[src*="profile_images"]');
                    const avatar = avatarEl?.src || '';

                    // Check if they follow back - look for "Follows you" text
                    const followsYou = cell.textContent.includes('Follows you');

                    users.set(username, {
                        username,
                        name,
                        avatar,
                        followsYou,
                        unfollowed: false
                    });

                    if (!followsYou) {
                        state.nonFollowers.push({
                            username,
                            name,
                            avatar,
                            unfollowed: false
                        });
                    }

                    state.scanned = users.size;

                } catch (e) {
                    console.error('Error processing user cell:', e);
                }
            }

            // Scroll down
            window.scrollBy(0, 800);
            await randomDelay(500, 1000);

            // Check if we've reached the bottom
            const newHeight = document.documentElement.scrollHeight;
            if (newHeight === lastHeight) {
                sameHeightCount++;
            } else {
                sameHeightCount = 0;
            }
            lastHeight = newHeight;

            state.total = Math.max(state.total, users.size);
            state.statusText = `Found ${users.size} users (${state.nonFollowers.length} non-followers)`;
        }

        return users;
    }

    // Main scan function
    async function startScan() {
        if (state.isScanning) return { error: 'Scan already in progress' };

        try {
            // Reset state
            state = {
                isScanning: true,
                scanned: 0,
                total: 0,
                nonFollowers: [],
                statusText: 'Navigating to following list...',
                complete: false,
                shouldStop: false
            };

            // Navigate to following page
            await navigateToFollowing();

            if (state.shouldStop) {
                return { stopped: true };
            }

            // Scroll and collect users
            await scrollAndCollect();

            state.complete = true;
            state.isScanning = false;
            state.statusText = `Scan complete. Found ${state.nonFollowers.length} non-followers.`;

            return { success: true, nonFollowers: state.nonFollowers };

        } catch (error) {
            state.isScanning = false;
            state.complete = true;
            console.error('Scan error:', error);
            return { error: error.message };
        }
    }

    // Find a user cell by scrolling through the list
    async function findUserCell(username) {
        // Scroll to top first
        window.scrollTo(0, 0);
        await delay(400);

        let attempts = 0;
        const maxAttempts = 50;

        while (attempts < maxAttempts) {
            const userCells = document.querySelectorAll('[data-testid="UserCell"]');

            for (const cell of userCells) {
                const linkEl = cell.querySelector('a[role="link"][href^="/"]');
                const cellUsername = linkEl?.getAttribute('href')?.replace('/', '').split('/')[0];

                if (cellUsername === username) {
                    return cell;
                }
            }

            // Scroll down a bit and try again
            window.scrollBy(0, 300);
            await delay(200);
            attempts++;
        }

        return null;
    }

    // Click unfollow button in a cell
    async function clickUnfollowButton(cell) {
        // Scroll cell into view
        cell.scrollIntoView({ behavior: 'instant', block: 'center' });
        await delay(300);

        // Try to find Following button with various selectors
        let btn = null;

        // Method 1: data-testid selectors
        btn = cell.querySelector('[data-testid*="-unfollow"]');
        if (!btn) btn = cell.querySelector('[data-testid*="unfollow"]');

        // Method 2: aria-label
        if (!btn) btn = cell.querySelector('button[aria-label*="Following"]');
        if (!btn) btn = cell.querySelector('[role="button"][aria-label*="Following"]');

        // Method 3: Text content
        if (!btn) {
            const buttons = cell.querySelectorAll('button, [role="button"]');
            for (const b of buttons) {
                if (b.textContent?.trim() === 'Following') {
                    btn = b;
                    break;
                }
            }
        }

        if (!btn) {
            console.log('Could not find Following button');
            return false;
        }

        console.log('Found Following button, clicking...');
        btn.click();
        await delay(500);

        // Look for confirmation dialog
        let confirmBtn = document.querySelector('[data-testid="confirmationSheetConfirm"]');

        // Sometimes it takes a moment to appear
        if (!confirmBtn) {
            await delay(300);
            confirmBtn = document.querySelector('[data-testid="confirmationSheetConfirm"]');
        }

        if (confirmBtn) {
            console.log('Clicking confirmation button...');
            confirmBtn.click();
            await delay(300);
        }

        return true;
    }

    // Unfollow a single user
    async function unfollowUser(username) {
        try {
            console.log(`Unfollowing: ${username}`);

            const cell = await findUserCell(username);

            if (!cell) {
                console.log(`User ${username} not found in list`);
                return { error: 'User not found in list' };
            }

            const success = await clickUnfollowButton(cell);

            return success ? { success: true } : { error: 'Could not click unfollow' };

        } catch (error) {
            console.error('Unfollow error:', error);
            return { error: error.message };
        }
    }

    // Unfollow multiple users with proper rate limiting
    async function unfollowAll(usernames) {
        const results = [];
        let successCount = 0;

        console.log(`Starting to unfollow ${usernames.length} users...`);

        for (let i = 0; i < usernames.length; i++) {
            if (state.shouldStop) {
                console.log('Unfollow stopped by user');
                break;
            }

            const username = usernames[i];
            state.statusText = `Unfollowing @${username} (${i + 1}/${usernames.length})`;

            const result = await unfollowUser(username);
            results.push({ username, ...result });

            if (result.success) {
                successCount++;
                console.log(`Successfully unfollowed ${username}`);
            } else {
                console.log(`Failed to unfollow ${username}: ${result.error}`);
            }

            // Wait between unfollows to avoid rate limits
            if (i < usernames.length - 1) {
                // Random delay between 2-4 seconds
                const waitTime = 2000 + Math.random() * 2000;
                await delay(waitTime);

                // Extra pause every 5 unfollows
                if ((i + 1) % 5 === 0) {
                    state.statusText = `Pausing to avoid rate limits... (${successCount} done)`;
                    console.log('Pausing for rate limit...');
                    await delay(3000);
                }
            }
        }

        state.statusText = `Done! Unfollowed ${successCount} of ${usernames.length} users`;
        return { success: true, results, successCount };
    }

    // Message listener
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        const handleAsync = async () => {
            switch (request.action) {
                case 'startScan':
                    return await startScan();

                case 'stopScan':
                    state.shouldStop = true;
                    state.isScanning = false;
                    return { success: true };

                case 'getProgress':
                    return {
                        scanned: state.scanned,
                        total: state.total,
                        nonFollowers: state.nonFollowers,
                        statusText: state.statusText,
                        complete: state.complete
                    };

                case 'getState':
                    return {
                        nonFollowers: state.nonFollowers,
                        isScanning: state.isScanning
                    };

                case 'unfollowUser':
                    return await unfollowUser(request.username);

                case 'unfollowAll':
                    return await unfollowAll(request.usernames);

                default:
                    return { error: 'Unknown action' };
            }
        };

        handleAsync().then(sendResponse);
        return true; // Keep message channel open for async response
    });

    console.log('Twitter Unfollow Extension: Content script loaded');
})();
