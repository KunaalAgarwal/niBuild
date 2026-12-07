// Each test gets an isolated local workspace on the real Vite app.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
export const browser = process.env.CDP_URL
    ? await chromium.connectOverCDP(process.env.CDP_URL)
    : await chromium.launch();
const contexts = new Set();
export async function closeTestBrowser() {
    try {
        await Promise.all([...contexts].map((ctx) => ctx.close()));
    } finally {
        await browser.close();
    }
}
export const node = (id, label, x, y, data = {}) => ({
    id,
    type: 'default',
    position: { x, y },
    data: { label, parameters: {}, ...data },
});
export async function setup(fixture, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, ...opts });
    contexts.add(ctx);
    ctx.on('close', () => contexts.delete(ctx));
    const p = await ctx.newPage();
    await p.addInitScript((f) => {
        if (!localStorage.getItem('workspaces')) {
            localStorage.setItem('workspaces', JSON.stringify([f]));
            localStorage.setItem('activeTabKey', JSON.stringify('ws-' + f.id));
        }
    }, fixture);
    p.setDefaultTimeout(10000);
    p.setDefaultNavigationTimeout(45000);
    await p.goto(process.env.NIBUILD_URL || 'http://127.0.0.1:5173/niBuild/', { waitUntil: 'domcontentloaded' });
    await p.locator('.react-flow__node').first().waitFor();
    return { p, ctx };
}

export async function clickEmptyCanvas(page) {
    const pane = page.locator('.react-flow__pane');
    const position = await pane.evaluate((el) => {
        const r = el.getBoundingClientRect();
        for (let y = 12; y < r.height; y += 32)
            for (let x = 12; x < r.width; x += 32)
                if (document.elementFromPoint(r.left + x, r.top + y) === el) return { x, y };
    });
    if (!position) throw new Error('No empty canvas available');
    await pane.click({ position });
}
