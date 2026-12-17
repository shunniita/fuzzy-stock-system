import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { once } from 'node:events';

const server = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'web/_local-server.ps1', '-NoBrowser', '-Port', '0'], { windowsHide: true });
const sockets = [];
try {
  const url = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/FS_SERVER_READY http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    server.on('error', reject);
    server.on('exit', code => reject(new Error(`server exited ${code}`)));
  });
  const open = async () => {
    const socket = connect(url, '127.0.0.1');
    sockets.push(socket);
    socket.on('error', () => {});
    await once(socket, 'connect');
    return socket;
  };
  const request = async (path, expected) => {
    const socket = await open();
    let response = '';
    socket.on('data', chunk => { response += chunk; });
    const ended = once(socket, 'end');
    const deadline = setTimeout(() => socket.destroy(new Error('request blocked by incomplete connection')), 1500);
    try {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
      await ended;
      assert.ok(response.startsWith(`HTTP/1.1 ${expected} `), response.slice(0, 100));
    } finally { clearTimeout(deadline); }
  };
  const preIdle = [];
  for (let i = 0; i < 3; i++) preIdle.push(await open());
  await request('/', 200);
  const partial = await open();
  let partialResponse = '';
  partial.on('data', chunk => { partialResponse += chunk; });
  const partialEnded = once(partial, 'end');
  partial.write('GET / HTTP/1.1\r\nHost:');
  await request('/style.css', 200);
  partial.write(' localhost\r\nConnection: close\r\n\r\n');
  await partialEnded;
  assert.ok(partialResponse.startsWith('HTTP/1.1 200 '));
  await request('/%2e%2e/package.json', 403);
  await request('/_local-server.ps1', 415);
  await request('/missing-file', 404);
  const responsesOn = socket => {
    let buffer = Buffer.alloc(0);
    const waiting = [];
    const take = () => {
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0 || !waiting.length) return;
      const head = buffer.subarray(0, end).toString('latin1');
      const length = Number(head.match(/\r\nContent-Length: (\d+)/i)?.[1] ?? 0);
      if (buffer.length < end + 4 + length) return;
      buffer = buffer.subarray(end + 4 + length);
      waiting.shift()(head);
      take();
    };
    socket.on('data', chunk => { buffer = Buffer.concat([buffer, chunk]); take(); });
    return () => new Promise((resolveHead, reject) => {
      const timer = setTimeout(() => reject(new Error('response not received on the same connection')), 1500);
      waiting.push(head => { clearTimeout(timer); resolveHead(head); });
      take();
    });
  };
  const kept = await open();
  const nextResponse = responsesOn(kept);
  let keptEnded = false;
  kept.on('end', () => { keptEnded = true; });
  kept.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  const first = await nextResponse();
  assert.ok(first.startsWith('HTTP/1.1 200 ') && /\r\nConnection: keep-alive/i.test(first), first);
  // 2つの要求を一度に送り、先の要求の読み取りが後の要求を食わないことも確かめる。
  kept.write('GET /style.css HTTP/1.1\r\nHost: localhost\r\n\r\nGET /missing-file HTTP/1.1\r\nHost: localhost\r\n\r\n');
  assert.ok((await nextResponse()).startsWith('HTTP/1.1 200 '));
  assert.ok((await nextResponse()).startsWith('HTTP/1.1 404 '));
  // HEADの応答は本体を送らないので、続く要求の区切りがずれないこと。保持した接続でもパスとMIMEの検査が効くこと。
  kept.removeAllListeners('data');
  kept.write('HEAD / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  const head = await new Promise((resolveHead, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('HEAD response not received')), 1500);
    const onData = chunk => { text += chunk.toString('latin1'); if (text.includes('\r\n\r\n')) { clearTimeout(timer); kept.off('data', onData); resolveHead(text); } };
    kept.on('data', onData);
  });
  assert.ok(head.startsWith('HTTP/1.1 200 ') && head.endsWith('\r\n\r\n'), head);
  const afterHead = responsesOn(kept);
  kept.write('GET /style.css HTTP/1.1\r\nHost: localhost\r\n\r\n');
  assert.ok((await afterHead()).startsWith('HTTP/1.1 200 '));
  kept.write('GET /%2e%2e/package.json HTTP/1.1\r\nHost: localhost\r\n\r\n');
  assert.ok((await afterHead()).startsWith('HTTP/1.1 403 '));
  kept.write('GET /_local-server.ps1 HTTP/1.1\r\nHost: localhost\r\n\r\n');
  assert.ok((await afterHead()).startsWith('HTTP/1.1 415 '));
  assert.equal(keptEnded, false, 'keep-alive connection stays open after responses');
  for (const [name, text] of [
    ['Connection: close', 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n'],
    ['HTTP/1.0', 'GET / HTTP/1.0\r\nHost: localhost\r\n\r\n'],
    ['request body', 'GET / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 4\r\n\r\nGET '],
  ]) {
    const closing = await open();
    let closingResponse = '';
    closing.on('data', chunk => { closingResponse += chunk; });
    // 本体を読み残して閉じるとRSTになるので、endではなくcloseを待つ（onceはerrorでrejectする）。
    const closed = new Promise(resolveClose => closing.on('close', resolveClose));
    let leftOpen = false;
    const deadline = setTimeout(() => { leftOpen = true; closing.destroy(); }, 1500);
    closing.write(text);
    await closed;
    clearTimeout(deadline);
    assert.equal(leftOpen, false, `${name} request left the connection open`);
    // 本体付きの要求はRSTで応答が消えることがあり、閉じたことだけを確かめる。
    if (name !== 'request body' || closingResponse) {
      assert.ok(closingResponse.startsWith('HTTP/1.1 200 ') && /\r\nConnection: close/i.test(closingResponse), `${name}: ${closingResponse.slice(0, 200)}`);
    }
  }
  const posted = await open();
  let postedResponse = '';
  posted.on('data', chunk => { postedResponse += chunk; });
  const postedClosed = once(posted, 'end');
  const postDeadline = setTimeout(() => posted.destroy(new Error('POST left the connection open')), 1500);
  posted.write('POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n');
  await postedClosed;
  clearTimeout(postDeadline);
  assert.ok(postedResponse.startsWith('HTTP/1.1 405 ') && /\r\nConnection: close/i.test(postedResponse), postedResponse.slice(0, 200));
  // 待機上限(64本)を超える同時要求が届いても、受信済みの要求が切断されず全件応答すること。
  const burstCount = 72;
  const burstResults = await Promise.all(Array.from({ length: burstCount }, () => new Promise((resolveBurst, reject) => {
    const s = connect(url, '127.0.0.1');
    sockets.push(s);
    let data = '';
    const timer = setTimeout(() => { s.destroy(); reject(new Error('burst request timed out')); }, 15000);
    s.on('error', err => { clearTimeout(timer); reject(err); });
    s.on('connect', () => { s.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n'); });
    s.on('data', chunk => { data += chunk.toString('latin1'); });
    s.on('end', () => { clearTimeout(timer); resolveBurst(data); });
  })));
  for (const text of burstResults) {
    assert.ok(text.startsWith('HTTP/1.1 200 '), `burst response invalid: ${text.slice(0, 100)}`);
  }
  // 待機上限(64本)がkeep-aliveの未使用接続で埋まっても、新しい接続が待たされずに応答すること。
  for (const s of preIdle) s.destroy();
  kept.destroy();
  const idleKept = [];
  for (let i = 0; i < 64; i++) {
    const s = await open();
    const next = responsesOn(s);
    s.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
    assert.ok((await next()).startsWith('HTTP/1.1 200 '));
    idleKept.push(s);
  }
  await request('/', 200);
  for (const s of idleKept) s.destroy();
  // keep-aliveの待機期限(5秒)直前に届き始めた分割ヘッダーが、前回の応答からの経過時間で切断されないこと。
  const late = await open();
  late.write('HEAD / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  const lateHead = await new Promise((resolveHead, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('HEAD response before late split request timed out')), 1500);
    const onData = chunk => { text += chunk.toString('latin1'); if (text.includes('\r\n\r\n')) { clearTimeout(timer); late.off('data', onData); resolveHead(text); } };
    late.on('data', onData);
  });
  assert.ok(lateHead.startsWith('HTTP/1.1 200 ') && lateHead.endsWith('\r\n\r\n'), lateHead);
  const lateNext = responsesOn(late);
  await new Promise(resolveWait => setTimeout(resolveWait, 4800));
  late.write('GET / HTTP/1.1\r\nHost:');
  await new Promise(resolveWait => setTimeout(resolveWait, 360));
  late.write(' localhost\r\nConnection: close\r\n\r\n');
  const lateGet = await lateNext();
  assert.ok(lateGet.startsWith('HTTP/1.1 200 '), `late split GET failed: ${lateGet.slice(0, 200)}`);
  console.log('PASS: idle and partial connections do not block; path and MIME guards preserved; keep-alive reuses connections and closes on request');
} finally {
  for (const socket of sockets) socket.destroy();
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
