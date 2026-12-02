#!/usr/bin/env node
// Runs an expression in a page open in the debug Chrome (tools/debug-chrome.sh)
// and prints the result. Read-only by default: nothing is clicked or typed.
//
//   node tools/cdp-eval.mjs "document.title"
//   node tools/cdp-eval.mjs "location.href" "classwork"
//
// The second argument picks the tab: any page whose URL contains that text.
// Without it, the tab matching classroom.google.com is used.
const PORT = process.env.CPP_DEBUG_PORT || '9222';
const expression = process.argv[2];
const urlMatch = process.argv[3] || 'classroom.google.com';

if (!expression) {
  console.error('usage: node tools/cdp-eval.mjs "<javascript expression>" ["url-match"]');
  process.exit(2);
}

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
const target = pages.find((t) => t.url.includes(urlMatch));
if (!target) {
  console.error(`no open tab matching "${urlMatch}". Open tabs:`);
  for (const page of pages) console.error(`  ${page.url}`);
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('CDP timeout')), 15000);
  ws.addEventListener('open', () => {
    ws.send(
      JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: false,
        },
      })
    );
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== 1) return;
    clearTimeout(timer);
    resolve(message.result);
    ws.close();
  });
  ws.addEventListener('error', () => {
    clearTimeout(timer);
    reject(new Error('CDP socket error'));
  });
});

if (result.exceptionDetails) {
  console.error('Exception:', result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  process.exit(1);
}
const value = result.result?.value;
console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
