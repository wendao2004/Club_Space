
// The demo (?demo=, one of the demos this site ships, by name: demo.mjs; default the PLAYBULB Candle
// demo) runs as it is in the frame on the left. Its HTML gets three tags at the top of <head>: a
// Content Security Policy that keeps its requests on this site, a <base> for its own files, and one
// line that installs this page's navigator.bluetooth into the frame before its scripts run. The
// emulator (?fw=, a manifest in wasm/fw/) boots at once, so the guest is advertising by the time the
// demo asks for a device.
import { installBluetooth } from './bluetooth.mjs';
import { startEmulator } from './emulator.mjs';
import { demoPage, fetchDemo, framed, contain } from './demo.mjs';
const q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const append = (el, text) => { const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4; el.textContent += text; if (el.textContent.length > 200000) el.textContent = el.textContent.slice(-150000); if (atEnd) el.scrollTop = el.scrollHeight; };
// for tests: everything the panels showed, what the frame's policy refused, the service workers the
// demo asked for
const record = { uart: '', ble: [], log: [], blocked: [], serviceWorker: [] };
const emulator = startEmulator({
  fw: q.get('fw') || 's3-ble-candle',
  // UART0 only: an S3 IDF build mirrors its console to USB-Serial-JTAG as well
  onSerial: (data, src) => { if (src && src !== 'uart0') return; record.uart += data; append($('uart'), data.replace(/\x1b\[[0-9;]*m/g, '')); },
  onLog: (line) => { record.log.push(line); append($('ble'), line + '\n'); },
  onStatus: (s) => { $('status').textContent = s; },
});
emulator.transport.onLine((line) => { record.ble.push(line); append($('ble'), line + '\n'); });
// The injected line, before the demo's scripts run: no service worker, and this page's
// navigator.bluetooth (demo.mjs's contain()).
function install(win) {
  contain(win, record);
  return installBluetooth(win, emulator.transport, { onChoose: (d) => { $('device').textContent = 'chosen: ' + d.name; } });
}
window.esp32simWebBle = { record, emulator, install };
// The demo is fetched, not framed by URL: only a demo of this site, and no redirect.
async function loadDemo() {
  const page = demoPage(q.get('demo') || null, location.href);
  $('demo').srcdoc = framed(await fetchDemo(page), page);
}
loadDemo().catch((e) => {
  record.demoError = e.message;
  console.error('[webble] ' + e.message);
  const text = e.message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  $('demo').srcdoc = `<p style="font: 14px system-ui; padding: 1em">The demo page did not load: ${text}</p>`;
});
