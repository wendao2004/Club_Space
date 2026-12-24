
function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('esp32sim-theme', root.dataset.theme); } catch (_) {}
}
// The complete demo list, from the same catalogue the emulator page uses, grouped by chip.
fetch('wasm/fw/demos.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : []).then(demos => {
  const groups = { esp32: ['ESP32', []], s3: ['ESP32-S3', []], c3: ['ESP32-C3', []], c6: ['ESP32-C6', []], p4: ['ESP32-P4', []], s31: ['ESP32-S31', []] };
  let parent = null;
  for (const d of demos) {
    const chip = /^c3-/.test(d.fw) ? 'c3' : /^c6-/.test(d.fw) ? 'c6' : /^p4-/.test(d.fw) ? 'p4' : /^s31-/.test(d.fw) ? 's31' : /^(tdisplay|classic)-/.test(d.fw) ? 'esp32' : 's3';
    const cont = d.title.startsWith('…');
    const li = document.createElement('li');
    const a = document.createElement('a'); a.href = 'run.html?wasm&fw=' + encodeURIComponent(d.fw); a.title = d.note || '';
    if (cont && parent) { const sub = document.createElement('span'); sub.className = 'sub'; sub.textContent = parent + ' '; li.append(sub); a.textContent = d.title; }
    else { a.textContent = d.title; parent = d.title; }
    li.append(a); groups[chip][1].push(li);
  }
  const root = document.getElementById('alldemos');
  for (const [name, items] of Object.values(groups)) {
    if (!items.length) continue;
    const col = document.createElement('div'); const h = document.createElement('h3'); h.textContent = name + ' · all demos'; const ul = document.createElement('ul'); ul.append(...items); col.append(h, ul); root.append(col);
  }
}).catch(() => {});

document.querySelectorAll('.theme').forEach((b) => b.addEventListener('click', toggleTheme));
