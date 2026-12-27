import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const [origin, sha] = process.argv.slice(2);
assert.match(sha, /^[0-9a-f]{40}$/);
const version = `0.0.0-main.g${sha}`;

async function checkHttp(path, check) {
    const response = await fetch(new URL(path, origin), {
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.status, 200, path);
    check(await response.text());
}

// The container may still be starting, or ingress may still serve the old revision.
const deadline = Date.now() + 60000;
for (;;) {
    try {
        await checkHttp('/health', body => assert.equal(body, 'OK'));
        await checkHttp('/', body => {
            const commitLink = `href="https://github.com/yoannchaudet/delta-board/commit/${sha}"`;
            if (process.env.BUILD_TIME) {
                assert.ok(body.includes(commitLink), `Expected commit link for ${sha} in /`);
                assert.ok(body.includes(process.env.BUILD_TIME), 'Expected build time in /');
            } else {
                // Rollbacks can still serve the original version-only footer.
                assert.ok(body.includes(commitLink) || body.includes(version), `Expected commit ${sha} in /`);
            }
        });
        await checkHttp('/sw.js', body => assert.ok(body.includes(version), `Expected ${version} in /sw.js`));
        break;
    } catch (error) {
        if (Date.now() >= deadline) throw error;
        await delay(1000);
    }
}

const url = new URL(`/board/${crypto.randomUUID()}/ws`, origin);
url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
const clients = [];
const signal = AbortSignal.timeout(15000);

async function receive(socket, type) {
    for await (const [event] of on(socket, 'message', { signal })) {
        const message = JSON.parse(event.data);
        if (type === 'pong' && message.type === 'participantsUpdate') continue;
        assert.equal(message.type, type);
        return message;
    }
}

async function join(clientId) {
    const socket = new WebSocket(url);
    clients.push(socket);
    await once(socket, 'open', { signal });
    const welcome = receive(socket, 'welcome');
    socket.send(JSON.stringify({ type: 'hello', clientId }));
    assert.equal((await welcome).participantCount, clients.length);
    return socket;
}

try {
    const first = await join(crypto.randomUUID());
    const secondId = crypto.randomUUID();
    const [update, second] = await Promise.all([
        receive(first, 'participantsUpdate'),
        join(secondId)
    ]);
    assert.equal(update.participantCount, 2);
    assert.equal(update.syncForClientId, secondId);
    const pong = receive(second, 'pong');
    second.send(JSON.stringify({ type: 'ping' }));
    await pong;
    console.log(`Verified ${version} and two WebSocket participants at ${origin}`);
} finally {
    for (const socket of clients) socket.close();
}
